/**
 * BLOODBATH — Stylized 3D Terrain Mesh Renderer (WebGL2, Zero Dependencies)
 *
 * Performance-hardened pipeline:
 *   - 64x64 RGBA32F/RGBA16F height texture (shared with water/warriors/reticle)
 *   - Precomputed 64x64 RGBA8 surface texture (Sobel normal.xz, cavity AO, 5-tap smooth height)
 *     computed once on CPU per grid mutation (<0.08ms), eliminating 12 height taps/pixel!
 *   - Precomputed 64x64 RGBA8 fx+blood texture (fire, ice, crater, blood) hardware-bilinearly
 *     filtered in 1 single tap (eliminating 5 taps/pixel + manual smoothstep!).
 *   - Shared tileable 256x256 RGBA8 noise texture replacing ~150+ ALU procedural fbm/noise ops/pixel.
 */

import { createSharedNoiseTexture } from './noise-tex.js?v=73';

const GRID_W = 64;
const GRID_H = 64;
const GRID_CELLS = GRID_W * GRID_H;
const MESH_RES = 128;
const WORLD_SCALE = 1.5;
const HEIGHT_SCALE = 16.5;
const SEA_LEVEL = 0.28;

const _f32Buf = new ArrayBuffer(4);
const _f32View = new Float32Array(_f32Buf);
const _u32View = new Uint32Array(_f32Buf);

function f32ToF16(value) {
  if (!Number.isFinite(value) || value === 0) return 0;
  _f32View[0] = value;
  const x = _u32View[0];
  const sign = (x >>> 16) & 0x8000;
  const exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x007fffff;

  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x00800000) >>> (1 - exp);
    return sign | ((mant + 0x00001000) >>> 13);
  }
  if (exp >= 31) return sign | 0x7bff;
  return sign | ((exp << 10) + ((mant + 0x00001000) >>> 13));
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function compileShader(gl, type, src, label) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error(`terrain-3d: failed to create shader (${label})`);
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(`terrain-3d: ${label} compile error:\n${log}`);
  }
  return shader;
}

function linkProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc, 'VS');
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc, 'FS');
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error('terrain-3d: failed to create program');
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'Unknown link error';
    gl.deleteProgram(prog);
    throw new Error(`terrain-3d: program link error:\n${log}`);
  }
  return prog;
}

function buildTerrainGrid(res) {
  const stride = res + 1;
  const verts = new Float32Array(stride * stride * 2);
  let p = 0;
  for (let z = 0; z <= res; z++) {
    const gz = (z / res) * GRID_H;
    for (let x = 0; x <= res; x++) {
      verts[p++] = (x / res) * GRID_W;
      verts[p++] = gz;
    }
  }

  const indices = new Uint16Array(res * res * 6);
  let k = 0;
  for (let z = 0; z < res; z++) {
    const rowA = z * stride;
    const rowB = rowA + stride;
    for (let x = 0; x < res; x++) {
      const a = rowA + x;
      const b = a + 1;
      const c = rowB + x;
      const d = c + 1;
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = d;
    }
  }
  return { verts, indices };
}

const VERT_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aGridXZ;

uniform sampler2D uHeightTex;
uniform mat4 uVP;
uniform float uHeightScale;

out vec2 vGridUV;
out vec3 vWorldPos;
out float vHeight;

void main() {
  vec2 uv = clamp(aGridXZ, vec2(0.5), vec2(63.5)) * (1.0 / 64.0);
  float h = texture(uHeightTex, uv).r;
  vec3 worldPos = vec3(
    (aGridXZ.x - 32.0) * ${WORLD_SCALE.toFixed(2)},
    h * uHeightScale,
    (aGridXZ.y - 32.0) * ${WORLD_SCALE.toFixed(2)}
  );
  vGridUV = uv;
  vWorldPos = worldPos;
  vHeight = h;
  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vGridUV;
in vec3 vWorldPos;
in float vHeight;

uniform sampler2D uSurfaceTex; // LINEAR RGBA8: R=nx*0.5+0.5, G=nz*0.5+0.5, B=ao, A=smoothH
uniform sampler2D uFxBloodTex; // LINEAR RGBA8: R=fire, G=ice, B=crater, A=blood
uniform sampler2D uNoiseTex;   // REPEAT RGBA8: R=fbm3, G=detail, B=bumpX, A=bumpZ
uniform float uSeaLevel;
uniform float uTime;
uniform float uFlash;
uniform vec3 uEye;

out vec4 fragColor;

const vec3 SUN_DIR = vec3(0.49099, 0.75880, 0.37494); // normalize(vec3(0.55, 0.85, 0.42))

// Fast 1-pass cellular edge distance ONLY used inside active craters / frozen zones
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float voronoiEdgeFast(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float md1 = 8.0;
  float md2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 r = g + hash22(n + g) - f;
      float d = dot(r, r);
      if (d < md1) {
        md2 = md1;
        md1 = d;
      } else if (d < md2) {
        md2 = d;
      }
    }
  }
  return sqrt(md2) - sqrt(md1);
}

void main() {
  if (vHeight < 0.04) discard;

  vec3 toEye = uEye - vWorldPos;
  float dist = length(toEye);
  vec3 viewDir = toEye / max(dist, 1e-4);

  // 1. Precomputed Sobel normal + cavity AO in 1 single tap (was 12 height taps!)
  vec4 surf = texture(uSurfaceTex, vGridUV);
  vec2 nXZ = surf.rg * 2.0 - 1.0;
  float ny = sqrt(max(0.04, 1.0 - dot(nXZ, nXZ)));
  vec3 baseNormal = vec3(nXZ.x, ny, nXZ.y);
  float baseAO = surf.b;

  // 2. Smoothly hardware-filtered fire/ice/crater/blood in 1 single tap (was 5 taps!)
  vec4 fxb = texture(uFxBloodTex, vGridUV);
  float fireAmt = fxb.r;
  float iceAmt = fxb.g;
  float craterAmt = fxb.b;
  float bloodRaw = fxb.a;

  // 3. Tileable world-space painterly noise fields in 2 texture taps (replaces ~150 ALU ops!)
  vec2 wpXZ = vWorldPos.xz;
  vec4 nLo = texture(uNoiseTex, wpXZ * 0.0175 + vec2(0.13, 0.29));
  vec4 nHi = texture(uNoiseTex, wpXZ * 0.0420 + vec2(-0.37, 0.61));
  float meadowVar = nLo.r;
  float detailNoise = nHi.g;
  float ridgeNoise = nHi.r;

  // Sculpted normal micro-relief (gentle on grass, stratified on cliffs & basalt peak)
  float h = vHeight;
  float alpineMask = smoothstep(0.50, 0.72, h);
  float rockSlopeBase = max(smoothstep(0.79, 0.61, baseNormal.y), alpineMask * 0.85);
  float strata = sin(vWorldPos.y * 4.2 + ridgeNoise * 4.2 + meadowVar * 1.6);
  float cliffJitter = (detailNoise - 0.5) * 0.48 + strata * 0.34;
  vec3 bump = vec3(nHi.b - 0.5, 0.0, nHi.a - 0.5);
  vec3 cragBump = vec3(nLo.b - 0.5, 0.0, nLo.a - 0.5) * (alpineMask * 0.65);
  vec3 N = normalize(
    baseNormal
    + bump * mix(0.06, 0.30, rockSlopeBase)
    + cragBump
    + vec3(0.0, cliffJitter * 0.18 * rockSlopeBase, 0.0)
  );

  // ── 1. Biome Base Albedo ───────────────────────────────────────────────────
  float hJitter = h + (meadowVar - 0.5) * 0.035;

  vec3 deepBed   = vec3(0.10, 0.34, 0.46);
  vec3 shallow   = vec3(0.32, 0.68, 0.68);
  vec3 wetSand   = vec3(0.56, 0.44, 0.29);
  vec3 warmSand  = vec3(0.96, 0.86, 0.62);

  vec3 grassLow  = vec3(0.36, 0.69, 0.27);
  vec3 grassSun  = vec3(0.49, 0.76, 0.30);
  vec3 grassMid  = vec3(0.23, 0.54, 0.28);
  vec3 grassHigh = vec3(0.30, 0.48, 0.29);
  vec3 highland  = vec3(0.42, 0.45, 0.43);

  vec3 cliffCool  = vec3(0.29, 0.32, 0.38);
  vec3 cliffWarm  = vec3(0.46, 0.42, 0.37);
  vec3 cliffOchre = vec3(0.56, 0.48, 0.38);
  vec3 peakRock   = vec3(0.30, 0.34, 0.42);

  float shoreWave = sin(uTime * 1.9 + wpXZ.x * 0.55 + wpXZ.y * 0.43) * 0.0045;
  float wetTop = uSeaLevel + 0.022 + shoreWave;

  vec3 albedo;
  if (h < uSeaLevel) {
    float tShallow = smoothstep(0.08, uSeaLevel - 0.02, h);
    float tShore = smoothstep(uSeaLevel - 0.04, uSeaLevel, h);
    albedo = mix(deepBed, shallow, tShallow);
    albedo = mix(albedo, wetSand, tShore * 0.88);
  } else {
    float tWetToDry = smoothstep(wetTop - 0.008, wetTop + 0.018, h);
    albedo = mix(wetSand, warmSand, tWetToDry);

    float tGrass = smoothstep(0.312, 0.352, hJitter);
    vec3 meadow = mix(grassLow, grassSun, smoothstep(0.32, 0.72, meadowVar));
    float tHill = smoothstep(0.38, 0.56, hJitter);
    meadow = mix(meadow, grassMid, tHill * 0.88);
    meadow = mix(meadow, grassHigh, smoothstep(0.54, 0.68, hJitter));
    meadow += vec3(0.03, 0.04, -0.02) * (detailNoise - 0.5);
    albedo = mix(albedo, meadow, tGrass);

    float tHighland = smoothstep(0.60, 0.73, hJitter);
    albedo = mix(albedo, highland, tHighland);
  }

  // Rocky cliffs wherever baseNormal.y drops below ~0.76
  float cliffMask = smoothstep(0.76, 0.63, baseNormal.y);
  float mossLip = smoothstep(0.79, 0.72, baseNormal.y) * smoothstep(0.66, 0.73, baseNormal.y) * step(0.33, h);
  albedo = mix(albedo, vec3(0.29, 0.53, 0.28), mossLip * 0.38 * (1.0 - smoothstep(0.68, 0.78, h)));

  float band = clamp(strata * 0.5 + 0.5, 0.0, 1.0);
  vec3 cliffCol = mix(cliffCool, cliffWarm, band);
  cliffCol = mix(cliffCol, cliffOchre, smoothstep(0.74, 0.94, band) * 0.45);
  cliffCol = mix(cliffCol, peakRock, smoothstep(0.64, 0.80, h) * 0.65);
  cliffMask *= smoothstep(uSeaLevel - 0.015, uSeaLevel + 0.02, h);
  albedo = mix(albedo, cliffCol, cliffMask);

  // Dark volcanic basalt peak & foothills apron
  float cragRidge = abs(ridgeNoise - 0.5) * 2.0;
  float alpineRockMask = smoothstep(0.56, 0.74, h + (ridgeNoise - 0.5) * 0.06);
  vec3 volcanicSlope = mix(vec3(0.24, 0.22, 0.25), vec3(0.38, 0.31, 0.27), clamp(0.35 + 0.65 * cragRidge, 0.0, 1.0));
  float apron = 1.0 - smoothstep(8.5, 12.2, length(wpXZ) + (ridgeNoise - 0.5) * 3.0);
  albedo = mix(albedo, volcanicSlope, max(alpineRockMask, apron) * 0.92);

  // Subtle shoreline sea-foam ribbon kissing the wet sand
  float foamDelta = (h - (uSeaLevel + shoreWave * 0.65)) / 0.0085;
  float foamBand = exp(-(foamDelta * foamDelta));
  if (foamBand > 0.01) {
    float foamNoise = smoothstep(0.32, 0.74, texture(uNoiseTex, wpXZ * 0.12 + vec2(uTime * 0.02, -uTime * 0.014)).g);
    albedo = mix(albedo, vec3(0.95, 0.98, 1.0), foamBand * (0.48 + 0.40 * foamNoise));
  }

  // ── 2. Scorched Meteor Crater Floor (bldg == 7) ────────────────────────────
  float magmaEmissive = 0.0;
  vec3 magmaColor = vec3(0.0);
  if (craterAmt > 0.01) {
    float cMask = smoothstep(0.08, 0.65, craterAmt);
    vec3 basalt = mix(vec3(0.11, 0.10, 0.12), vec3(0.24, 0.20, 0.18), detailNoise);
    albedo = mix(albedo, basalt, cMask * 0.92);

    float crackFlow = uTime * 0.07;
    float vEdge = voronoiEdgeFast(wpXZ * 1.65 + vec2(crackFlow, -crackFlow * 0.6));
    float vein = 1.0 - smoothstep(0.018, 0.155, vEdge);
    float fineVein = 1.0 - smoothstep(0.06, 0.24, abs(nHi.b - 0.5) * 2.0);
    float heat = clamp(0.42 + fireAmt * 0.75, 0.35, 1.15);
    float pulse = 0.80 + 0.20 * sin(uTime * 3.6 + wpXZ.x * 0.9 + wpXZ.y * 1.1);

    magmaEmissive = cMask * clamp((vein * 1.12 + fineVein * 0.35) * heat * pulse, 0.0, 1.3);
    magmaColor = mix(vec3(0.98, 0.24, 0.04), vec3(1.0, 0.88, 0.28), clamp(vein * heat * 0.88, 0.0, 1.0));
  }

  // ── 2b. Persistent Stylized Crimson Blood Splatters ────────────────────────
  float bloodMask = 0.0;
  if (bloodRaw > 0.012 && h > uSeaLevel - 0.025) {
    vec4 nb = texture(uNoiseTex, wpXZ * 0.105 + vec2(0.42, -0.71));
    float specks = texture(uNoiseTex, wpXZ * 0.36 + vec2(0.17, 0.83)).g;
    float spatter = nb.r * 0.48 + nb.g * 0.34 + specks * 0.18;
    float landGate = smoothstep(uSeaLevel - 0.02, uSeaLevel + 0.012, h);

    float density = sqrt(clamp(bloodRaw, 0.0, 1.0));
    float thresh = mix(0.75, 0.40, density);
    float mainPool = smoothstep(thresh - 0.06, thresh + 0.05, spatter);
    float fleckCut = mix(0.85, 0.64, density);
    float flecks = smoothstep(fleckCut - 0.03, fleckCut + 0.02, specks * 0.72 + nb.g * 0.28);

    bloodMask = clamp(max(mainPool, flecks * 0.88), 0.0, 1.0) * smoothstep(0.012, 0.08, bloodRaw) * landGate;

    float core = smoothstep(thresh + 0.04, thresh + 0.24, spatter);
    vec3 freshBlood = mix(vec3(0.88, 0.07, 0.18), vec3(0.95, 0.10, 0.22), craterAmt * 0.65);
    vec3 deepBlood  = mix(vec3(0.42, 0.015, 0.065), vec3(0.56, 0.03, 0.09), craterAmt * 0.65);
    vec3 bloodCol   = mix(freshBlood, deepBlood, core * 0.80);
    albedo = mix(albedo, bloodCol, bloodMask * 0.90);
    magmaEmissive *= (1.0 - bloodMask * 0.45);
  }

  // ── 3. Warm Sun Key + Cool Sky Hemisphere + Rim + Drifting Cloud Shadows ───
  float ndlRaw = dot(N, SUN_DIR);
  float ndl = max(ndlRaw, 0.0);
  float sunWrap = smoothstep(-0.08, 0.95, ndlRaw);
  float sunTerm = mix(ndl, sunWrap, 0.24);

  // Soft drifting cloud shadows in 1 texture tap (was 4 valueNoise/fbm calls!)
  vec2 cloudShift = (SUN_DIR.xz / SUN_DIR.y) * vWorldPos.y;
  float cField = texture(uNoiseTex, (wpXZ - cloudShift) * 0.0058 + vec2(uTime * 0.0024, uTime * 0.0014)).r;
  float cloudShadow = smoothstep(0.56, 0.78, cField);
  float sunVis = mix(1.0, 0.68, cloudShadow);

  float ao = baseAO * (1.0 - 0.36 * apron);

  float hemi = N.y * 0.5 + 0.5;
  vec3 skyBounce = mix(vec3(0.24, 0.28, 0.25), vec3(0.45, 0.64, 0.88), hemi);
  vec3 sunColor = vec3(1.14, 1.03, 0.86);

  vec3 lit = albedo * (skyBounce * ao + sunColor * sunTerm * sunVis * mix(0.76, 1.0, ao));

  // Wet-sand shoreline & glossy blood specular
  float wetMask = (1.0 - smoothstep(wetTop - 0.008, wetTop + 0.020, h)) * smoothstep(uSeaLevel - 0.022, uSeaLevel - 0.002, h);
  float ndvInv = clamp(1.0 - max(dot(N, viewDir), 0.0), 0.0001, 1.0);
  if (wetMask > 0.01 || bloodMask > 0.05) {
    vec3 H = normalize(SUN_DIR + viewDir);
    float specWet = pow(max(dot(N, H), 0.0001), 46.0);
    float fresWet = ndvInv * ndvInv * ndvInv;
    lit += vec3(1.0, 0.96, 0.84) * specWet * wetMask * 0.85 * sunVis;
    lit += vec3(0.62, 0.86, 0.96) * fresWet * wetMask * 0.28;
    lit += vec3(1.0, 0.32, 0.38) * specWet * bloodMask * 0.55 * sunVis;
  }

  float fresnel = pow(ndvInv, 3.2);
  float rimHeight = smoothstep(uSeaLevel, 0.72, h);
  lit += mix(vec3(0.42, 0.68, 0.92), vec3(1.0, 0.92, 0.74), max(dot(SUN_DIR, -viewDir), 0.0))
       * fresnel * (0.10 + 0.14 * rimHeight) * (0.55 + 0.45 * N.y);

  lit = mix(lit, lit * vec3(0.86, 0.94, 1.08), cloudShadow * 0.35);

  if (magmaEmissive > 0.005) {
    lit = mix(lit, magmaColor * 1.25, clamp(magmaEmissive * 0.88, 0.0, 1.0));
    lit += vec3(1.0, 0.36, 0.06) * magmaEmissive * 0.32;
  }

  // ── 4. Frosted Crystalline Ice Sheen (fx < 0) ──────────────────────────────
  if (iceAmt > 0.015) {
    float iceMask = smoothstep(0.03, 0.55, iceAmt);
    float iceFacet = 1.0 - smoothstep(0.0, 0.24, voronoiEdgeFast(wpXZ * 2.1 + vec2(3.1, 7.4)));
    vec3 iceBase = mix(vec3(0.58, 0.86, 0.99), vec3(0.92, 0.98, 1.0), iceFacet * 0.65 + 0.25 * hemi);
    lit = mix(lit, iceBase, iceMask * 0.68);

    vec3 H = normalize(SUN_DIR + viewDir);
    float iceSpec = pow(max(dot(N, H), 0.0001), 42.0);
    float iceRim = pow(ndvInv, 2.5);
    lit += vec3(0.86, 0.97, 1.0) * (iceSpec * 0.72 + iceRim * 0.38) * iceMask;
  }

  // ── 5. Roaring Wildfire Glow (fx > 0) ──────────────────────────────────────
  if (fireAmt > 0.015) {
    float fMask = smoothstep(0.03, 0.45, fireAmt);
    float swirl1 = texture(uNoiseTex, wpXZ * 0.085 + vec2(uTime * 0.055, -uTime * 0.13)).r;
    float swirl2 = texture(uNoiseTex, wpXZ * 0.18 + vec2(-uTime * 0.09, -uTime * 0.19)).g;
    float flame = clamp(swirl1 * 0.70 + swirl2 * 0.42, 0.0, 1.0);
    float pulse = 0.78 + 0.22 * sin(uTime * 14.0 + wpXZ.x * 2.4 + wpXZ.y * 2.9);

    lit = mix(lit, lit * vec3(0.32, 0.22, 0.18), fMask * 0.72);
    vec3 emberCol = mix(vec3(0.95, 0.18, 0.03), vec3(1.0, 0.56, 0.08), flame);
    vec3 hotCore = mix(emberCol, vec3(1.0, 0.94, 0.36), smoothstep(0.42, 0.88, flame * fireAmt * pulse));
    float fireBlend = clamp(fMask * (0.48 + 0.58 * flame * pulse), 0.0, 0.94);
    lit = mix(lit, hotCore * 1.18, fireBlend);
    lit += vec3(1.0, 0.44, 0.10) * fMask * (0.20 + 0.25 * pulse);
  }

  // ── 6. Impact / Lightning Flash Bounce ─────────────────────────────────────
  if (uFlash > 0.001) {
    float f = clamp(uFlash, 0.0, 1.0);
    lit += vec3(1.0, 0.96, 0.88) * f * (0.24 + 0.28 * hemi);
  }

  // ── 7. Gentle Aerial Horizon Mist & Crisp Tone Finish ──────────────────────
  float fog = smoothstep(125.0, 260.0, dist);
  vec3 horizonColor = vec3(0.34, 0.68, 0.86);
  lit = mix(lit, horizonColor, fog * 0.54);

  lit = lit / (vec3(1.0) + max(lit - vec3(0.86), vec3(0.0)) * 0.42);
  fragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
}
`;

export function createTerrain3D(gl, sharedNoiseTex = null) {
  if (!gl) {
    throw new Error('createTerrain3D: valid WebGL2RenderingContext required');
  }

  const program = linkProgram(gl, VERT_SRC, FRAG_SRC);
  const noiseTex = sharedNoiseTex || createSharedNoiseTexture(gl);

  const { verts, indices } = buildTerrainGrid(MESH_RES);
  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  const ibo = gl.createBuffer();

  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);

  const indexCount = indices.length;

  const useFloat32Direct = Boolean(gl.getExtension('OES_texture_float_linear'));

  const heightTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, heightTex);
  if (useFloat32Direct) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, GRID_W, GRID_H, 0, gl.RGBA, gl.FLOAT, null);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, GRID_W, GRID_H, 0, gl.RGBA, gl.HALF_FLOAT, null);
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  // Precomputed 64x64 RGBA8 surface texture: R=nx, G=nz, B=cavityAO, A=5-tap smooth height
  const surfacePixels = new Uint8Array(GRID_CELLS * 4);
  const surfaceTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, surfaceTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, GRID_W, GRID_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, surfacePixels);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  // Combined 64x64 RGBA8 FX + Blood texture: R=fire, G=ice, B=crater, A=blood
  const fxBloodPixels = new Uint8Array(GRID_CELLS * 4);
  const fxBloodTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, fxBloodTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, GRID_W, GRID_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, fxBloodPixels);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);

  let fxBloodDirty = false;
  const heightPixels = useFloat32Direct ? null : new Uint16Array(GRID_CELLS * 4);

  let splatSeed = 0x51f15e5;
  function addBloodSplat(gx, gy, amount = 14) {
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    if (cx < 0 || cx >= GRID_W || cy < 0 || cy >= GRID_H) return;
    const idx = ((cy * GRID_W + cx) << 2) + 3;
    const next = fxBloodPixels[idx] + amount;
    fxBloodPixels[idx] = next > 255 ? 255 : next;

    splatSeed = (splatSeed * 1664525 + 1013904223) >>> 0;
    const dx = ((splatSeed & 3) - 1.5) * 1.6;
    const dy = (((splatSeed >>> 4) & 3) - 1.5) * 1.6;
    const sx = Math.floor(gx + dx);
    const sy = Math.floor(gy + dy);
    if (sx >= 0 && sx < GRID_W && sy >= 0 && sy < GRID_H) {
      const sidx = ((sy * GRID_W + sx) << 2) + 3;
      const sv = fxBloodPixels[sidx] + Math.max(5, Math.round(amount * 0.55));
      fxBloodPixels[sidx] = sv > 255 ? 255 : sv;
    }
    fxBloodDirty = true;
  }

  function addBloodBlast(gx, gy, kills) {
    if (!(kills > 0)) return;
    const count = Math.min(64, Math.max(18, Math.round(kills * 0.35)));
    const maxR = Math.min(11.5, 5.5 + Math.sqrt(kills) * 0.32);
    for (let i = 0; i < count; i++) {
      splatSeed = (splatSeed * 1664525 + 1013904223) >>> 0;
      const ang = (i / count) * Math.PI * 2 + (((splatSeed & 255) / 255) - 0.5) * 0.45;
      splatSeed = (splatSeed * 1664525 + 1013904223) >>> 0;
      const r = 2.6 + ((splatSeed & 255) / 255) * (maxR - 2.6);
      const sx = Math.floor(gx + Math.cos(ang) * r);
      const sy = Math.floor(gy + Math.sin(ang) * r);
      if (sx < 0 || sx >= GRID_W || sy < 0 || sy >= GRID_H) continue;
      const amt = Math.round(75 + (1.0 - (r - 2.6) / Math.max(1.0, maxR - 2.6)) * 110);
      const idx = ((sy * GRID_W + sx) << 2) + 3;
      const v = fxBloodPixels[idx] + amt;
      fxBloodPixels[idx] = v > 255 ? 255 : v;
      const sx2 = Math.floor(gx + Math.cos(ang) * (r + 1.25));
      const sy2 = Math.floor(gy + Math.sin(ang) * (r + 1.25));
      if (sx2 >= 0 && sx2 < GRID_W && sy2 >= 0 && sy2 < GRID_H) {
        const idx2 = ((sy2 * GRID_W + sx2) << 2) + 3;
        const v2 = fxBloodPixels[idx2] + Math.round(amt * 0.65);
        fxBloodPixels[idx2] = v2 > 255 ? 255 : v2;
      }
    }
    fxBloodDirty = true;
  }

  function clearBlood() {
    for (let i = 3; i < fxBloodPixels.length; i += 4) fxBloodPixels[i] = 0;
    fxBloodDirty = true;
  }

  const uniforms = {
    heightTex: gl.getUniformLocation(program, 'uHeightTex'),
    surfaceTex: gl.getUniformLocation(program, 'uSurfaceTex'),
    fxBloodTex: gl.getUniformLocation(program, 'uFxBloodTex'),
    noiseTex: gl.getUniformLocation(program, 'uNoiseTex'),
    vp: gl.getUniformLocation(program, 'uVP'),
    heightScale: gl.getUniformLocation(program, 'uHeightScale'),
    seaLevel: gl.getUniformLocation(program, 'uSeaLevel'),
    time: gl.getUniformLocation(program, 'uTime'),
    flash: gl.getUniformLocation(program, 'uFlash'),
    eye: gl.getUniformLocation(program, 'uEye'),
  };

  // Bind static sampler slots once
  gl.useProgram(program);
  gl.uniform1i(uniforms.heightTex, 0);
  gl.uniform1i(uniforms.surfaceTex, 1);
  gl.uniform1i(uniforms.fxBloodTex, 2);
  gl.uniform1i(uniforms.noiseTex, 3);
  gl.uniform1f(uniforms.heightScale, HEIGHT_SCALE);
  gl.uniform1f(uniforms.seaLevel, SEA_LEVEL);

  let initialized = false;
  const normScale = HEIGHT_SCALE / (8.0 * 1.0 * WORLD_SCALE);

  function updateTextures(gridFloat) {
    if (!gridFloat || gridFloat.length < GRID_CELLS * 4) return;

    // 1. Upload height texture (zero-copy direct RGBA32F on modern GPUs)
    gl.bindTexture(gl.TEXTURE_2D, heightTex);
    if (useFloat32Direct) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID_W, GRID_H, gl.RGBA, gl.FLOAT, gridFloat, 0);
    } else {
      for (let i = 0; i < GRID_CELLS; i++) {
        const b = i << 2;
        const h = clamp01(gridFloat[b] || 0);
        heightPixels[b] = f32ToF16(h);
        heightPixels[b + 1] = 0;
        heightPixels[b + 2] = 0;
        heightPixels[b + 3] = 0;
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID_W, GRID_H, gl.RGBA, gl.HALF_FLOAT, heightPixels);
    }

    // 2. Precompute Sobel normals, 4-tap cavity AO, 5-tap smooth height, and packed FX on CPU (~0.07ms!)
    for (let y = 0; y < GRID_H; y++) {
      const ym1 = y > 0 ? y - 1 : 0;
      const yp1 = y < 63 ? y + 1 : 63;
      const ym2 = y > 1 ? y - 2 : 0;
      const yp2 = y < 62 ? y + 2 : 63;
      const row = y << 6;
      const rowM1 = ym1 << 6;
      const rowP1 = yp1 << 6;
      const rowM2 = ym2 << 6;
      const rowP2 = yp2 << 6;

      for (let x = 0; x < GRID_W; x++) {
        const xm1 = x > 0 ? x - 1 : 0;
        const xp1 = x < 63 ? x + 1 : 63;
        const xm2 = x > 1 ? x - 2 : 0;
        const xp2 = x < 62 ? x + 2 : 63;

        const cIdx = (row + x) << 2;
        const hC = gridFloat[cIdx];
        const hL = gridFloat[(row + xm1) << 2];
        const hR = gridFloat[(row + xp1) << 2];
        const hT = gridFloat[(rowM1 + x) << 2];
        const hB = gridFloat[(rowP1 + x) << 2];
        const hTL = gridFloat[(rowM1 + xm1) << 2];
        const hTR = gridFloat[(rowM1 + xp1) << 2];
        const hBL = gridFloat[(rowP1 + xm1) << 2];
        const hBR = gridFloat[(rowP1 + xp1) << 2];

        const dX = (hTR + 2.0 * hR + hBR) - (hTL + 2.0 * hL + hBL);
        const dZ = (hBL + 2.0 * hB + hBR) - (hTL + 2.0 * hT + hTR);
        const nxRaw = -dX * normScale;
        const nzRaw = -dZ * normScale;
        const invLen = 1.0 / Math.hypot(nxRaw, 1.0, nzRaw);
        const nx = nxRaw * invLen;
        const nz = nzRaw * invLen;

        const avg2 = 0.25 * (
          gridFloat[(row + xp2) << 2] +
          gridFloat[(row + xm2) << 2] +
          gridFloat[(rowP2 + x) << 2] +
          gridFloat[(rowM2 + x) << 2]
        );
        const occ = avg2 > hC ? (avg2 - hC) * 6.8 : 0.0;
        const ao = Math.max(0.58, Math.min(1.0, 1.0 - occ * 0.85));

        const hSmooth = hC * 0.40 + (hL + hR + hT + hB) * 0.15;

        surfacePixels[cIdx]     = Math.round((nx * 0.5 + 0.5) * 255);
        surfacePixels[cIdx + 1] = Math.round((nz * 0.5 + 0.5) * 255);
        surfacePixels[cIdx + 2] = Math.round(ao * 255);
        surfacePixels[cIdx + 3] = Math.round(clamp01(hSmooth) * 255);

        const fx = gridFloat[cIdx + 2];
        const bldg = gridFloat[cIdx + 3];
        fxBloodPixels[cIdx]     = fx > 0 ? Math.min(255, Math.round(fx * 255)) : 0;
        fxBloodPixels[cIdx + 1] = fx < 0 ? Math.min(255, Math.round(-fx * 255)) : 0;
        fxBloodPixels[cIdx + 2] = bldg >= 6.5 ? 255 : 0;
      }
    }

    gl.bindTexture(gl.TEXTURE_2D, surfaceTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID_W, GRID_H, gl.RGBA, gl.UNSIGNED_BYTE, surfacePixels);

    gl.bindTexture(gl.TEXTURE_2D, fxBloodTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID_W, GRID_H, gl.RGBA, gl.UNSIGNED_BYTE, fxBloodPixels);
    fxBloodDirty = false;
    initialized = true;
  }

  function getHeightTex() {
    return heightTex;
  }

  function getSurfaceTex() {
    return surfaceTex;
  }

  function render(vp, eye, timeSec = 0, flashAmt = 0) {
    if (!initialized || !vp || vp.length < 16) return;

    const ex = eye && Number.isFinite(eye[0]) ? eye[0] : 0;
    const ey = eye && Number.isFinite(eye[1]) ? eye[1] : 40;
    const ez = eye && Number.isFinite(eye[2]) ? eye[2] : 55;
    const t = Number.isFinite(timeSec) ? timeSec : 0;
    const flash = Number.isFinite(flashAmt) ? clamp01(flashAmt) : 0;

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.disable(gl.BLEND);

    gl.useProgram(program);
    gl.bindVertexArray(vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, heightTex);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, surfaceTex);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, fxBloodTex);
    if (fxBloodDirty) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID_W, GRID_H, gl.RGBA, gl.UNSIGNED_BYTE, fxBloodPixels);
      fxBloodDirty = false;
    }

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, noiseTex);

    gl.uniformMatrix4fv(uniforms.vp, false, vp);
    gl.uniform1f(uniforms.time, t);
    gl.uniform1f(uniforms.flash, flash);
    gl.uniform3f(uniforms.eye, ex, ey, ez);

    gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  }

  return {
    updateTextures,
    getHeightTex,
    getSurfaceTex,
    addBloodSplat,
    addBloodBlast,
    clearBlood,
    render,
  };
}

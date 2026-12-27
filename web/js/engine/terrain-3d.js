/**
 * POLIS 3D — Stylized 3D Terrain Mesh Renderer (WebGL2, Zero Dependencies)
 *
 * Renders a sunlit, Supercell / Bad North quality 128x128 smooth island mesh from
 * the 64x64x4 Blood Wasm simulation grid:
 *   - Linear-filtered RGBA16F height texture (shared with water/props/warriors)
 *   - Nearest-filtered RGBA16F cell-data texture for crisp owner/fx/bldg lookups
 *   - Wet-sand shoreline sheen, emerald-sage rolling hills, rocky strata cliffs,
 *     snow-dusted alpine peaks, molten crater veins, crystalline ice, wildfire glow,
 *     drifting cloud shadows, cavity AO, and smooth hand-crafted territory borders.
 */

const GRID_W = 64;
const GRID_H = 64;
const GRID_CELLS = GRID_W * GRID_H;
const MESH_RES = 128;
const WORLD_SCALE = 1.5;
const HEIGHT_SCALE = 16.5;
const SEA_LEVEL = 0.28;

// Reusable scratch buffer for exact IEEE-754 float32 -> float16 conversion
const _f32Buf = new ArrayBuffer(4);
const _f32View = new Float32Array(_f32Buf);
const _u32View = new Uint32Array(_f32Buf);

/**
 * Convert a finite JS number to an IEEE-754 binary16 bit pattern (Uint16).
 * Keeps texture precision high for smooth terrain normals without requiring
 * OES_texture_float_linear (RGBA16F is core-filterable in WebGL2).
 */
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
  if (exp >= 31) return sign | 0x7bff; // clamp to max finite half float
  return sign | (exp << 10) | ((mant + 0x00001000) >>> 13);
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

  // 129x129 = 16,641 vertices fits comfortably in Uint16Array (max 65,535).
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
      // CCW winding viewed from +Y above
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

out vec2 vGrid;
out vec3 vWorldPos;
out float vHeight;

float sampleH(vec2 g) {
  vec2 uv = clamp(g, vec2(0.5), vec2(63.5)) / 64.0;
  return texture(uHeightTex, uv).r;
}

void main() {
  float h = sampleH(aGridXZ);
  vec3 worldPos = vec3((aGridXZ.x - 32.0) * ${WORLD_SCALE.toFixed(2)}, h * uHeightScale, (aGridXZ.y - 32.0) * ${WORLD_SCALE.toFixed(2)});
  vGrid = aGridXZ;
  vWorldPos = worldPos;
  vHeight = h;
  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vGrid;
in vec3 vWorldPos;
in float vHeight;

uniform sampler2D uHeightTex; // LINEAR:  R=height, G=owner/4, B=(fx+1)/2, A=bldg/7
uniform sampler2D uDataTex;   // NEAREST: R=height, G=owner(0..4), B=fx(-1..1), A=bldg(0..7)
uniform sampler2D uBloodTex;  // LINEAR:  R=blood stain intensity (0..1)
uniform float uHeightScale;
uniform float uSeaLevel;
uniform float uTime;
uniform float uFlash;
uniform vec3 uEye;

out vec4 fragColor;

// ── Kingdom Palette (CONTRACT_3D.md) ─────────────────────────────────────────
vec3 kingdomColor(int k) {
  if (k == 1) return vec3(0.95, 0.24, 0.26); // Crimson #ef4444
  if (k == 2) return vec3(0.20, 0.52, 0.98); // Azure   #3b82f6
  if (k == 3) return vec3(0.98, 0.69, 0.08); // Gold    #f59e0b
  if (k == 4) return vec3(0.08, 0.78, 0.50); // Emerald #10b981
  return vec3(0.85, 0.85, 0.85);
}

// ── Procedural Noise & Voronoi Helpers ───────────────────────────────────────
float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.345);
  return fract(p.x * p.y);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * valueNoise(p);
    p = rot * p * 2.04 + vec2(13.7, 7.3);
    a *= 0.48;
  }
  return v;
}

// Returns distance to nearest Voronoi cell border (0 on crack, >0 in center)
float voronoiEdge(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  vec2 mr = vec2(0.0);
  vec2 mg = vec2(0.0);
  float md = 8.0;

  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < md) {
        md = d;
        mr = r;
        mg = g;
      }
    }
  }

  float edgeDist = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = mg + vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      vec2 r = g + o - f;
      if (dot(mr - r, mr - r) > 0.0001) {
        edgeDist = min(edgeDist, dot(0.5 * (mr + r), normalize(r - mr)));
      }
    }
  }
  return edgeDist;
}

// ── Grid Sampling Helpers ────────────────────────────────────────────────────
float sampleH(vec2 g) {
  return texture(uHeightTex, clamp(g, vec2(0.5), vec2(63.5)) / 64.0).r;
}

vec4 sampleCell(vec2 cell) {
  vec2 uv = (clamp(cell, vec2(0.0), vec2(63.0)) + 0.5) / 64.0;
  return texture(uDataTex, uv);
}

// Smoothly filtered fx and crater mask across cell centers to eliminate blocky squares
vec3 sampleSmoothEffects(vec2 g) {
  vec2 p = g - 0.5;
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);

  vec4 c00 = sampleCell(i);
  vec4 c10 = sampleCell(i + vec2(1.0, 0.0));
  vec4 c01 = sampleCell(i + vec2(0.0, 1.0));
  vec4 c11 = sampleCell(i + vec2(1.0, 1.0));

  float fire = mix(
    mix(max(c00.b, 0.0), max(c10.b, 0.0), u.x),
    mix(max(c01.b, 0.0), max(c11.b, 0.0), u.x),
    u.y
  );
  float ice = mix(
    mix(max(-c00.b, 0.0), max(-c10.b, 0.0), u.x),
    mix(max(-c01.b, 0.0), max(-c11.b, 0.0), u.x),
    u.y
  );
  float crater = mix(
    mix(step(6.5, c00.a), step(6.5, c10.a), u.x),
    mix(step(6.5, c01.a), step(6.5, c11.a), u.x),
    u.y
  );
  return vec3(fire, ice, crater);
}

// Smooth 4-kingdom ownership interpolation produces rounded, hand-crafted painted borders
void sampleTerritoryField(vec2 g, out int domK, out float domW, out float runnerW, out int runnerK) {
  vec2 p = g - 0.5;
  vec2 i = floor(p);
  vec2 f = fract(p);
  // Subtle rounded curve keeps corners organic while staying faithful to grid cells
  vec2 u = f * f * (3.0 - 2.0 * f);

  float w00 = (1.0 - u.x) * (1.0 - u.y);
  float w10 = u.x * (1.0 - u.y);
  float w01 = (1.0 - u.x) * u.y;
  float w11 = u.x * u.y;

  int o00 = int(floor(sampleCell(i).g + 0.5));
  int o10 = int(floor(sampleCell(i + vec2(1.0, 0.0)).g + 0.5));
  int o01 = int(floor(sampleCell(i + vec2(0.0, 1.0)).g + 0.5));
  int o11 = int(floor(sampleCell(i + vec2(1.0, 1.0)).g + 0.5));

  float weights[5];
  weights[0] = 0.0;
  weights[1] = 0.0;
  weights[2] = 0.0;
  weights[3] = 0.0;
  weights[4] = 0.0;

  if (o00 >= 0 && o00 <= 4) weights[o00] += w00;
  if (o10 >= 0 && o10 <= 4) weights[o10] += w10;
  if (o01 >= 0 && o01 <= 4) weights[o01] += w01;
  if (o11 >= 0 && o11 <= 4) weights[o11] += w11;

  domK = 0;
  domW = weights[0];
  runnerK = 0;
  runnerW = 0.0;

  for (int k = 1; k <= 4; k++) {
    float wk = weights[k];
    if (wk > domW) {
      runnerW = domW;
      runnerK = domK;
      domW = wk;
      domK = k;
    } else if (wk > runnerW) {
      runnerW = wk;
      runnerK = k;
    }
  }
}

// Crisp Sobel normal from linear heightmap (eliminates vertex-triangle shading creases)
vec3 computeTerrainNormal(vec2 g, float hScale) {
  float e = 0.72;
  float hTL = sampleH(g + vec2(-e, -e));
  float hT  = sampleH(g + vec2( 0, -e));
  float hTR = sampleH(g + vec2( e, -e));
  float hL  = sampleH(g + vec2(-e,  0));
  float hR  = sampleH(g + vec2( e,  0));
  float hBL = sampleH(g + vec2(-e,  e));
  float hB  = sampleH(g + vec2( 0,  e));
  float hBR = sampleH(g + vec2( e,  e));

  float dX = (hTR + 2.0 * hR + hBR) - (hTL + 2.0 * hL + hBL);
  float dZ = (hBL + 2.0 * hB + hBR) - (hTL + 2.0 * hT + hTR);
  float scale = hScale / (8.0 * e * ${WORLD_SCALE.toFixed(2)});
  return normalize(vec3(-dX * scale, 1.0, -dZ * scale));
}

// Fast 4-tap cavity ambient occlusion (2x fewer texture taps, identical depth!)
float computeCavityAO(vec2 g, float h) {
  float r1 = 1.85;
  float avg1 = 0.25 * (
    sampleH(g + vec2(r1, 0.0)) +
    sampleH(g - vec2(r1, 0.0)) +
    sampleH(g + vec2(0.0, r1)) +
    sampleH(g - vec2(0.0, r1))
  );
  float occ = max(avg1 - h, 0.0) * 6.8;
  return clamp(1.0 - occ * 0.85, 0.58, 1.0);
}

void main() {
  // Keep seabed intact beneath translucent water; only trim the deepest ocean skirt
  if (vHeight < 0.04) discard;

  vec3 sunDir = normalize(vec3(0.55, 0.85, 0.42));
  vec3 viewDir = normalize(uEye - vWorldPos);
  vec3 baseNormal = computeTerrainNormal(vGrid, uHeightScale);

  // Subtle world-space painterly noise fields
  vec2 wpXZ = vWorldPos.xz;
  float meadowVar = fbm2(wpXZ * 0.14 + vec2(4.2, 9.1));
  float detailNoise = valueNoise(wpXZ * 0.72 + vec2(17.3, 3.8));
  float ridgeNoise = fbm2(wpXZ * 0.28 + vec2(-11.4, 23.6));

  // Smooth effects & crater state
  vec3 fxInfo = sampleSmoothEffects(vGrid);
  float fireAmt = fxInfo.x;
  float iceAmt = fxInfo.y;
  float craterAmt = fxInfo.z;

  // Sculpted normal micro-relief (gentle on grass, stratified on cliffs, gated Voronoi crags ONLY on alpine peak!)
  float alpineMask = smoothstep(0.50, 0.72, vHeight);
  float rockSlopeBase = max(smoothstep(0.79, 0.61, baseNormal.y), alpineMask * 0.85);
  float strata = sin(vWorldPos.y * 4.2 + ridgeNoise * 4.2 + meadowVar * 1.6);
  float cliffJitter = (detailNoise - 0.5) * 0.48 + strata * 0.34;
  vec3 cragNormal = vec3(0.0);
  float cragB = 0.25;
  if (alpineMask > 0.01) {
    float cragA = voronoiEdge(wpXZ * 0.30 + vec2(3.1, -2.4));
    cragB = voronoiEdge(wpXZ * 0.62 + vec2(-5.2, 6.7));
    cragNormal = vec3(
      (voronoiEdge((wpXZ + vec2(0.24, 0.0)) * 0.30 + vec2(3.1, -2.4)) - cragA) * 3.4,
      0.0,
      (voronoiEdge((wpXZ + vec2(0.0, 0.24)) * 0.30 + vec2(3.1, -2.4)) - cragA) * 3.4
    );
  }
  vec3 bump = vec3(
    (valueNoise(wpXZ * 1.05) - 0.5),
    0.0,
    (valueNoise(wpXZ * 1.05 + vec2(19.7, 31.3)) - 0.5)
  );
  vec3 N = normalize(
    baseNormal
    + bump * mix(0.06, 0.28, rockSlopeBase)
    + cragNormal * alpineMask * 0.72
    + vec3(0.0, (cliffJitter * 0.16 + (cragB - 0.25) * 0.28 * alpineMask) * rockSlopeBase, 0.0)
  );

  // ── 1. Biome Base Albedo ───────────────────────────────────────────────────
  float h = vHeight;
  float hJitter = h + (meadowVar - 0.5) * 0.035;

  // Deep tropical seabed -> golden sunlit beach
  vec3 deepBed   = vec3(0.10, 0.34, 0.46);
  vec3 shallow   = vec3(0.32, 0.68, 0.68);
  vec3 wetSand   = vec3(0.56, 0.44, 0.29);
  vec3 warmSand  = vec3(0.96, 0.86, 0.62);

  // Joyful Supercell / Bad North emerald-sage rolling hills (richer depth, zero pastel wash)
  vec3 grassLow  = vec3(0.36, 0.69, 0.27);
  vec3 grassSun  = vec3(0.49, 0.76, 0.30);
  vec3 grassMid  = vec3(0.23, 0.54, 0.28);
  vec3 grassHigh = vec3(0.30, 0.48, 0.29);
  vec3 highland  = vec3(0.42, 0.45, 0.43);

  // Stylized rocky slate cliffs & snow-dusted jagged peaks
  vec3 cliffCool = vec3(0.29, 0.32, 0.38);
  vec3 cliffWarm = vec3(0.46, 0.42, 0.37);
  vec3 cliffOchre = vec3(0.56, 0.48, 0.38);
  vec3 peakRock  = vec3(0.30, 0.34, 0.42);
  vec3 snowBright = vec3(0.94, 0.97, 1.00);
  vec3 snowCool   = vec3(0.68, 0.80, 0.94);

  // Lapping shoreline moisture line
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

    // Meadow grass rising gracefully above the beach
    float tGrass = smoothstep(0.312, 0.352, hJitter);
    vec3 meadow = mix(grassLow, grassSun, smoothstep(0.32, 0.72, meadowVar));
    float tHill = smoothstep(0.38, 0.56, hJitter);
    meadow = mix(meadow, grassMid, tHill * 0.88);
    // Subtle sun-kissed warm olive variation on high rolling crests
    meadow = mix(meadow, grassHigh, smoothstep(0.54, 0.68, hJitter));
    meadow += vec3(0.03, 0.04, -0.02) * (detailNoise - 0.5);
    albedo = mix(albedo, meadow, tGrass);

    // Highland scree / alpine lichen transition
    float tHighland = smoothstep(0.60, 0.73, hJitter);
    albedo = mix(albedo, highland, tHighland);
  }

  // Crisp rocky cliffs wherever normal.y drops below ~0.72
  float cliffMask = smoothstep(0.76, 0.63, baseNormal.y);
  // Subtle mossy lip clinging right on the upper edge of ledges
  float mossLip = smoothstep(0.79, 0.72, baseNormal.y) * smoothstep(0.66, 0.73, baseNormal.y) * step(0.33, h);
  albedo = mix(albedo, vec3(0.29, 0.53, 0.28), mossLip * 0.38 * (1.0 - smoothstep(0.68, 0.78, h)));

  float band = clamp(strata * 0.5 + 0.5, 0.0, 1.0);
  vec3 cliffCol = mix(cliffCool, cliffWarm, band);
  cliffCol = mix(cliffCol, cliffOchre, smoothstep(0.74, 0.94, band) * 0.45);
  // Slightly darker cliff rock at high alpine elevations
  cliffCol = mix(cliffCol, peakRock, smoothstep(0.64, 0.80, h) * 0.65);
  // Don't put heavy cliff rock underwater
  cliffMask *= smoothstep(uSeaLevel - 0.015, uSeaLevel + 0.02, h);
  albedo = mix(albedo, cliffCol, cliffMask);

  // Sculpted dark volcanic basalt peak with warm sun-baked ridges (tropical Pocket God volcano — NO snow!)
  float cragRidge = abs(ridgeNoise - 0.5) * 2.0;
  float alpineRockMask = smoothstep(0.56, 0.74, h + (ridgeNoise - 0.5) * 0.06);
  vec3 volcanicSlope = mix(vec3(0.24, 0.22, 0.25), vec3(0.38, 0.31, 0.27), clamp(0.35 + 0.65 * cragRidge, 0.0, 1.0));
  // Scatter basalt down the cone's toes, including on seeds with low grassy foothills.
  float apron = 1.0 - smoothstep(8.5, 12.2, length(wpXZ) + (ridgeNoise - 0.5) * 3.0);
  albedo = mix(albedo, volcanicSlope, max(alpineRockMask, apron) * 0.92);
  float snowMask = 0.0;

  // Subtle shoreline sea-foam ribbon kissing the wet sand
  float foamDelta = (h - (uSeaLevel + shoreWave * 0.65)) / 0.0085;
  float foamBand = exp(-(foamDelta * foamDelta));
  float foamNoise = smoothstep(0.32, 0.74, valueNoise(wpXZ * 2.1 + vec2(uTime * 0.35, -uTime * 0.25)));
  albedo = mix(albedo, vec3(0.95, 0.98, 1.0), foamBand * (0.48 + 0.40 * foamNoise));

  // ── 2. Scorched Meteor Crater Floor (bldg == 7) ────────────────────────────
  float magmaEmissive = 0.0;
  vec3 magmaColor = vec3(0.0);
  if (craterAmt > 0.01) {
    float cMask = smoothstep(0.08, 0.65, craterAmt);
    vec3 basalt = mix(vec3(0.11, 0.10, 0.12), vec3(0.24, 0.20, 0.18), detailNoise);
    albedo = mix(albedo, basalt, cMask * 0.92);

    // Molten glowing Voronoi veins pulsing inside the crater bowl
    float crackScale = 1.65;
    float crackFlow = uTime * 0.07;
    float vEdge = voronoiEdge(wpXZ * crackScale + vec2(crackFlow, -crackFlow * 0.6));
    float vein = 1.0 - smoothstep(0.018, 0.135, vEdge);
    float fineVein = 1.0 - smoothstep(0.01, 0.08, voronoiEdge(wpXZ * 3.4 - vec2(crackFlow * 1.4, crackFlow)));
    float heat = clamp(0.42 + fireAmt * 0.75, 0.35, 1.15);
    float pulse = 0.80 + 0.20 * sin(uTime * 3.6 + wpXZ.x * 0.9 + wpXZ.y * 1.1);

    magmaEmissive = cMask * clamp((vein * 1.1 + fineVein * 0.45) * heat * pulse, 0.0, 1.3);
    magmaColor = mix(vec3(0.98, 0.24, 0.04), vec3(1.0, 0.88, 0.28), clamp(vein * heat * 0.88, 0.0, 1.0));
  }

  // ── 2b. Persistent Stylized Crimson Blood Splatters (on grass, sand, AND meteor craters!) ─
  float bloodRaw = texture(uBloodTex, clamp(vGrid, vec2(0.5), vec2(63.5)) / 64.0).r;
  float bloodMask = 0.0;
  if (bloodRaw > 0.012 && h > uSeaLevel - 0.025) {
    // Organic multi-scale splatter blotches + fine arterial specks so grass/rock still breathes through
    float poolShape = fbm2(wpXZ * 0.85 + vec2(4.2, -7.1));
    float blotch    = valueNoise(wpXZ * 2.25 + vec2(-9.4, 2.7));
    float specks    = valueNoise(wpXZ * 6.4 + vec2(1.7, 8.3));
    float spatter   = poolShape * 0.48 + blotch * 0.34 + specks * 0.18;
    float landGate  = smoothstep(uSeaLevel - 0.02, uSeaLevel + 0.012, h);

    // Main irregular crimson pools (leaves gaps even in heavy carnage)
    float density   = sqrt(clamp(bloodRaw, 0.0, 1.0));
    float thresh    = mix(0.75, 0.40, density);
    float mainPool  = smoothstep(thresh - 0.06, thresh + 0.05, spatter);
    // Scattered droplet flecks around the blast zone
    float fleckCut  = mix(0.85, 0.64, density);
    float flecks    = smoothstep(fleckCut - 0.03, fleckCut + 0.02, specks * 0.72 + blotch * 0.28);

    bloodMask = clamp(max(mainPool, flecks * 0.88), 0.0, 1.0) * smoothstep(0.012, 0.08, bloodRaw) * landGate;

    // Kit Langton Blood crimson (#e11d38) — kept vivid even against dark crater rock!
    float core = smoothstep(thresh + 0.04, thresh + 0.24, spatter);
    vec3 freshBlood = mix(vec3(0.88, 0.07, 0.18), vec3(0.95, 0.10, 0.22), craterAmt * 0.65);
    vec3 deepBlood  = mix(vec3(0.42, 0.015, 0.065), vec3(0.56, 0.03, 0.09), craterAmt * 0.65);
    vec3 bloodCol   = mix(freshBlood, deepBlood, core * 0.80);
    albedo = mix(albedo, bloodCol, bloodMask * 0.90);
    // Slightly soften crater magma where thick blood pools over it, leaving glowing cracks peeking through
    magmaEmissive *= (1.0 - bloodMask * 0.45);
  }

  // ── 3. Hand-Crafted Painted Territory Borders ──────────────────────────────
  if (h > uSeaLevel + 0.008) {
    int domK, runnerK;
    float domW, runnerW;
    sampleTerritoryField(vGrid, domK, domW, runnerW, runnerK);

    if (domK > 0) {
      vec3 kc = kingdomColor(domK);
      float shoreFade = smoothstep(uSeaLevel + 0.008, uSeaLevel + 0.032, h);
      // Keep borders softer on sheer cliffs & crisp bright snow
      float surfaceKeep = mix(1.0, 0.58, cliffMask) * mix(1.0, 0.72, snowMask);

      // Gentle watercolor interior tint lets sunlit biomes shine through
      float interiorTint = 0.14 * shoreFade * surfaceKeep * (1.0 - craterAmt * 0.65);
      albedo = mix(albedo, kc, interiorTint);

      // Smooth rounded signed distance to the nearest kingdom/neutral border
      float edgeDist = domW - runnerW;
      float aa = max(fwidth(edgeDist), 0.018);

      // Active frontline (border touches a rival kingdom directly) glows brighter!
      float isFrontline = (runnerK > 0) ? 1.0 : 0.0;
      float bandWidth = mix(0.24, 0.30, isFrontline);
      float borderBand = 1.0 - smoothstep(bandWidth - aa, bandWidth + aa * 1.5, edgeDist);
      float crispLine = 1.0 - smoothstep(0.055 - aa * 0.5, 0.055 + aa * 1.2, abs(edgeDist - 0.11));

      vec3 borderCol = mix(kc * 1.08, mix(kc, vec3(1.0, 0.98, 0.90), 0.38), isFrontline * 0.55);
      float borderAlpha = clamp(borderBand * 0.66 + crispLine * 0.44, 0.0, 0.92) * shoreFade * mix(1.0, 0.76, cliffMask * 0.5);
      albedo = mix(albedo, borderCol, borderAlpha);

      // Hand-painted dark-ink edge hairline applied on top grounds the border on bright grass/snow/sand
      float inkEdge = 1.0 - smoothstep(0.0, 0.065 + aa, edgeDist);
      albedo = mix(albedo, kc * 0.28, inkEdge * 0.62 * shoreFade);
    }
  }

  // ── 4. Warm Sun Key + Cool Sky Hemisphere + Rim + Drifting Cloud Shadows ───
  float ndl = max(dot(N, sunDir), 0.0);
  // Stylized wrapped diffuse gives rich, readable sculpted volumes without harsh black sides
  float sunWrap = smoothstep(-0.08, 0.95, dot(N, sunDir));
  float sunTerm = mix(ndl, sunWrap, 0.24);

  // Two-layer soft drifting cloud shadows projected onto hills along the sun ray
  vec2 cloudShift = sunDir.xz / max(sunDir.y, 0.4) * vWorldPos.y;
  vec2 cUV1 = (wpXZ - cloudShift) * 0.046 + vec2(uTime * 0.019, uTime * 0.011);
  vec2 cUV2 = (wpXZ - cloudShift) * 0.082 + vec2(-uTime * 0.012, uTime * 0.017) + vec2(17.4, -9.2);
  float cField = fbm2(cUV1) * 0.68 + valueNoise(cUV2) * 0.32;
  float cloudShadow = smoothstep(0.56, 0.78, cField);
  float sunVis = mix(1.0, 0.68, cloudShadow);

  // Cavity AO softens crevices, valleys, and cliff toes
  float ao = computeCavityAO(vGrid, h) * (1.0 - 0.36 * apron);

  // Cool sky zenith bounce + warm turf/earth ground bounce
  float hemi = N.y * 0.5 + 0.5;
  vec3 skyBounce = mix(vec3(0.24, 0.28, 0.25), vec3(0.45, 0.64, 0.88), hemi);
  vec3 sunColor = vec3(1.14, 1.03, 0.86);

  vec3 lit = albedo * (skyBounce * ao + sunColor * sunTerm * sunVis * mix(0.76, 1.0, ao));

  // Wet-sand shoreline glistening sun specular
  float wetMask = (1.0 - smoothstep(wetTop - 0.008, wetTop + 0.020, h)) * smoothstep(uSeaLevel - 0.022, uSeaLevel - 0.002, h);
  float ndvInv = clamp(1.0 - max(dot(N, viewDir), 0.0), 0.0001, 1.0);
  if (wetMask > 0.01 || bloodMask > 0.05) {
    vec3 H = normalize(sunDir + viewDir);
    float specWet = pow(max(dot(N, H), 0.0001), 46.0);
    float fresWet = pow(ndvInv, 3.0);
    lit += vec3(1.0, 0.96, 0.84) * specWet * wetMask * 0.85 * sunVis;
    lit += vec3(0.62, 0.86, 0.96) * fresWet * wetMask * 0.28;
    // Glossy wet sheen on fresh crimson blood pools
    lit += vec3(1.0, 0.32, 0.38) * specWet * bloodMask * 0.55 * sunVis;
  }

  // Subtle crystalline sparkle on sunlit snow peaks
  if (snowMask > 0.05) {
    float spark = hash21(floor(wpXZ * 9.0) + vec2(floor(uTime * 1.2)));
    float sparkMask = smoothstep(0.965, 0.998, spark);
    vec3 H = normalize(sunDir + viewDir);
    float specSnow = pow(max(dot(N, H), 0.0001), 22.0);
    lit += vec3(0.90, 0.96, 1.0) * snowMask * (specSnow * 0.22 + sparkMask * 0.35 * sunVis);
  }

  // Stylized warm/cool rim light separates hill crests & peaks cleanly from the sky
  float fresnel = pow(ndvInv, 3.2);
  float rimHeight = smoothstep(uSeaLevel, 0.72, h);
  lit += mix(vec3(0.42, 0.68, 0.92), vec3(1.0, 0.92, 0.74), max(dot(sunDir, -viewDir), 0.0))
       * fresnel * (0.10 + 0.14 * rimHeight) * (0.55 + 0.45 * N.y);

  // Subtle cool tint in cloud shadows so shading stays fresh and vibrant
  lit = mix(lit, lit * vec3(0.86, 0.94, 1.08), cloudShadow * 0.35);

  // Add glowing molten magma fissures in craters
  if (magmaEmissive > 0.005) {
    lit = mix(lit, magmaColor * 1.25, clamp(magmaEmissive * 0.88, 0.0, 1.0));
    lit += vec3(1.0, 0.36, 0.06) * magmaEmissive * 0.32;
  }

  // ── 5. Frosted Crystalline Ice Sheen (fx < 0) ──────────────────────────────
  if (iceAmt > 0.015) {
    float iceMask = smoothstep(0.03, 0.55, iceAmt);
    float iceFacet = 1.0 - smoothstep(0.0, 0.22, voronoiEdge(wpXZ * 2.1 + vec2(3.1, 7.4)));
    vec3 iceBase = mix(vec3(0.58, 0.86, 0.99), vec3(0.92, 0.98, 1.0), iceFacet * 0.65 + 0.25 * hemi);
    lit = mix(lit, iceBase, iceMask * 0.68);

    vec3 H = normalize(sunDir + viewDir);
    float iceSpec = pow(max(dot(N, H), 0.0001), 42.0);
    float iceRim = pow(ndvInv, 2.5);
    lit += vec3(0.86, 0.97, 1.0) * (iceSpec * 0.72 + iceRim * 0.38) * iceMask;
  }

  // ── 6. Roaring Wildfire Glow (fx > 0) ──────────────────────────────────────
  if (fireAmt > 0.015) {
    float fMask = smoothstep(0.03, 0.45, fireAmt);
    float swirl1 = fbm2(wpXZ * 1.35 + vec2(uTime * 0.9, -uTime * 2.1));
    float swirl2 = valueNoise(wpXZ * 2.9 + vec2(-uTime * 1.4, -uTime * 3.0));
    float flame = clamp(swirl1 * 0.70 + swirl2 * 0.42, 0.0, 1.0);
    float pulse = 0.78 + 0.22 * sin(uTime * 14.0 + wpXZ.x * 2.4 + wpXZ.y * 2.9);

    // Charred soil halo beneath active flames
    lit = mix(lit, lit * vec3(0.32, 0.22, 0.18), fMask * 0.72);
    vec3 emberCol = mix(vec3(0.95, 0.18, 0.03), vec3(1.0, 0.56, 0.08), flame);
    vec3 hotCore = mix(emberCol, vec3(1.0, 0.94, 0.36), smoothstep(0.42, 0.88, flame * fireAmt * pulse));
    float fireBlend = clamp(fMask * (0.48 + 0.58 * flame * pulse), 0.0, 0.94);
    lit = mix(lit, hotCore * 1.18, fireBlend);
    lit += vec3(1.0, 0.44, 0.10) * fMask * (0.20 + 0.25 * pulse);
  }

  // ── 7. Impact / Lightning Flash Bounce ─────────────────────────────────────
  if (uFlash > 0.001) {
    float f = clamp(uFlash, 0.0, 1.0);
    lit += vec3(1.0, 0.96, 0.88) * f * (0.24 + 0.28 * hemi);
  }

  // ── 8. Gentle Aerial Horizon Mist & Crisp Tone Finish ──────────────────────
  float dist = length(uEye - vWorldPos);
  float fog = smoothstep(125.0, 260.0, dist);
  vec3 horizonColor = vec3(0.34, 0.68, 0.86);
  lit = mix(lit, horizonColor, fog * 0.54);

  // Soft shoulder roll-off keeps snow bright & grass juicy without harsh clipping
  lit = lit / (vec3(1.0) + max(lit - vec3(0.86), vec3(0.0)) * 0.42);
  fragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
}
`;

/**
 * Create the stylized 3D terrain mesh renderer.
 * @param {WebGL2RenderingContext} gl
 */
export function createTerrain3D(gl) {
  if (!gl) {
    throw new Error('createTerrain3D: valid WebGL2RenderingContext required');
  }

  const program = linkProgram(gl, VERT_SRC, FRAG_SRC);

  // Build 128x128 smooth grid mesh (16,641 verts, 32,768 tris)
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

  // Zero-copy RGBA32F direct upload when OES_texture_float_linear is supported (Apple Silicon, iOS, Desktop GPUs!)
  // Eliminates 28,672 JS float16 conversions + duplicate texture upload per tick!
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

  // When using direct RGBA32F, unit 1 binds the SAME texture with a NEAREST sampler (0 extra VRAM upload!)
  let dataTex = heightTex;
  let nearestSampler = null;
  if (useFloat32Direct) {
    nearestSampler = gl.createSampler();
    gl.samplerParameteri(nearestSampler, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.samplerParameteri(nearestSampler, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.samplerParameteri(nearestSampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.samplerParameteri(nearestSampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  } else {
    dataTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, dataTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, GRID_W, GRID_H, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  gl.bindTexture(gl.TEXTURE_2D, null);

  // 64x64 R8 persistent blood-stain texture (4 KB total, zero lag)
  const bloodPixels = new Uint8Array(GRID_CELLS);
  const bloodTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, bloodTex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, GRID_W, GRID_H, 0, gl.RED, gl.UNSIGNED_BYTE, bloodPixels);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);
  let bloodDirty = false;

  // Deterministic fast hash for outward droplet scatter on blood splats
  let splatSeed = 0x51f15e5;
  function addBloodSplat(gx, gy, amount = 14) {
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    if (cx < 0 || cx >= GRID_W || cy < 0 || cy >= GRID_H) return;
    const idx = cy * GRID_W + cx;
    const next = bloodPixels[idx] + amount;
    bloodPixels[idx] = next > 255 ? 255 : next;

    // Scatter a splash droplet 1-2 tiles outward so meteor blasts paint crimson around the crater rim too
    splatSeed = (splatSeed * 1664525 + 1013904223) >>> 0;
    const dx = ((splatSeed & 3) - 1.5) * 1.6;
    const dy = (((splatSeed >>> 4) & 3) - 1.5) * 1.6;
    const sx = Math.floor(gx + dx);
    const sy = Math.floor(gy + dy);
    if (sx >= 0 && sx < GRID_W && sy >= 0 && sy < GRID_H) {
      const sidx = sy * GRID_W + sx;
      const sv = bloodPixels[sidx] + Math.max(5, Math.round(amount * 0.55));
      bloodPixels[sidx] = sv > 255 ? 255 : sv;
    }
    bloodDirty = true;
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
      const idx = sy * GRID_W + sx;
      const v = bloodPixels[idx] + amt;
      bloodPixels[idx] = v > 255 ? 255 : v;
      // Radial splatter tail outward from crater rim
      const sx2 = Math.floor(gx + Math.cos(ang) * (r + 1.25));
      const sy2 = Math.floor(gy + Math.sin(ang) * (r + 1.25));
      if (sx2 >= 0 && sx2 < GRID_W && sy2 >= 0 && sy2 < GRID_H) {
        const idx2 = sy2 * GRID_W + sx2;
        const v2 = bloodPixels[idx2] + Math.round(amt * 0.65);
        bloodPixels[idx2] = v2 > 255 ? 255 : v2;
      }
    }
    bloodDirty = true;
  }

  function clearBlood() {
    bloodPixels.fill(0);
    bloodDirty = true;
  }

  // Pre-allocated CPU staging buffers (only used on fallback GPUs without OES_texture_float_linear)
  const heightPixels = useFloat32Direct ? null : new Uint16Array(GRID_CELLS * 4);
  const dataPixels = useFloat32Direct ? null : new Uint16Array(GRID_CELLS * 4);

  const uniforms = {
    heightTex: gl.getUniformLocation(program, 'uHeightTex'),
    dataTex: gl.getUniformLocation(program, 'uDataTex'),
    bloodTex: gl.getUniformLocation(program, 'uBloodTex'),
    vp: gl.getUniformLocation(program, 'uVP'),
    heightScale: gl.getUniformLocation(program, 'uHeightScale'),
    seaLevel: gl.getUniformLocation(program, 'uSeaLevel'),
    time: gl.getUniformLocation(program, 'uTime'),
    flash: gl.getUniformLocation(program, 'uFlash'),
    eye: gl.getUniformLocation(program, 'uEye'),
  };

  let initialized = false;

  /**
   * Upload the latest 64x64x4 simulation grid into GPU texture(s).
   * Zero-copy direct Float32 upload on modern GPUs!
   * @param {Float32Array} gridFloat
   */
  function updateTextures(gridFloat) {
    if (!gridFloat || gridFloat.length < GRID_CELLS * 4) return;

    if (useFloat32Direct) {
      gl.bindTexture(gl.TEXTURE_2D, heightTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID_W, GRID_H, gl.RGBA, gl.FLOAT, gridFloat, 0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      initialized = true;
      return;
    }

    for (let i = 0; i < GRID_CELLS; i++) {
      const b = i * 4;
      const rawH = gridFloat[b];
      const rawOwn = gridFloat[b + 1];
      const rawFx = gridFloat[b + 2];
      const rawBldg = gridFloat[b + 3];

      const h = Number.isFinite(rawH) ? clamp01(rawH) : 0;
      const own = Number.isFinite(rawOwn) ? (rawOwn < 0 ? 0 : rawOwn > 4 ? 4 : rawOwn) : 0;
      const fx = Number.isFinite(rawFx) ? (rawFx < -1 ? -1 : rawFx > 1 ? 1 : rawFx) : 0;
      const bldg = Number.isFinite(rawBldg) ? (rawBldg < 0 ? 0 : rawBldg > 7 ? 7 : rawBldg) : 0;

      heightPixels[b]     = f32ToF16(h);
      heightPixels[b + 1] = f32ToF16(own * 0.25);
      heightPixels[b + 2] = f32ToF16(clamp01(fx * 0.5 + 0.5));
      heightPixels[b + 3] = f32ToF16(bldg / 7.0);

      dataPixels[b]     = heightPixels[b];
      dataPixels[b + 1] = f32ToF16(own);
      dataPixels[b + 2] = f32ToF16(fx);
      dataPixels[b + 3] = f32ToF16(bldg);
    }

    gl.bindTexture(gl.TEXTURE_2D, heightTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID_W, GRID_H, gl.RGBA, gl.HALF_FLOAT, heightPixels);

    gl.bindTexture(gl.TEXTURE_2D, dataTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID_W, GRID_H, gl.RGBA, gl.HALF_FLOAT, dataPixels);

    gl.bindTexture(gl.TEXTURE_2D, null);
    initialized = true;
  }

  /**
   * Return the LINEAR height texture (R = elevation 0..1).
   * @returns {WebGLTexture}
   */
  function getHeightTex() {
    return heightTex;
  }

  /**
   * Render the sculpted 3D island terrain.
   * @param {Float32Array} vp - 4x4 column-major view-projection matrix
   * @param {Float32Array|number[]} eye - camera world position [x, y, z]
   * @param {number} [timeSec=0] - elapsed time in seconds
   * @param {number} [flashAmt=0] - lightning/meteor flash intensity (0..1)
   */
  function render(vp, eye, timeSec = 0, flashAmt = 0) {
    if (!initialized || !vp || vp.length < 16) return;

    const ex = eye && Number.isFinite(eye[0]) ? eye[0] : 0;
    const ey = eye && Number.isFinite(eye[1]) ? eye[1] : 40;
    const ez = eye && Number.isFinite(eye[2]) ? eye[2] : 55;
    const t = Number.isFinite(timeSec) ? timeSec : 0;
    const flash = Number.isFinite(flashAmt) ? clamp01(flashAmt) : 0;

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.disable(gl.BLEND);

    gl.useProgram(program);
    gl.bindVertexArray(vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, heightTex);
    gl.uniform1i(uniforms.heightTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, dataTex);
    if (nearestSampler) gl.bindSampler(1, nearestSampler);
    gl.uniform1i(uniforms.dataTex, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, bloodTex);
    if (bloodDirty) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID_W, GRID_H, gl.RED, gl.UNSIGNED_BYTE, bloodPixels);
      bloodDirty = false;
    }
    gl.uniform1i(uniforms.bloodTex, 2);

    gl.uniformMatrix4fv(uniforms.vp, false, vp);
    gl.uniform1f(uniforms.heightScale, HEIGHT_SCALE);
    gl.uniform1f(uniforms.seaLevel, SEA_LEVEL);
    gl.uniform1f(uniforms.time, t);
    gl.uniform1f(uniforms.flash, flash);
    gl.uniform3f(uniforms.eye, ex, ey, ez);

    gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);

    if (nearestSampler) gl.bindSampler(1, null);
    gl.bindVertexArray(null);
  }

  return {
    updateTextures,
    getHeightTex,
    addBloodSplat,
    addBloodBlast,
    clearBlood,
    render,
  };
}

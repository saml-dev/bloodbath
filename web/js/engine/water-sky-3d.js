/**
 * BLOODBATH — Stylized Wind Waker / Bad North Coastal Sky & Reflective Ocean (WebGL2)
 * Performance-hardened:
 *   - Sky renders AFTER opaque terrain/props/islanders with depthFunc(LEQUAL) & z=0.9999
 *     so hardware Early-Z skips ~60% of occluded screen pixels!
 *   - Uses shared tileable 256x256 RGBA8 noise texture (replaces 3x fbm3 in sky and
 *     7x vNoise + 2x 9-tap Voronoi loops in water).
 *   - Uses precomputed 64x64 surface texture (1 tap for smoothed height + shoreline slope
 *     instead of 9 separate heightmap taps per ocean pixel!).
 */

import { createSharedNoiseTexture } from './noise-tex.js?v=73';

const WORLD_SCALE = 1.5;
const HEIGHT_SCALE = 16.5;
const SEA_LEVEL = 0.28;
const SEA_Y = SEA_LEVEL * HEIGHT_SCALE; // 4.62
const OCEAN_HALF_EXTENT = 360.0;
const OCEAN_SUBDIV = 64;

const SKY_VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  gl_Position = vec4(p, 0.9999, 1.0);
  vUv = p * 0.5 + 0.5;
}
`;

const SKY_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uNoiseTex;
uniform float uTime;
uniform float uAspect;
uniform float uFlash;
out vec4 fragColor;

void main() {
  vec2 uv = vUv;
  float t = uTime;
  float aspect = max(uAspect, 0.35);

  vec3 seaBounce = vec3(0.20, 0.58, 0.80);
  vec3 horizonAqua = vec3(0.56, 0.86, 0.94);
  vec3 horizonWarm = vec3(0.99, 0.93, 0.78);
  vec3 midAzure = vec3(0.22, 0.64, 0.93);
  vec3 zenithBlue = vec3(0.09, 0.42, 0.85);

  vec3 sky = mix(seaBounce, horizonAqua, smoothstep(0.0, 0.48, uv.y));
  sky = mix(sky, midAzure, smoothstep(0.46, 0.76, uv.y));
  sky = mix(sky, zenithBlue, smoothstep(0.72, 1.02, uv.y));

  vec2 sunUv = vec2(0.76, 0.78);
  vec2 delta = (uv - sunUv) * vec2(aspect, 1.0);
  float sunDist = length(delta);

  float hd = (uv.y - 0.48) * 3.8;
  float horizonBand = exp(-hd * hd);
  float sunSide = smoothstep(-0.3, 1.1, uv.x);
  sky = mix(sky, horizonWarm, horizonBand * (0.16 + 0.30 * sunSide));

  float pulse = 1.0 + 0.03 * sin(t * 0.85);
  float wideHalo = exp(-sunDist * 2.1) * 0.34 * pulse;
  float innerHalo = exp(-sunDist * 6.8) * 0.55 * pulse;
  float sunCore = smoothstep(0.082, 0.038, sunDist);

  sky += vec3(1.00, 0.86, 0.54) * wideHalo;
  sky += vec3(1.00, 0.93, 0.72) * innerHalo;
  sky = mix(sky, vec3(1.00, 0.98, 0.88), sunCore * 0.92);

  float angle = atan(delta.y, delta.x);
  float rWave = sin(angle * 7.0 + t * 0.08) * 0.5 + 0.5;
  float rays = rWave * rWave * rWave;
  sky += vec3(1.0, 0.94, 0.76) * rays * exp(-sunDist * 3.4) * 0.075;

  // Painterly high-altitude drifting cloud ribbons using 2 noise texture fetches (was 9 valueNoise!)
  float cloudZone = smoothstep(0.42, 0.62, uv.y) * smoothstep(1.04, 0.80, uv.y);
  if (cloudZone > 0.001) {
    vec2 cuv = vec2(uv.x * aspect * 0.26 + t * 0.0015, (uv.y - 0.52) * 0.65);
    float n1 = texture(uNoiseTex, cuv).r;
    float n2 = texture(uNoiseTex, cuv * 1.9 + vec2(-t * 0.0022, 0.43)).g;
    float wisp = smoothstep(0.49, 0.72, n1 * 0.72 + n2 * 0.28);
    float rim = smoothstep(0.45, 0.78, texture(uNoiseTex, cuv + vec2(0.008, 0.012)).r);
    vec3 cloudShade = vec3(0.76, 0.89, 0.97);
    vec3 cloudLit = mix(vec3(1.00, 0.99, 0.96), vec3(1.00, 0.93, 0.78), exp(-sunDist * 2.0) * 0.65);
    vec3 cloudCol = mix(cloudShade, cloudLit, smoothstep(0.25, 0.72, rim + 0.15));
    sky = mix(sky, cloudCol, wisp * cloudZone * 0.48);
  }

  float lowMist = smoothstep(0.36, 0.0, uv.y);
  sky = mix(sky, vec3(0.18, 0.56, 0.79), lowMist * 0.22);

  float flash = clamp(uFlash, 0.0, 1.5);
  if (flash > 0.001) {
    float boltVeil = 0.78 + 0.22 * texture(uNoiseTex, vec2(uv.x * 0.55, uv.y * 0.28 + t * 0.35)).g;
    vec3 flashTint = mix(vec3(0.84, 0.93, 1.00), vec3(1.00, 1.00, 1.00), clamp(flash, 0.0, 1.0));
    sky = mix(sky, flashTint, clamp(flash * 0.78 * boltVeil, 0.0, 0.96));
    sky += flashTint * pow(max(1e-4, uv.y), 0.7) * flash * 0.32;
  }

  fragColor = vec4(clamp(sky, 0.0, 1.0), 1.0);
}
`;

const WATER_VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aXZ;
uniform mat4 uVP;
uniform sampler2D uHeightTex;
uniform float uSeaY;
uniform float uTime;
out vec3 vWorld;
out float vSwell;

float sampleIslandHeight(vec2 xz) {
  vec2 g = xz * (1.0 / ${WORLD_SCALE.toFixed(2)}) + 32.0;
  float margin = min(min(g.x, 64.0 - g.x), min(g.y, 64.0 - g.y));
  float mask = smoothstep(0.0, 3.5, margin);
  vec2 uv = clamp(g, vec2(0.5), vec2(63.5)) * (1.0 / 64.0);
  float h = texture(uHeightTex, uv).r;
  return mix(0.04, h, mask);
}

void main() {
  float h = sampleIslandHeight(aXZ);
  float depth = max(0.0, 0.28 - h);
  float openMask = smoothstep(0.035, 0.17, depth);
  float farMask = smoothstep(240.0, 110.0, length(aXZ));

  float t = uTime;
  float s1 = sin(aXZ.x * 0.19 + aXZ.y * 0.07 + t * 1.15);
  float s2 = cos(aXZ.y * 0.23 - aXZ.x * 0.11 + t * 0.92);
  float s3 = sin((aXZ.x - aXZ.y) * 0.12 - t * 0.74);
  float swell = (s1 * 0.50 + s2 * 0.34 + s3 * 0.16) * 0.16 * openMask * farMask;

  vec3 wp = vec3(aXZ.x, uSeaY + swell, aXZ.y);
  vWorld = wp;
  vSwell = swell;
  gl_Position = uVP * vec4(wp, 1.0);
}
`;

const WATER_FRAG_SRC = `#version 300 es
precision highp float;
in vec3 vWorld;
in float vSwell;
uniform sampler2D uSurfaceTex; // R=nx, G=nz, B=ao, A=5-tap smoothed height
uniform sampler2D uNoiseTex;   // REPEAT RGBA8: R=fbm3, G=detail, B=bumpX, A=bumpZ
uniform float uTime;
uniform vec3 uEye;
uniform float uFlash;
out vec4 fragColor;

const vec3 SUN_DIR = vec3(0.49099, 0.75880, 0.37494);
const vec3 SUN_HORIZ = vec3(0.79458, 0.0, 0.60716);

vec3 sampleSkyReflection(vec3 dir) {
  float y = clamp(dir.y, 0.0, 1.0);
  vec3 horizAqua = vec3(0.58, 0.88, 0.96);
  vec3 midAzure = vec3(0.24, 0.66, 0.94);
  vec3 zenithBlue = vec3(0.10, 0.44, 0.86);
  vec3 col = mix(horizAqua, midAzure, smoothstep(0.0, 0.42, y));
  col = mix(col, zenithBlue, smoothstep(0.38, 0.95, y));

  float sunDot = max(dot(dir, SUN_DIR), 1e-4);
  float sd2 = sunDot * sunDot;
  float sd5 = sd2 * sd2 * sunDot;
  col += vec3(1.00, 0.89, 0.60) * sd5 * 0.34;
  col += vec3(1.00, 0.97, 0.85) * pow(sunDot, 48.0) * 0.62;
  return col;
}

void main() {
  vec2 xz = vWorld.xz;
  float t = uTime;
  vec3 toEye = uEye - vWorld;
  float camDist = length(toEye);
  vec3 V = toEye / max(camDist, 1e-4);
  float detailFade = 1.0 - smoothstep(55.0, 185.0, camDist);

  // 1 single surface texture tap gives BOTH 5-tap smoothed depth AND cliff slope! (was 9 height taps!)
  vec2 g = xz * (1.0 / ${WORLD_SCALE.toFixed(2)}) + 32.0;
  float edgeDist = min(min(g.x, 64.0 - g.x), min(g.y, 64.0 - g.y));
  float islandMask = smoothstep(-0.5, 3.2, edgeDist);
  float depth = 0.24;
  float cliffFactor = 0.0;
  if (islandMask > 0.001) {
    vec4 surf = texture(uSurfaceTex, clamp(g, vec2(0.5), vec2(63.5)) * (1.0 / 64.0));
    float hSmooth = mix(0.04, surf.a, islandMask);
    depth = max(0.0, 0.28 - hSmooth);
    vec2 nXZ = surf.rg * 2.0 - 1.0;
    cliffFactor = smoothstep(0.18, 0.56, length(nXZ));
  }

  vec3 mintShallow  = vec3(0.20, 0.88, 0.81);
  vec3 turquoise    = vec3(0.08, 0.70, 0.79);
  vec3 midCerulean  = vec3(0.06, 0.49, 0.74);
  vec3 deepCerulean = vec3(0.04, 0.30, 0.56);

  vec3 waterCol = mix(mintShallow, turquoise, smoothstep(0.0, 0.035, depth));
  waterCol = mix(waterCol, midCerulean, smoothstep(0.032, 0.105, depth));
  waterCol = mix(waterCol, deepCerulean, smoothstep(0.095, 0.22, depth));

  vec2 warp = vec2(
    sin(xz.y * 0.12 + t * 0.55),
    cos(xz.x * 0.11 - t * 0.48)
  ) * 1.4;
  vec2 wp = xz + warp;

  float openWater = smoothstep(0.025, 0.11, depth);
  vec4 nW1 = texture(uNoiseTex, wp * 0.015 + vec2(t * 0.011, -t * 0.007));
  vec4 nW2 = texture(uNoiseTex, xz * 0.045 + vec2(-t * 0.024, t * 0.028));

  // Break up axis-aligned tiling with 3 non-orthogonal rotated wave directions warped by nW1.rg
  vec2 wpW = wp + (nW1.rg - 0.5) * 4.6;
  const vec2 d1 = vec2(0.9205, 0.3907);  //  23 deg
  const vec2 d2 = vec2(0.1564, 0.9877);  //  81 deg
  const vec2 d3 = vec2(0.7986, -0.6018); // -37 deg
  float pW1 = dot(wpW, d1) * 0.27 - t * 1.05;
  float pW2 = dot(wpW, d2) * 0.33 + t * 0.86;
  float pW3 = dot(wpW, d3) * 0.41 - t * 1.28;
  float band1 = sin(pW1) * 0.5 + 0.5;
  float band2 = sin(pW2 + 1.1) * 0.5 + 0.5;
  float band3 = sin(pW3 + 2.4) * 0.5 + 0.5;
  float swellWave = band1 * 0.46 + band2 * 0.34 + band3 * 0.20;

  float celBand = smoothstep(0.56, 0.76, swellWave);
  waterCol = mix(waterCol, waterCol + vec3(0.05, 0.14, 0.18), celBand * 0.62);
  waterCol -= vec3(0.02, 0.05, 0.07) * smoothstep(0.40, 0.12, swellWave);

  if (detailFade > 0.02) {
    float crestRibbon = smoothstep(0.68, 0.86, swellWave * 0.62 + nW1.g * 0.45) * detailFade;
    vec3 crestColor = mix(vec3(0.22, 0.72, 0.90), vec3(0.76, 0.94, 0.99), smoothstep(0.65, 0.92, swellWave));
    waterCol = mix(waterCol, crestColor, crestRibbon * (0.12 + 0.14 * openWater));

    // Sunlit shallow-water caustics via interference of 2 noise bands (replaces 18-iter Voronoi!)
    float shallowMask = smoothstep(0.002, 0.022, depth) * smoothstep(0.095, 0.024, depth);
    if (shallowMask > 0.01) {
      float cA = abs(nW2.r - 0.5);
      float cB = abs(texture(uNoiseTex, xz * 0.062 - vec2(t * 0.018, t * 0.021)).g - 0.5);
      float caustic = (1.0 - smoothstep(0.02, 0.14, cA)) * 0.55 + (1.0 - smoothstep(0.02, 0.13, cB)) * 0.55;
      waterCol += vec3(0.24, 0.52, 0.46) * caustic * shallowMask * 0.42 * detailFade;
    }
  }

  float dw1 = cos(pW1) * 0.17;
  float dw2 = cos(pW2 + 1.1) * 0.13;
  float dw3 = cos(pW3 + 2.4) * 0.08;
  float nx = (
    dw1 * d1.x + dw2 * d2.x + dw3 * d3.x +
    (nW2.b - 0.5) * 0.14
  ) * (0.35 + 0.65 * detailFade);
  float nz = (
    dw1 * d1.y + dw2 * d2.y + dw3 * d3.y +
    (nW2.a - 0.5) * 0.14
  ) * (0.35 + 0.65 * detailFade);
  vec3 N = normalize(vec3(-nx, 1.0, -nz));

  vec3 R = reflect(-V, N);
  vec3 reflCol = sampleSkyReflection(R);
  float ndotv = max(dot(N, V), 0.0);
  float fresnel = 0.08 + 0.68 * pow(max(1.0 - ndotv, 1e-4), 3.6);
  waterCol = mix(waterCol, reflCol, fresnel * (0.42 + 0.28 * openWater));

  vec3 H = normalize(SUN_DIR + V);
  float ndoth = max(dot(N, H), 1e-4);
  float broadSpec = pow(ndoth, 28.0) * 0.28;
  float crispSpec = pow(ndoth, 180.0) * 0.85;
  float sparkle = 0.0;
  if (detailFade > 0.05 && ndoth > 0.72) {
    float g1 = texture(uNoiseTex, xz * 0.11 + vec2(t * 0.08, -t * 0.06)).g;
    float g2 = texture(uNoiseTex, xz * 0.15 + vec2(-t * 0.065, t * 0.085)).b;
    sparkle = smoothstep(0.36, 0.64, g1 * g2) * pow(ndoth, 22.0) * 0.95 * detailFade;
  }

  waterCol += vec3(1.00, 0.91, 0.66) * broadSpec;
  waterCol += vec3(1.00, 0.98, 0.88) * (crispSpec + sparkle);
  waterCol += vec3(0.10, 0.34, 0.34) * smoothstep(0.02, 0.12, vSwell) * max(dot(V, -SUN_DIR), 0.0) * 0.5;

  // Multi-ring animated white surf foam hugging beaches & cliffs
  float totalFoam = 0.0;
  if (islandMask > 0.01 && depth < 0.085) {
    float nFoamA = nW2.r;
    float nFoamB = nW2.g;
    float foamJitter = (nFoamA * 0.65 + nFoamB * 0.35 - 0.5) * 0.012;
    float d = max(0.0, depth + foamJitter * (0.65 + 0.55 * cliffFactor));

    float contact = 1.0 - smoothstep(0.004, 0.016 + cliffFactor * 0.010, d);
    float ringFreq = mix(52.0, 74.0, cliffFactor);
    float ringSpan = mix(0.072, 0.056, cliffFactor);
    float phase = d * ringFreq + t * 0.62 - nFoamA * 0.45;
    float p1 = fract(phase);
    float p2 = fract(phase + 0.5);

    float bandA = smoothstep(0.60, 0.72, p1) * (1.0 - smoothstep(0.84, 0.95, p1));
    float bandB = smoothstep(0.66, 0.77, p2) * (1.0 - smoothstep(0.86, 0.96, p2));
    float ringFalloff = smoothstep(ringSpan, 0.004, d);
    float ringBreakup = smoothstep(0.24, 0.74, nFoamA + 0.22 * cliffFactor);
    float multiRings = max(bandA, bandB * 0.78) * ringFalloff * (0.55 + 0.45 * ringBreakup);

    float innerWash = smoothstep(0.032 + cliffFactor * 0.016, 0.003, d) *
                      (0.32 + 0.28 * sin(t * 2.4 + nFoamA * 6.0));
    float cliffSpray = cliffFactor * smoothstep(0.044, 0.0, d) *
                       smoothstep(0.30, 0.68, nFoamB + 0.25 * sin(t * 3.8 + xz.x * 0.9 + xz.y * 0.7));

    totalFoam = clamp(max(max(contact, multiRings * 0.94), max(innerWash * 0.65, cliffSpray * 0.95)), 0.0, 1.0);
    vec3 foamCol = mix(vec3(0.82, 0.96, 0.99), vec3(0.99, 1.00, 1.00), smoothstep(0.25, 0.75, totalFoam));
    waterCol = mix(waterCol, foamCol, totalFoam * 0.96);
  }

  float flash = clamp(uFlash, 0.0, 1.5);
  if (flash > 0.001) {
    waterCol = mix(waterCol, vec3(0.88, 0.95, 1.00), clamp(flash * 0.52, 0.0, 0.78));
  }

  vec3 horizonDir = normalize(vec3(vWorld.x - uEye.x, 0.0, vWorld.z - uEye.z) + vec3(1e-5, 0.0, 0.0));
  float sd = max(dot(horizonDir, SUN_HORIZ), 1e-4);
  float sunHorizGlow = sd * sd * sd;
  vec3 fogCol = mix(vec3(0.42, 0.78, 0.91), vec3(0.86, 0.93, 0.87), sunHorizGlow * 0.42);
  fogCol = mix(fogCol, vec3(0.88, 0.94, 1.00), clamp(flash * 0.75, 0.0, 0.92));

  float fogFactor = smoothstep(120.0, 320.0, camDist);
  waterCol = mix(waterCol, fogCol, fogFactor * 0.96);

  float baseAlpha = mix(0.70, 0.95, smoothstep(0.0, 0.032, depth));
  baseAlpha = mix(baseAlpha, 0.99, smoothstep(0.06, 0.18, depth));
  float alpha = clamp(max(baseAlpha, max(totalFoam * 0.98, fogFactor)), 0.0, 1.0);

  fragColor = vec4(clamp(waterCol, 0.0, 1.0), alpha);
}
`;

function compileShader(gl, type, src, label) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error(`Failed to create ${label} shader`);
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(`[water-sky-3d] ${label} compile failed:\n${log}`);
  }
  return shader;
}

function createProgram(gl, vertSrc, fragSrc, label) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc, `${label}:vert`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc, `${label}:frag`);
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error(`[water-sky-3d] Failed to create ${label} program`);
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'Unknown link error';
    gl.deleteProgram(prog);
    throw new Error(`[water-sky-3d] ${label} link failed:\n${log}`);
  }
  return prog;
}

function buildOceanPlane(subdiv, halfExtent) {
  const side = subdiv + 1;
  const verts = new Float32Array(side * side * 2);
  const indices = new Uint16Array(subdiv * subdiv * 6);

  const warpAxis = (u) => {
    const s = u < 0 ? -1 : 1;
    const a = Math.abs(u);
    return s * (0.36 * a + 0.64 * Math.pow(a, 2.35)) * halfExtent;
  };

  let vo = 0;
  for (let iz = 0; iz <= subdiv; iz++) {
    const vz = warpAxis((iz / subdiv) * 2 - 1);
    for (let ix = 0; ix <= subdiv; ix++) {
      verts[vo++] = warpAxis((ix / subdiv) * 2 - 1);
      verts[vo++] = vz;
    }
  }

  let io = 0;
  for (let iz = 0; iz < subdiv; iz++) {
    for (let ix = 0; ix < subdiv; ix++) {
      const i00 = iz * side + ix;
      const i10 = i00 + 1;
      const i01 = i00 + side;
      const i11 = i01 + 1;
      indices[io++] = i00;
      indices[io++] = i01;
      indices[io++] = i11;
      indices[io++] = i00;
      indices[io++] = i11;
      indices[io++] = i10;
    }
  }

  return { verts, indices, indexCount: indices.length };
}

function createFallbackHeightTex(gl) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 255, 10]));
  return tex;
}

export function createWaterSky3D(gl, sharedNoiseTex = null) {
  if (!gl) {
    throw new Error('[water-sky-3d] Valid WebGL2RenderingContext is required.');
  }

  const noiseTex = sharedNoiseTex || createSharedNoiseTexture(gl);
  const skyProg = createProgram(gl, SKY_VERT_SRC, SKY_FRAG_SRC, 'sky');
  const waterProg = createProgram(gl, WATER_VERT_SRC, WATER_FRAG_SRC, 'water');

  const skyVao = gl.createVertexArray();

  const oceanMesh = buildOceanPlane(OCEAN_SUBDIV, OCEAN_HALF_EXTENT);
  const waterVao = gl.createVertexArray();
  gl.bindVertexArray(waterVao);

  const waterVbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, waterVbo);
  gl.bufferData(gl.ARRAY_BUFFER, oceanMesh.verts, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const waterIbo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, waterIbo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, oceanMesh.indices, gl.STATIC_DRAW);

  gl.bindVertexArray(null);

  const fallbackHeightTex = createFallbackHeightTex(gl);

  const uSky = {
    noiseTex: gl.getUniformLocation(skyProg, 'uNoiseTex'),
    time: gl.getUniformLocation(skyProg, 'uTime'),
    aspect: gl.getUniformLocation(skyProg, 'uAspect'),
    flash: gl.getUniformLocation(skyProg, 'uFlash'),
  };

  const uWater = {
    vp: gl.getUniformLocation(waterProg, 'uVP'),
    heightTex: gl.getUniformLocation(waterProg, 'uHeightTex'),
    surfaceTex: gl.getUniformLocation(waterProg, 'uSurfaceTex'),
    noiseTex: gl.getUniformLocation(waterProg, 'uNoiseTex'),
    seaY: gl.getUniformLocation(waterProg, 'uSeaY'),
    time: gl.getUniformLocation(waterProg, 'uTime'),
    eye: gl.getUniformLocation(waterProg, 'uEye'),
    flash: gl.getUniformLocation(waterProg, 'uFlash'),
  };

  // Bind static sampler slots once
  gl.useProgram(skyProg);
  gl.uniform1i(uSky.noiseTex, 3);

  gl.useProgram(waterProg);
  gl.uniform1i(uWater.heightTex, 0);
  gl.uniform1i(uWater.surfaceTex, 1);
  gl.uniform1i(uWater.noiseTex, 3);
  gl.uniform1f(uWater.seaY, SEA_Y);

  let lastFlash = 0.0;

  return {
    renderSky(timeSec = 0, lightningFlash = 0) {
      const t = Number.isFinite(timeSec) ? timeSec : 0;
      const flash = Number.isFinite(lightningFlash) ? Math.max(0, Math.min(1.5, lightningFlash)) : 0;
      lastFlash = flash;

      const cw = gl.drawingBufferWidth || gl.canvas?.width || 1;
      const ch = gl.drawingBufferHeight || gl.canvas?.height || 1;
      const aspect = Math.max(0.35, cw / Math.max(1, ch));

      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);

      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, noiseTex);

      gl.useProgram(skyProg);
      gl.uniform1f(uSky.time, t);
      gl.uniform1f(uSky.aspect, aspect);
      gl.uniform1f(uSky.flash, flash);

      gl.bindVertexArray(skyVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);

      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
    },

    renderWater(vp, eye, heightTex, surfaceTex, timeSec = 0) {
      if (!vp || vp.length < 16 || !eye || eye.length < 3) return;
      const t = Number.isFinite(timeSec) ? timeSec : 0;
      const ex = Number.isFinite(eye[0]) ? eye[0] : 0;
      const ey = Number.isFinite(eye[1]) ? eye[1] : 25;
      const ez = Number.isFinite(eye[2]) ? eye[2] : 40;

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, heightTex || fallbackHeightTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, surfaceTex || fallbackHeightTex);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, noiseTex);

      gl.useProgram(waterProg);
      gl.uniformMatrix4fv(uWater.vp, false, vp);
      gl.uniform1f(uWater.time, t);
      gl.uniform3f(uWater.eye, ex, ey, ez);
      gl.uniform1f(uWater.flash, lastFlash);

      gl.bindVertexArray(waterVao);
      gl.drawElements(gl.TRIANGLES, oceanMesh.indexCount, gl.UNSIGNED_SHORT, 0);
      gl.bindVertexArray(null);

      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
    },
  };
}

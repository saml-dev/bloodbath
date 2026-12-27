/**
 * POLIS 3D — Swirling Tornado Funnel VFX (WebGL2, Zero Dependencies)
 *
 * Exports `createVortexVfx(gl)` returning:
 *   `{ render(vp, camRight, camUp, wx, wy, wz, activeRatio, timeSec), dispose() }`
 *
 * Layers rendered together along a shared helical S-curve centerline:
 *   1. Volumetric inner storm-core funnel (opaque-feeling slate/indigo-violet depth)
 *   2. Translucent outer wind-sheath funnel (height ~16, base r=0.9 -> top r=5.2)
 *      with helical twist ripples and scrolling silver / cyan-violet wind-streak bands
 *   3. Swirling ground suction dust skirt & roaring top mesocyclone cloud collar
 *   4. 35 orbiting 3D swirling elements spiraling rapidly UP the funnel:
 *      - 12 tapered curved 3D helical wind ribbons
 *      - 15 tumbling low-poly faceted debris chunks (wood, stone, turf)
 *      -  8 camera-facing soft swirling dust/mist billows
 */

const TAU = Math.PI * 2;
const FUNNEL_HEIGHT = 16.0;
const RIBBON_COUNT = 12;
const DEBRIS_COUNT = 15;
const DUST_COUNT = 8; // 12 + 15 + 8 = 35 orbiting elements

// Shared deterministic PRNG (Mulberry32) so geometry & orbits look handcrafted.
function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function writeVec3(target, src, fx, fy, fz) {
  if (src && Number.isFinite(src[0]) && Number.isFinite(src[1]) && Number.isFinite(src[2])) {
    const len = Math.hypot(src[0], src[1], src[2]);
    if (len > 1e-6) {
      target[0] = src[0] / len;
      target[1] = src[1] / len;
      target[2] = src[2] / len;
      return target;
    }
  }
  target[0] = fx;
  target[1] = fy;
  target[2] = fz;
  return target;
}

function compileShader(gl, type, source, label) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'unknown error';
    console.error(`[vortex-vfx] Shader compile failed (${label}):`, log);
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl, vsSrc, fsSrc, label) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc, `${label}:vs`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc, `${label}:fs`);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'unknown error';
    console.error(`[vortex-vfx] Program link failed (${label}):`, log);
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

// ── Shared GLSL Math (Single Source of Truth for Funnel & Orbiters) ─────────
const FUNNEL_COMMON_GLSL = /* glsl */ `
const float TAU = 6.28318530718;
const float FUNNEL_HEIGHT = 16.0;
const vec3 SUN_DIR = vec3(0.4910, 0.7589, 0.3750); // normalize(vec3(0.55, 0.85, 0.42))

float funnelRadius(float t) {
  float tc = clamp(t, 0.0, 1.05);
  float base = 0.90;
  float top = 5.20;
  float flare = pow(max(clamp(tc, 0.0, 1.0), 1e-4), 1.85);
  float r = mix(base, top, flare);
  // Subtle muscular waist above the narrow touchpoint while keeping t=0 at 0.90 and t=1 at 5.20
  float waistMask = smoothstep(0.0, 0.08, tc) * (1.0 - smoothstep(0.75, 1.0, tc));
  r += 0.22 * exp(-pow(abs((tc - 0.16) / 0.14), 2.0)) * waistMask;
  if (tc > 1.0) {
    r += (tc - 1.0) * 18.0;
  }
  return r;
}

vec2 funnelCenterOffset(float t, float timeSec, float actRatio) {
  float tc = clamp(t, 0.0, 1.15);
  // Firmly anchored at base (t=0), expressive whipping S-curve aloft
  float env = smoothstep(0.0, 0.26, tc) * (0.38 + 0.62 * sin(clamp(tc, 0.0, 1.0) * 2.55));
  float phase1 = timeSec * 2.05 - tc * 4.75;
  float phase2 = timeSec * 1.12 - tc * 2.35 + 1.45;
  float swayAmp = 0.72 + 0.28 * actRatio;
  return vec2(
    sin(phase1) * 1.02 + cos(phase2) * 0.48,
    cos(phase1 * 0.91) * 0.88 + sin(phase2 * 1.09) * 0.42
  ) * env * swayAmp;
}

float funnelHeightScale(float actRatio) {
  float inv = 1.0 - clamp(actRatio, 0.0, 1.0);
  return max(0.05, 1.0 - inv * inv * inv);
}

float funnelRadiusScale(float actRatio) {
  float s = smoothstep(0.0, 0.30, actRatio);
  return mix(0.28, 1.0, s) * (0.86 + 0.14 * actRatio);
}

float vortexFade(float actRatio) {
  return smoothstep(0.0, 0.22, actRatio);
}
`;

// ── Shaders: 1) Funnel Body / Core / Collar / Ground Skirt ──────────────────
const FUNNEL_VS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec2 aParam; // (theta, t)
layout(location = 5) in vec4 aInstPosAct; // (wx, wy, wz, active)
layout(location = 6) in vec2 aInstTimeElem; // (time, elem)

uniform mat4 uVP;
uniform int uMode; // 0 = outer sheath, 1 = inner core, 2 = ground dust skirt, 3 = top cloud collar

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vParam;
out float vRipple;
flat out float vTime;
flat out float vActive;
flat out int vElem;

${FUNNEL_COMMON_GLSL}

vec3 evalSurface(float theta, float t, vec3 center, float uTime, float uActive, int uElem, out float rippleOut) {
  float hScale = funnelHeightScale(uActive);
  float rScale = funnelRadiusScale(uActive);
  float yLocal = 0.0;
  float r = 0.0;
  float rip = 0.0;

  // Element-specific geometry distortion so each tornado has a unique 3D silhouette & animation!
  float elemRadial = 0.0;
  float elemVert = 0.0;
  if (uElem == 1) {
    // Roaring upward-licking flame tongues & turbulent billowing fire wall!
    float lickA = sin(theta * 6.0 + t * 14.0 - uTime * 16.0);
    float lickB = sin(theta * 11.0 - t * 9.0 - uTime * 22.0);
    float flare = pow(max(0.5 + 0.5 * lickA, 0.0), 2.0);
    elemRadial = (flare * 0.65 + lickB * 0.24) * (0.35 + 0.95 * t);
    elemVert = flare * 0.85 * t;
  } else if (uElem == 2) {
    // High-voltage jagged zig-zag electric kinks pulsing up the storm funnel!
    float snapT = floor(uTime * 18.0);
    float jag = fract(sin(floor(t * 14.0) * 91.7 + floor(theta * 3.0) * 37.3 + snapT * 13.1) * 43758.5453) - 0.5;
    float boltRib = sin(theta * 8.0 + t * 24.0 - uTime * 26.0);
    elemRadial = (jag * 0.72 + boltRib * 0.28) * (0.25 + 0.85 * t);
  } else if (uElem == 3) {
    // Crisp faceted angular crystalline icicle flutes!
    float facet = abs(sin(theta * 7.0 + t * 9.0 - uTime * 6.5)) * 2.0 - 1.0;
    elemRadial = facet * 0.34 * (0.3 + 0.75 * t);
  }

  if (uMode == 0) {
    // Outer translucent swirling sheath
    float speedMul = (uElem == 1) ? 1.55 : ((uElem == 2) ? 1.85 : 1.0);
    float swirl = theta + t * 7.2 - uTime * 4.4 * speedMul;
    float fluteA = sin(swirl * 3.0 + t * 4.0);
    float fluteB = sin((theta - t * 3.4 - uTime * 6.3 * speedMul) * 5.0);
    float pulse = sin(t * 16.0 - uTime * 9.5 * speedMul);
    rip = fluteA * 0.55 + fluteB * 0.30 + pulse * 0.15;
    float edgeMask = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.92, 1.0, t));
    r = funnelRadius(t) * rScale + (rip * (0.09 + 0.24 * t) + elemRadial) * edgeMask * rScale;
    yLocal = (t * FUNNEL_HEIGHT + elemVert) * hScale;
  } else if (uMode == 1) {
    // Volumetric inner storm core
    float swirl = theta + t * 8.6 - uTime * 5.6;
    rip = sin(swirl * 2.0 + t * 6.0) * 0.65 + cos(swirl * 4.0 - uTime * 3.1) * 0.35;
    float coreRatio = mix(0.60, 0.72, smoothstep(0.0, 0.85, t));
    r = (funnelRadius(t) * coreRatio + rip * (0.06 + 0.18 * t) + elemRadial * 0.45) * rScale;
    yLocal = t * FUNNEL_HEIGHT * 0.99 * hScale;
  } else if (uMode == 2) {
    // Wide flared swirling ground suction dust skirt (t in 0..1 mapped to low ground flare)
    float u = t;
    float lowT = u * 0.20;
    float swirl = theta + u * 5.5 - uTime * 5.4;
    rip = sin(swirl * 4.0 + uTime * 2.2) * 0.6 + cos(theta * 7.0 - uTime * 7.1) * 0.4;
    float skirtBoost = (uElem == 1) ? 1.24 : ((uElem == 3) ? 1.18 : 1.0);
    float outerSkirt = mix(4.15 * skirtBoost, funnelRadius(lowT) * 1.18, pow(max(u, 1e-4), 0.68));
    r = (outerSkirt + rip * 0.35 * (1.0 - u * 0.5)) * rScale;
    yLocal = (0.04 + pow(max(u, 1e-4), 1.25) * ((uElem == 1) ? 3.8 : 2.75)) * hScale;
  } else {
    // Billowing mesocyclone anvil cloud collar crowning the funnel top
    float u = t;
    float arch = max(sin(u * 3.14159265), 1e-4);
    float swirl = theta + u * 2.4 - uTime * 1.6;
    rip = sin(swirl * 5.0) * 0.55 + cos(theta * 8.0 - uTime * 2.8) * 0.45;
    float collarBase = mix(funnelRadius(0.78) * 0.96, 4.85, pow(arch, 0.62));
    if (u > 0.65) {
      collarBase = mix(collarBase, (uElem == 1) ? 3.35 : 2.6, smoothstep(0.65, 1.0, u));
    }
    r = (collarBase + rip * (0.28 + 0.34 * arch)) * rScale;
    float yNorm = mix(0.80, 1.04, u) + rip * 0.012 * arch;
    yLocal = yNorm * FUNNEL_HEIGHT * hScale;
  }

  float tForSway = (uMode == 2) ? (t * 0.17) : (uMode == 3 ? mix(0.82, 1.02, t) : t);
  vec2 sway = funnelCenterOffset(tForSway, uTime, uActive) * hScale;
  rippleOut = rip;
  return center + vec3(sway.x + r * cos(theta), yLocal, sway.y + r * sin(theta));
}

void main() {
  float theta = aParam.x;
  float t = aParam.y;
  vec3 center = aInstPosAct.xyz;
  float uActive = aInstPosAct.w;
  float uTime = aInstTimeElem.x;
  int uElem = int(aInstTimeElem.y + 0.5);
  float rip = 0.0;
  vec3 pos = evalSurface(theta, t, center, uTime, uActive, uElem, rip);

  // Fast analytic conical normal (eliminates 2 redundant evalSurface() calls per vertex!)
  float slopeY = (uMode == 2) ? 0.55 : ((uMode == 3) ? mix(-0.45, 0.72, t) : -0.24 * t);
  vNormal = normalize(vec3(cos(theta), slopeY + rip * 0.14, sin(theta)));

  vWorldPos = pos;
  vParam = aParam;
  vRipple = rip;
  vTime = uTime;
  vActive = uActive;
  vElem = uElem;
  gl_Position = uVP * vec4(pos, 1.0);
}
`;

const FUNNEL_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vParam;
in float vRipple;
flat in float vTime;
flat in float vActive;
flat in int vElem;

uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform int uMode;

out vec4 fragColor;

${FUNNEL_COMMON_GLSL}

float bandWave(float theta, float t, float freq, float twist, float speed, float offset) {
  float ang = theta * freq + t * twist - vTime * speed + offset;
  return 0.5 + 0.5 * sin(ang);
}

void main() {
  float uTime = vTime;
  float uActive = vActive;
  int uElem = vElem;
  float theta = vParam.x;
  float t = vParam.y;
  float fade = vortexFade(uActive);
  if (fade <= 0.002) discard;

  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cross(uCamRight, uCamUp));

  float ndl = dot(N, SUN_DIR);
  float lit = clamp(ndl * 0.55 + 0.52, 0.0, 1.0);
  float fres = pow(max(1.0 - abs(dot(N, V)), 1e-4), 2.15);

  // Elemental palette: 0=Wind, 1=Firenado, 2=Stormnado (Lightning), 3=Blizzardnado (Ice)
  vec3 colSlate  = vec3(0.20, 0.24, 0.36);
  vec3 colSilver = vec3(0.80, 0.86, 0.94);
  vec3 colCyan   = vec3(0.28, 0.86, 1.00);
  vec3 colViolet = vec3(0.60, 0.42, 0.98);
  vec3 colDust   = vec3(0.56, 0.54, 0.52);
  float elemBoost = 0.0;

  if (uElem == 1) {
    // Roaring Firenado!
    colSlate  = vec3(0.36, 0.06, 0.02);
    colSilver = vec3(1.00, 0.94, 0.46);
    colCyan   = vec3(1.00, 0.46, 0.05);
    colViolet = vec3(0.92, 0.14, 0.03);
    colDust   = vec3(0.76, 0.24, 0.05);
    elemBoost = 0.42;
  } else if (uElem == 2) {
    // Electric Thunder Tornado!
    float zapFlicker = 0.5 + 0.5 * sin(uTime * 28.0 + t * 18.0);
    colSlate  = vec3(0.11, 0.15, 0.32);
    colSilver = vec3(1.00, 0.98, 0.76);
    colCyan   = vec3(0.20, 0.94, 1.00);
    colViolet = vec3(1.00, 0.84, 0.20);
    colDust   = vec3(0.34, 0.56, 0.78);
    elemBoost = 0.25 + 0.35 * zapFlicker;
  } else if (uElem == 3) {
    // Glacial Blizzardnado!
    colSlate  = vec3(0.18, 0.44, 0.70);
    colSilver = vec3(0.96, 0.99, 1.00);
    colCyan   = vec3(0.40, 0.92, 1.00);
    colViolet = vec3(0.76, 0.95, 1.00);
    colDust   = vec3(0.84, 0.95, 1.00);
    elemBoost = 0.22;
  }

  // Scrolling helical wind-streak bands (faster angular velocity near narrow bottom)
  float angBoost = mix(1.45, 0.72, clamp(t, 0.0, 1.0));
  float s1 = bandWave(theta, t, 3.0, 13.5, 9.2 * angBoost, 0.0);
  float s2 = bandWave(theta, t, 5.0, 21.0, 13.5 * angBoost, 1.7);
  float s3 = bandWave(theta, t, 2.0, -7.0, 6.2 * angBoost, 3.1);
  float riseWave = 0.5 + 0.5 * sin(t * 28.0 - uTime * 11.5 + sin(theta * 3.0) * 1.4);

  float streakBright = smoothstep(0.42, 0.94, s1 * 0.55 + s2 * 0.32 + riseWave * 0.13);
  float thinStreak = pow(max(smoothstep(0.58, 0.99, s2 * 0.62 + s3 * 0.38), 1e-4), 1.6);
  float colorMix = 0.5 + 0.5 * sin(theta * 2.0 + t * 5.2 - uTime * 2.4);

  vec3 accent = mix(colCyan, colViolet, colorMix);

  vec3 color = colSlate;
  float alpha = 0.0;

  if (uMode == 0) {
    // Translucent outer swirling wind/fire/storm/ice sheath
    if (uElem == 1) {
      // Blazing Firenado: white-hot core -> vivid orange-gold roaring flame tongues -> smoky ember tips!
      float fA = bandWave(theta, t, 5.0, 14.0, 15.0, 0.2);
      float fB = bandWave(theta, t, 8.0, 22.0, 21.0, 2.1);
      float flameMask = smoothstep(0.22, 0.88, fA * 0.58 + fB * 0.42 + (1.0 - t) * 0.32);
      vec3 hotWhite = vec3(1.00, 0.98, 0.68);
      vec3 hotOrange = vec3(1.00, 0.46, 0.04);
      vec3 deepRed = vec3(0.82, 0.10, 0.02);
      vec3 sootSmoke = vec3(0.16, 0.11, 0.10);
      vec3 fireCol = mix(deepRed, hotOrange, smoothstep(0.15, 0.72, flameMask));
      fireCol = mix(fireCol, hotWhite, smoothstep(0.70, 0.98, flameMask) * (1.0 - t * 0.45));
      fireCol = mix(fireCol, sootSmoke, smoothstep(0.78, 1.0, t) * (1.0 - flameMask * 0.82));
      fireCol += hotWhite * fres * (0.45 + 0.45 * flameMask);
      color = fireCol;
      float endFade = smoothstep(0.0, 0.04, t) * (1.0 - smoothstep(0.90, 1.0, t));
      alpha = clamp((0.36 + 0.58 * flameMask + 0.20 * fres) * endFade * (gl_FrontFacing ? 1.0 : 0.62) * fade, 0.0, 0.94);
    } else if (uElem == 2) {
      // Electric Thunder Tornado: dark bruised storm funnel ripped with blinding plasma arcs!
      float boltA = pow(max(bandWave(theta, t, 6.0, 26.0, 22.0, 0.4), 1e-4), 5.0);
      float boltB = pow(max(bandWave(theta, t, 9.0, -18.0, 29.0, 2.5), 1e-4), 6.0);
      float strobe = step(0.78, fract(sin(floor(uTime * 16.0) * 78.233 + floor(t * 6.0) * 19.1) * 43758.5453));
      float arc = clamp(boltA * 1.4 + boltB * 1.2 + strobe * 0.55 * streakBright, 0.0, 1.0);
      vec3 stormBody = mix(vec3(0.09, 0.13, 0.28), vec3(0.24, 0.36, 0.58), lit * 0.65);
      stormBody = mix(stormBody, vec3(0.16, 0.92, 1.00), arc * 0.72 + fres * 0.48);
      stormBody += vec3(1.00, 0.98, 0.78) * pow(max(arc, 1e-4), 1.8) * 1.25;
      color = stormBody;
      float endFade = smoothstep(0.0, 0.05, t) * (1.0 - smoothstep(0.88, 1.0, t));
      alpha = clamp((0.34 + 0.55 * arc + 0.26 * fres) * endFade * (gl_FrontFacing ? 1.0 : 0.58) * fade, 0.0, 0.94);
    } else if (uElem == 3) {
      // Blizzardnado: crystalline glacial ice sheath with twinkling diamond-dust sparkles!
      float glint = pow(max(sin(theta * 19.0 + t * 44.0 - uTime * 13.0) * sin(theta * 13.0 - t * 31.0 + uTime * 9.0), 0.0), 7.0);
      vec3 iceBody = mix(vec3(0.32, 0.74, 0.96), vec3(0.95, 0.99, 1.00), lit * 0.62 + 0.26 * streakBright);
      iceBody += vec3(0.75, 0.96, 1.00) * fres * 0.68;
      iceBody += vec3(1.00, 1.00, 1.00) * glint * 1.65;
      color = iceBody;
      float endFade = smoothstep(0.0, 0.05, t) * (1.0 - smoothstep(0.88, 1.0, t));
      alpha = clamp((0.34 + 0.44 * streakBright + 0.30 * fres + 0.45 * glint) * endFade * (gl_FrontFacing ? 1.0 : 0.58) * fade, 0.0, 0.92);
    } else {
      vec3 bodyCol = mix(colSlate * 1.25, colSilver, lit * 0.62 + 0.16);
      bodyCol = mix(bodyCol, accent, 0.34 + 0.30 * streakBright);
      bodyCol += mix(colSilver, colCyan, 0.55) * thinStreak * 0.62;
      bodyCol += mix(colCyan, colViolet, 0.45) * fres * 0.72;
      bodyCol = mix(bodyCol, mix(colDust, colSilver, 0.45), (1.0 - smoothstep(0.0, 0.22, t)) * 0.45);
      color = bodyCol;

      float endFade = smoothstep(0.0, 0.05, t) * (1.0 - smoothstep(0.88, 1.0, t));
      float baseAlpha = 0.28 + 0.44 * streakBright + 0.26 * fres;
      float sideBoost = gl_FrontFacing ? 1.0 : 0.52;
      alpha = clamp(baseAlpha * endFade * sideBoost * fade, 0.0, 0.88);
    }
  } else if (uMode == 1) {
    // Dense volumetric inner core
    vec3 coreLit = mix(colSlate * 0.78, vec3(0.42, 0.49, 0.64), lit * 0.72);
    float innerVein = pow(max(smoothstep(0.48, 0.96, s1 * 0.65 + s3 * 0.35), 1e-4), 1.45);
    if (uElem == 1) {
      // Incandescent molten-yellow core inside the Firenado!
      coreLit = mix(vec3(0.96, 0.28, 0.03), vec3(1.00, 0.96, 0.55), clamp(innerVein * 0.75 + (1.0 - t) * 0.55, 0.0, 1.0));
      coreLit = mix(coreLit, vec3(0.18, 0.10, 0.08), smoothstep(0.76, 1.0, t));
    } else if (uElem == 2) {
      float flash = step(0.82, fract(sin(floor(uTime * 14.0) * 51.7) * 43758.5453));
      coreLit = mix(vec3(0.08, 0.12, 0.28), vec3(0.32, 0.95, 1.00), innerVein * 0.68 + flash * 0.45);
      coreLit += vec3(1.0, 0.96, 0.65) * flash * 0.45;
    } else if (uElem == 3) {
      coreLit = mix(vec3(0.28, 0.68, 0.94), vec3(0.92, 0.98, 1.00), lit * 0.55 + innerVein * 0.45);
    } else {
      coreLit = mix(coreLit, accent * 1.08, innerVein * 0.52 + fres * 0.35);
      coreLit += colCyan * pow(max(innerVein, 1e-4), 2.2) * (0.28 + 0.25 * riseWave);
    }
    color = coreLit;

    float topFade = 1.0 - smoothstep(0.90, 1.0, t);
    alpha = clamp((0.68 + 0.24 * innerVein) * topFade * fade, 0.0, 0.92);
  } else if (uMode == 2) {
    // Ground suction dust/fire/ice skirt tearing up earth around base
    float ringStreak = bandWave(theta, t, 6.0, 10.0, 11.5, 0.8);
    float puff = 0.5 + 0.5 * sin(theta * 5.0 - uTime * 8.0 + t * 9.0);
    vec3 skirtCol = mix(colDust * 0.92, colSilver, lit * 0.55 + puff * 0.28);
    if (uElem == 1) {
      skirtCol = mix(vec3(0.98, 0.36, 0.04), vec3(1.00, 0.94, 0.45), ringStreak * 0.65 + puff * 0.35);
    } else if (uElem == 2) {
      skirtCol = mix(vec3(0.14, 0.68, 0.96), vec3(1.00, 0.96, 0.68), ringStreak * 0.72);
    } else if (uElem == 3) {
      skirtCol = mix(vec3(0.72, 0.93, 1.00), vec3(1.00, 1.00, 1.00), puff * 0.6 + ringStreak * 0.4);
    } else {
      skirtCol = mix(skirtCol, mix(colCyan, colViolet, 0.5), 0.20 + 0.24 * ringStreak);
      skirtCol += colSilver * fres * 0.25;
    }
    color = skirtCol;

    float edgeFade = smoothstep(0.0, 0.14, t) * (1.0 - smoothstep(0.65, 1.0, t));
    alpha = clamp((0.32 + 0.40 * ringStreak + 0.18 * puff) * edgeFade * fade, 0.0, 0.80);
  } else {
    // Roaring mesocyclone storm-cloud collar at top
    float cloudBand = bandWave(theta, t, 4.0, 6.0, 3.2, 2.2);
    float rimLit = smoothstep(0.18, 0.78, lit + 0.22 * vRipple);
    vec3 anvilDark = (uElem == 1) ? vec3(0.18, 0.07, 0.04) : ((uElem == 2) ? vec3(0.07, 0.09, 0.20) : ((uElem == 3) ? vec3(0.45, 0.76, 0.95) : vec3(0.17, 0.20, 0.31)));
    vec3 anvilLight = (uElem == 1) ? vec3(0.68, 0.24, 0.08) : ((uElem == 2) ? vec3(0.32, 0.42, 0.64) : ((uElem == 3) ? vec3(0.96, 0.99, 1.00) : vec3(0.74, 0.79, 0.89)));
    vec3 collarCol = mix(anvilDark, anvilLight, rimLit * 0.72 + cloudBand * 0.18);
    float underGlow = clamp(-N.y * 0.65 + 0.35, 0.0, 1.0);
    if (uElem == 1) {
      // Glowing open-eye ember collar lit by the roaring fire column punching through
      float eyeGlow = smoothstep(0.44, 0.95, t);
      float flameEdge = bandWave(theta, t, 6.0, 12.0, 14.0, 0.8);
      collarCol = mix(collarCol, vec3(1.00, 0.46, 0.06), eyeGlow * 0.60 + underGlow * (0.55 + 0.35 * cloudBand));
      collarCol += vec3(1.00, 0.90, 0.40) * eyeGlow * (0.48 + 0.42 * flameEdge);
    } else if (uElem == 2) {
      float flash = step(0.80, fract(sin(floor(uTime * 15.0) * 33.7 + floor(theta * 2.0) * 11.3) * 43758.5453));
      collarCol += vec3(0.45, 0.94, 1.00) * (underGlow * 0.42 + flash * 0.85);
    } else {
      collarCol = mix(collarCol, mix(colCyan, colViolet, colorMix), underGlow * 0.36 + fres * 0.26);
    }
    color = collarCol;

    float collarFade = smoothstep(0.0, 0.22, t) * (1.0 - smoothstep(0.68, 1.0, t));
    float elemAlpha = (uElem == 1) ? 0.68 : 1.0;
    alpha = clamp((0.34 + 0.24 * cloudBand + 0.14 * fres) * collarFade * elemAlpha * fade, 0.0, 0.64);
  }

  fragColor = vec4(color, alpha);
}
`;

// ── Shaders: 2) 12 Curved Tapered 3D Helical Wind Ribbons ───────────────────
const RIBBON_VS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in float aArc;   // 0..1 along ribbon length
layout(location = 1) in float aSide;  // -1 or +1 across ribbon width
layout(location = 2) in vec4 aSeed;   // (theta0, riseSpeed, radiusMult, phase)
layout(location = 3) in vec2 aStyle;  // (arcSpanHeight, halfWidth)
layout(location = 5) in vec4 aInstPosAct;
layout(location = 6) in vec2 aInstTimeElem;

uniform mat4 uVP;

out float vArc;
out float vSide;
out float vLifeAlpha;
out float vHue;
flat out float vActive;
flat out int vElem;

${FUNNEL_COMMON_GLSL}

vec3 evalRibbonCenter(float arc, vec3 uCenter, float uTime, float uActive) {
  float hScale = funnelHeightScale(uActive);
  float rScale = funnelRadiusScale(uActive);
  float headT = fract(aSeed.w + uTime * aSeed.y);
  float t = headT - (1.0 - arc) * aStyle.x;
  float tc = clamp(t, 0.0, 1.04);

  // Conservation of angular momentum: faster spin near narrow bottom
  float spinSpeed = 5.4 + 2.8 * aSeed.y;
  float theta = aSeed.x + uTime * spinSpeed + tc * 7.8 + arc * 1.45;
  float r = (funnelRadius(tc) * aSeed.z + 0.18 * sin(tc * 12.0 + uTime * 5.0)) * rScale;
  vec2 sway = funnelCenterOffset(tc, uTime, uActive) * hScale;

  return uCenter + vec3(sway.x + r * cos(theta), tc * FUNNEL_HEIGHT * hScale, sway.y + r * sin(theta));
}

void main() {
  vec3 uCenter = aInstPosAct.xyz;
  float uActive = aInstPosAct.w;
  float uTime = aInstTimeElem.x;
  int uElem = int(aInstTimeElem.y + 0.5);
  float headT = fract(aSeed.w + uTime * aSeed.y);
  float t = headT - (1.0 - aArc) * aStyle.x;

  vec3 pos = evalRibbonCenter(aArc, uCenter, uTime, uActive);
  vec3 posNext = evalRibbonCenter(min(1.0, aArc + 0.04), uCenter, uTime, uActive);
  vec3 posPrev = evalRibbonCenter(max(0.0, aArc - 0.04), uCenter, uTime, uActive);
  vec3 tangent = normalize(posNext - posPrev + vec3(0.0001));

  // Ribbon normal faces radially outward from funnel centerline
  float hScale = funnelHeightScale(uActive);
  vec2 sway = funnelCenterOffset(clamp(t, 0.0, 1.0), uTime, uActive) * hScale;
  vec3 radial = pos - (uCenter + vec3(sway.x, pos.y - uCenter.y, sway.y));
  float radLen = length(radial);
  radial = (radLen > 1e-4) ? (radial / radLen) : vec3(1.0, 0.0, 0.0);

  vec3 widthDir = normalize(cross(tangent, radial) + vec3(0.0, 0.001, 0.0));
  float taper = sin(aArc * 3.14159265);
  float widthMul = (uElem == 1) ? 1.55 : ((uElem == 2) ? 0.78 : 1.0);
  float ribbonHalfW = aStyle.y * widthMul * taper * mix(0.55, 1.25, clamp(t, 0.0, 1.0)) * funnelRadiusScale(uActive);
  if (uElem == 2) {
    float snapT = floor(uTime * 22.0);
    float jag = fract(sin(floor(aArc * 12.0) * 73.1 + aSeed.x * 19.7 + snapT * 17.3) * 43758.5453) - 0.5;
    pos += radial * (jag * 1.15 * taper);
  } else if (uElem == 1) {
    pos += radial * (sin(aArc * 16.0 - uTime * 20.0 + aSeed.w * 6.0) * 0.42 * taper);
  }
  pos += widthDir * (aSide * ribbonHalfW);

  float vertFade = smoothstep(-0.02, 0.12, t) * (1.0 - smoothstep(0.84, 1.02, t));
  vArc = aArc;
  vSide = aSide;
  vLifeAlpha = vertFade * taper;
  vHue = fract(aSeed.x * 0.1591549 + aSeed.w);
  vActive = uActive;
  vElem = uElem;

  gl_Position = uVP * vec4(pos, 1.0);
}
`;

const RIBBON_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in float vArc;
in float vSide;
in float vLifeAlpha;
in float vHue;
flat in float vActive;
flat in int vElem;

out vec4 fragColor;

${FUNNEL_COMMON_GLSL}

void main() {
  float uActive = vActive;
  int uElem = vElem;
  float fade = vortexFade(uActive);
  float edge = 1.0 - abs(vSide);
  float coreGlow = smoothstep(0.0, 0.85, edge);
  float headBright = smoothstep(0.25, 0.96, vArc);

  vec3 colSilver = vec3(0.92, 0.96, 1.00);
  vec3 colCyan   = vec3(0.32, 0.90, 1.00);
  vec3 colViolet = vec3(0.68, 0.50, 1.00);
  if (uElem == 1) {
    colSilver = vec3(1.00, 0.96, 0.52);
    colCyan   = vec3(1.00, 0.50, 0.06);
    colViolet = vec3(0.96, 0.16, 0.04);
  } else if (uElem == 2) {
    colSilver = vec3(1.00, 0.99, 0.78);
    colCyan   = vec3(0.22, 0.94, 1.00);
    colViolet = vec3(1.00, 0.85, 0.18);
  } else if (uElem == 3) {
    colSilver = vec3(0.98, 1.00, 1.00);
    colCyan   = vec3(0.42, 0.92, 1.00);
    colViolet = vec3(0.78, 0.95, 1.00);
  }

  vec3 tint = mix(colCyan, colViolet, smoothstep(0.2, 0.8, vHue));
  vec3 col = mix(tint, colSilver, coreGlow * 0.55 + headBright * 0.30);

  float alpha = clamp(vLifeAlpha * (0.38 + 0.62 * coreGlow) * (0.50 + 0.50 * headBright) * 0.82 * fade, 0.0, 0.86);
  if (alpha <= 0.005) discard;
  fragColor = vec4(col, alpha);
}
`;

// ── Shaders: 3) 15 Tumbling Low-Poly 3D Debris Chunks ───────────────────────
const DEBRIS_VS = /* glsl */ `#version 300 es
precision highp float;

layout(location = 0) in vec3 aLocalPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aColor;
layout(location = 3) in vec4 aSeed; // (theta0, riseSpeed, radiusMult, phase)
layout(location = 4) in vec3 aSpin; // (rx, ry, rz)
layout(location = 5) in vec4 aInstPosAct;
layout(location = 6) in vec2 aInstTimeElem;

uniform mat4 uVP;

out vec3 vNormal;
out vec3 vColor;
out float vAlpha;
flat out int vElem;

${FUNNEL_COMMON_GLSL}

mat3 rotXYZ(vec3 a) {
  float cx = cos(a.x), sx = sin(a.x);
  float cy = cos(a.y), sy = sin(a.y);
  float cz = cos(a.z), sz = sin(a.z);
  mat3 rx = mat3(1.0, 0.0, 0.0,  0.0, cx, sx,  0.0, -sx, cx);
  mat3 ry = mat3(cy, 0.0, -sy,  0.0, 1.0, 0.0,  sy, 0.0, cy);
  mat3 rz = mat3(cz, sz, 0.0,  -sz, cz, 0.0,  0.0, 0.0, 1.0);
  return rz * ry * rx;
}

void main() {
  vec3 uCenter = aInstPosAct.xyz;
  float uActive = aInstPosAct.w;
  float uTime = aInstTimeElem.x;
  float hScale = funnelHeightScale(uActive);
  float rScale = funnelRadiusScale(uActive);
  float t = fract(aSeed.w + uTime * aSeed.y);

  // Spiral rapidly upward, flinging slightly outward near the storm top
  float spinRate = mix(7.6, 3.6, t) * (0.85 + 0.35 * aSeed.y);
  float theta = aSeed.x + uTime * spinRate + t * 8.2;
  float fling = 1.0 + 0.42 * smoothstep(0.62, 1.0, t);
  float r = (funnelRadius(t) * aSeed.z * fling) * rScale;
  vec2 sway = funnelCenterOffset(t, uTime, uActive) * hScale;

  float sizePop = smoothstep(0.0, 0.10, t) * (1.0 - smoothstep(0.86, 1.0, t));
  mat3 rot = rotXYZ(aSpin * uTime + aSeed.xyz * 2.0);
  vec3 worldOffset = (rot * aLocalPos) * (0.45 + 0.55 * sizePop) * rScale;
  vec3 centerPos = uCenter + vec3(sway.x + r * cos(theta), (0.25 + t * (FUNNEL_HEIGHT - 0.5)) * hScale, sway.y + r * sin(theta));

  vNormal = normalize(rot * aNormal);
  vColor = aColor;
  vAlpha = sizePop * vortexFade(uActive);
  vElem = int(aInstTimeElem.y + 0.5);
  gl_Position = uVP * vec4(centerPos + worldOffset, 1.0);
}
`;

const DEBRIS_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec3 vNormal;
in vec3 vColor;
in float vAlpha;
flat in int vElem;

out vec4 fragColor;

${FUNNEL_COMMON_GLSL}

void main() {
  int uElem = vElem;
  if (vAlpha <= 0.01) discard;
  vec3 N = normalize(vNormal);
  float ndl = max(dot(N, SUN_DIR), 0.0);
  float hemi = N.y * 0.5 + 0.5;
  vec3 ambient = mix(vec3(0.30, 0.28, 0.42), vec3(0.62, 0.72, 0.90), hemi);
  vec3 lit = vColor * (ambient * 0.65 + vec3(1.0, 0.96, 0.88) * ndl * 0.78);
  if (uElem == 1) {
    // Glowing molten magma boulders & burning embers!
    lit = mix(vec3(0.28, 0.08, 0.04), vec3(1.00, 0.55, 0.08), 0.55 + 0.45 * ndl);
    lit += vec3(1.00, 0.92, 0.35) * pow(max(1.0 - abs(N.y), 1e-4), 1.4) * 0.95;
  } else if (uElem == 2) {
    // Electrified plasma-charged debris!
    lit = mix(lit, vec3(0.35, 0.94, 1.00), 0.45);
    lit += vec3(1.00, 0.96, 0.62) * pow(max(1.0 - abs(N.y), 1e-4), 1.6) * 0.85;
  } else if (uElem == 3) {
    // Gleaming translucent glacier-cyan ice shards!
    lit = mix(vec3(0.45, 0.88, 1.00), vec3(0.98, 1.00, 1.00), 0.45 + 0.55 * ndl);
    lit += vec3(0.85, 0.98, 1.00) * pow(max(1.0 - abs(N.y), 1e-4), 1.6) * 0.65;
  } else {
    lit += vec3(0.28, 0.72, 0.96) * pow(max(1.0 - abs(N.y), 1e-4), 2.0) * 0.14;
  }
  fragColor = vec4(lit, vAlpha);
}
`;

// ── Shaders: 4) 8 Camera-Facing Soft Swirling Dust/Mist Billboards ───────────
const DUST_VS = /* glsl */ `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner; // (-1..1, -1..1)
layout(location = 1) in vec4 aSeed;   // (theta0, riseSpeed, radiusMult, phase)
layout(location = 2) in vec2 aSize;   // (baseSize, maxHeightFrac)
layout(location = 5) in vec4 aInstPosAct;
layout(location = 6) in vec2 aInstTimeElem;

uniform mat4 uVP;
uniform vec3 uCamRight;
uniform vec3 uCamUp;

out vec2 vUV;
out float vAlpha;
out float vRot;
out float vHeightFrac;
flat out float vTime;
flat out int vElem;

${FUNNEL_COMMON_GLSL}

void main() {
  vec3 uCenter = aInstPosAct.xyz;
  float uActive = aInstPosAct.w;
  float uTime = aInstTimeElem.x;
  float hScale = funnelHeightScale(uActive);
  float rScale = funnelRadiusScale(uActive);
  float rawT = fract(aSeed.w + uTime * aSeed.y);
  float t = rawT * aSize.y;

  float theta = aSeed.x + uTime * mix(5.8, 3.0, t) + t * 5.2;
  float r = funnelRadius(t) * aSeed.z * rScale;
  vec2 sway = funnelCenterOffset(t, uTime, uActive) * hScale;

  vec3 pos = uCenter + vec3(sway.x + r * cos(theta), (0.35 + t * FUNNEL_HEIGHT) * hScale, sway.y + r * sin(theta));
  float grow = mix(0.65, 1.55, rawT);
  float sz = aSize.x * grow * rScale;

  float rot = aSeed.x + uTime * (1.8 + 1.4 * aSeed.y);
  float cr = cos(rot), sr = sin(rot);
  vec2 rotated = vec2(aCorner.x * cr - aCorner.y * sr, aCorner.x * sr + aCorner.y * cr);
  pos += (uCamRight * rotated.x + uCamUp * rotated.y) * sz;

  vUV = aCorner;
  vRot = rot;
  vHeightFrac = t;
  vTime = uTime;
  vElem = int(aInstTimeElem.y + 0.5);
  vAlpha = smoothstep(0.0, 0.16, rawT) * (1.0 - smoothstep(0.62, 1.0, rawT)) * vortexFade(uActive);
  gl_Position = uVP * vec4(pos, 1.0);
}
`;

const DUST_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec2 vUV;
in float vAlpha;
in float vRot;
in float vHeightFrac;
flat in float vTime;
flat in int vElem;

out vec4 fragColor;

void main() {
  float uTime = vTime;
  int uElem = vElem;
  float d = length(vUV);
  if (d >= 1.0 || vAlpha <= 0.005) discard;

  float ang = atan(vUV.y, vUV.x);
  float swirl = 0.78 + 0.22 * sin(ang * 3.0 + d * 5.0 - uTime * 3.6);
  float soft = pow(max(1e-4, 1.0 - d * d), 1.85) * swirl;

  vec3 col;
  float alphaMul = 0.44;
  if (uElem == 1) {
    // Roaring fiery flame-puffs near base transitioning to dark glowing ember smoke higher up!
    vec3 flameCore = mix(vec3(1.00, 0.42, 0.04), vec3(1.00, 0.96, 0.52), 1.0 - d);
    vec3 smokeTop = vec3(0.18, 0.12, 0.10);
    col = mix(flameCore, smokeTop, smoothstep(0.32, 0.82, vHeightFrac));
    alphaMul = 0.76;
  } else if (uElem == 2) {
    // Crackling ionized electric cyan-white plasma mist!
    col = mix(vec3(0.22, 0.84, 1.00), vec3(1.00, 0.98, 0.75), 1.0 - d);
    alphaMul = 0.62;
  } else if (uElem == 3) {
    // Thick billowing white snow flurries!
    col = mix(vec3(0.76, 0.94, 1.00), vec3(1.00, 1.00, 1.00), 1.0 - d * 0.7);
    alphaMul = 0.70;
  } else {
    vec3 dustLow  = vec3(0.62, 0.59, 0.56);
    vec3 mistHigh = vec3(0.76, 0.84, 0.96);
    vec3 stormAcc = vec3(0.50, 0.64, 0.96);
    col = mix(dustLow, mistHigh, smoothstep(0.08, 0.60, vHeightFrac));
    col = mix(col, stormAcc, 0.22 * (1.0 - d));
  }

  float alpha = clamp(soft * vAlpha * alphaMul, 0.0, 0.84);
  fragColor = vec4(col, alpha);
}
`;

// ── Procedural Geometry Builders ────────────────────────────────────────────

/**
 * Builds an indexed parametric grid (theta in [0, TAU], t in [0, 1]) for
 * funnel sheath, inner core, ground dust skirt, and top anvil collar.
 */
function buildParametricGrid(radialSegs, heightSegs) {
  const vertsPerRow = radialSegs + 1;
  const params = new Float32Array(vertsPerRow * (heightSegs + 1) * 2);
  let p = 0;
  for (let iy = 0; iy <= heightSegs; iy++) {
    const t = iy / heightSegs;
    for (let ix = 0; ix <= radialSegs; ix++) {
      const theta = (ix / radialSegs) * TAU;
      params[p++] = theta;
      params[p++] = t;
    }
  }
  const indices = new Uint16Array(radialSegs * heightSegs * 6);
  let idx = 0;
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const i00 = iy * vertsPerRow + ix;
      const i10 = i00 + 1;
      const i01 = i00 + vertsPerRow;
      const i11 = i01 + 1;
      // CCW outward winding for (+Y up, theta moving +X -> +Z)
      indices[idx++] = i00;
      indices[idx++] = i01;
      indices[idx++] = i10;
      indices[idx++] = i01;
      indices[idx++] = i11;
      indices[idx++] = i10;
    }
  }
  return { params, indices };
}

/**
 * Builds 12 tapered curved 3D wind-streak ribbon strips spiraling up the funnel.
 */
function buildWindRibbons(count) {
  const segs = 18;
  const rng = createRng(0x54f09a11);
  const vertsPerRibbon = (segs + 1) * 2;
  const totalVerts = count * vertsPerRibbon;
  const totalIndices = count * segs * 6;

  const arcArr = new Float32Array(totalVerts);
  const sideArr = new Float32Array(totalVerts);
  const seedArr = new Float32Array(totalVerts * 4);
  const styleArr = new Float32Array(totalVerts * 2);
  const indices = new Uint16Array(totalIndices);

  let v = 0;
  let idx = 0;
  for (let i = 0; i < count; i++) {
    const theta0 = (i / count) * TAU + (rng() - 0.5) * 0.45;
    const riseSpeed = 0.24 + rng() * 0.22;
    const radiusMult = 1.07 + rng() * 0.26;
    const phase = i / count + rng() * 0.08;
    const arcSpan = 0.14 + rng() * 0.16;
    const halfWidth = 0.10 + rng() * 0.13;

    const baseV = v;
    for (let s = 0; s <= segs; s++) {
      const a = s / segs;
      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const side = sideIdx === 0 ? -1 : 1;
        arcArr[v] = a;
        sideArr[v] = side;
        seedArr[v * 4 + 0] = theta0;
        seedArr[v * 4 + 1] = riseSpeed;
        seedArr[v * 4 + 2] = radiusMult;
        seedArr[v * 4 + 3] = phase;
        styleArr[v * 2 + 0] = arcSpan;
        styleArr[v * 2 + 1] = halfWidth;
        v++;
      }
    }
    for (let s = 0; s < segs; s++) {
      const r0 = baseV + s * 2;
      indices[idx++] = r0;
      indices[idx++] = r0 + 2;
      indices[idx++] = r0 + 1;
      indices[idx++] = r0 + 1;
      indices[idx++] = r0 + 2;
      indices[idx++] = r0 + 3;
    }
  }
  return { arcArr, sideArr, seedArr, styleArr, indices, indexCount: idx };
}

/**
 * Generates crisp flat-shaded low-poly debris shapes (plank, stone shard, turf tuft).
 */
function makeBoxTriangles(sx, sy, sz) {
  const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
  const c = [
    [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
    [-hx, -hy,  hz], [hx, -hy,  hz], [hx, hy,  hz], [-hx, hy,  hz],
  ];
  const faces = [
    [4, 5, 6, 7], // +Z
    [1, 0, 3, 2], // -Z
    [5, 1, 2, 6], // +X
    [0, 4, 7, 3], // -X
    [7, 6, 2, 3], // +Y
    [0, 1, 5, 4], // -Y
  ];
  const tris = [];
  for (const [a, b, d, e] of faces) {
    tris.push(c[a], c[b], c[d], c[a], c[d], c[e]);
  }
  return tris;
}

function makeOctaShardTriangles(rx, ry, rz) {
  const top = [0, ry, 0];
  const bot = [0, -ry * 0.85, 0];
  const ring = [
    [rx, 0.03 * ry, 0],
    [0.1 * rx, -0.04 * ry, rz],
    [-rx * 0.9, 0.02 * ry, 0.08 * rz],
    [-0.06 * rx, -0.02 * ry, -rz * 0.92],
  ];
  const tris = [];
  for (let i = 0; i < 4; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % 4];
    tris.push(top, b, a);
    tris.push(bot, a, b);
  }
  return tris;
}

function pushFlatTri(out, p0, p1, p2, col, seed, spin) {
  const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
  const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;

  const verts = [p0, p1, p2];
  for (let i = 0; i < 3; i++) {
    out.pos.push(verts[i][0], verts[i][1], verts[i][2]);
    out.norm.push(nx, ny, nz);
    out.col.push(col[0], col[1], col[2]);
    out.seed.push(seed[0], seed[1], seed[2], seed[3]);
    out.spin.push(spin[0], spin[1], spin[2]);
  }
}

function buildDebrisParticles(count) {
  const rng = createRng(0x9b31c742);
  const out = { pos: [], norm: [], col: [], seed: [], spin: [] };
  const palette = [
    [0.52, 0.36, 0.22], // splintered timber
    [0.44, 0.48, 0.56], // slate stone
    [0.24, 0.56, 0.30], // lifted turf / leaf
    [0.64, 0.58, 0.50], // dusty soil clod
    [0.72, 0.78, 0.88], // hail / silver shard
  ];

  for (let i = 0; i < count; i++) {
    const kind = i % 3;
    const scale = 0.20 + rng() * 0.22;
    const tris = kind === 0
      ? makeBoxTriangles(scale * 2.1, scale * 0.36, scale * 0.65) // plank
      : kind === 1
        ? makeOctaShardTriangles(scale * 0.95, scale * 1.15, scale * 0.82) // rock/shard
        : makeBoxTriangles(scale * 1.1, scale * 0.16, scale * 1.0); // turf/roof tile

    const col = palette[i % palette.length];
    const seed = [
      (i / count) * TAU + rng() * 0.5,
      0.20 + rng() * 0.26, // rise speed
      1.05 + rng() * 0.42, // orbit radius multiplier
      i / count + rng() * 0.11,
    ];
    const spin = [
      (rng() * 2 - 1) * 7.0,
      (rng() * 2 - 1) * 8.0,
      (rng() * 2 - 1) * 6.5,
    ];

    for (let t = 0; t < tris.length; t += 3) {
      pushFlatTri(out, tris[t], tris[t + 1], tris[t + 2], col, seed, spin);
    }
  }

  return {
    positions: new Float32Array(out.pos),
    normals: new Float32Array(out.norm),
    colors: new Float32Array(out.col),
    seeds: new Float32Array(out.seed),
    spins: new Float32Array(out.spin),
    vertexCount: out.pos.length / 3,
  };
}

/**
 * Builds 8 camera-facing dust/mist billboard quads spiraling around the base & shaft.
 */
function buildDustBillboards(count) {
  const rng = createRng(0x31a8f0c3);
  const corners = new Float32Array(count * 4 * 2);
  const seeds = new Float32Array(count * 4 * 4);
  const sizes = new Float32Array(count * 4 * 2);
  const indices = new Uint16Array(count * 6);

  const quad = [
    [-1, -1],
    [ 1, -1],
    [ 1,  1],
    [-1,  1],
  ];

  let v = 0;
  let idx = 0;
  for (let i = 0; i < count; i++) {
    const theta0 = (i / count) * TAU + rng() * 0.4;
    const riseSpeed = 0.22 + rng() * 0.18;
    const radiusMult = i < 4 ? (1.15 + rng() * 0.65) : (0.95 + rng() * 0.42);
    const phase = i / count;
    const baseSize = i < 4 ? (1.85 + rng() * 0.85) : (2.15 + rng() * 1.15);
    const maxHeightFrac = i < 4 ? 0.34 : 0.94;

    const baseV = v;
    for (let c = 0; c < 4; c++) {
      corners[v * 2 + 0] = quad[c][0];
      corners[v * 2 + 1] = quad[c][1];
      seeds[v * 4 + 0] = theta0;
      seeds[v * 4 + 1] = riseSpeed;
      seeds[v * 4 + 2] = radiusMult;
      seeds[v * 4 + 3] = phase;
      sizes[v * 2 + 0] = baseSize;
      sizes[v * 2 + 1] = maxHeightFrac;
      v++;
    }
    indices[idx++] = baseV;
    indices[idx++] = baseV + 1;
    indices[idx++] = baseV + 2;
    indices[idx++] = baseV;
    indices[idx++] = baseV + 2;
    indices[idx++] = baseV + 3;
  }

  return { corners, seeds, sizes, indices, indexCount: idx };
}

function makeArrayBuffer(gl, data) {
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  return buf;
}

function makeIndexBuffer(gl, data) {
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data, gl.STATIC_DRAW);
  return buf;
}

/**
 * Creates the WebGL2 3D tornado funnel VFX renderer.
 * @param {WebGL2RenderingContext} gl
 * @returns {{ render: (vp: ArrayLike<number>, camRight: ArrayLike<number>, camUp: ArrayLike<number>, wx: number, wy: number, wz: number, activeRatio: number, timeSec: number) => void, dispose: () => void }}
 */
export function createVortexVfx(gl) {
  const noop = { render() {}, renderBatch() {}, warm() {}, dispose() {} };
  if (!gl || typeof gl.createProgram !== 'function') {
    return noop;
  }

  const buffers = [];
  const vaos = [];
  const programs = [];

  const funnelProg = createProgram(gl, FUNNEL_VS, FUNNEL_FS, 'funnel');
  const ribbonProg = createProgram(gl, RIBBON_VS, RIBBON_FS, 'ribbon');
  const debrisProg = createProgram(gl, DEBRIS_VS, DEBRIS_FS, 'debris');
  const dustProg = createProgram(gl, DUST_VS, DUST_FS, 'dust');

  if (!funnelProg || !ribbonProg || !debrisProg || !dustProg) {
    if (funnelProg) gl.deleteProgram(funnelProg);
    if (ribbonProg) gl.deleteProgram(ribbonProg);
    if (debrisProg) gl.deleteProgram(debrisProg);
    if (dustProg) gl.deleteProgram(dustProg);
    return noop;
  }
  programs.push(funnelProg, ribbonProg, debrisProg, dustProg);

  // Shared per-tornado GPU instance buffer (up to 128 simultaneous tornadoes in 7 instanced draws!)
  const MAX_INST = 128;
  const INST_FLOATS = 6; // wx, wy, wz, active, time, elem
  const INST_BYTES = INST_FLOATS * 4;
  const instData = new Float32Array(MAX_INST * INST_FLOATS);
  const instBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
  gl.bufferData(gl.ARRAY_BUFFER, instData.byteLength, gl.STREAM_DRAW);
  buffers.push(instBuf);

  function bindInstAttribs() {
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, INST_BYTES, 0);
    gl.vertexAttribDivisor(5, 1);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 2, gl.FLOAT, false, INST_BYTES, 16);
    gl.vertexAttribDivisor(6, 1);
  }

  // ── 1) Parametric Funnel VAO (28x20 = 2x fewer verts, silky smooth volumetric swirl) ──
  const grid = buildParametricGrid(28, 20);
  const funnelVao = gl.createVertexArray();
  gl.bindVertexArray(funnelVao);
  const fParamBuf = makeArrayBuffer(gl, grid.params);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const fIdxBuf = makeIndexBuffer(gl, grid.indices);
  bindInstAttribs();
  gl.bindVertexArray(null);
  vaos.push(funnelVao);
  buffers.push(fParamBuf, fIdxBuf);

  // ── 2) 12 Wind Ribbons VAO ──
  const ribbons = buildWindRibbons(RIBBON_COUNT);
  const ribbonVao = gl.createVertexArray();
  gl.bindVertexArray(ribbonVao);
  const rArcBuf = makeArrayBuffer(gl, ribbons.arcArr);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 1, gl.FLOAT, false, 0, 0);
  const rSideBuf = makeArrayBuffer(gl, ribbons.sideArr);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, 0);
  const rSeedBuf = makeArrayBuffer(gl, ribbons.seedArr);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
  const rStyleBuf = makeArrayBuffer(gl, ribbons.styleArr);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 0, 0);
  const rIdxBuf = makeIndexBuffer(gl, ribbons.indices);
  bindInstAttribs();
  gl.bindVertexArray(null);
  vaos.push(ribbonVao);
  buffers.push(rArcBuf, rSideBuf, rSeedBuf, rStyleBuf, rIdxBuf);

  // ── 3) 15 Tumbling 3D Debris Chunks VAO ──
  const debris = buildDebrisParticles(DEBRIS_COUNT);
  const debrisVao = gl.createVertexArray();
  gl.bindVertexArray(debrisVao);
  const dPosBuf = makeArrayBuffer(gl, debris.positions);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  const dNormBuf = makeArrayBuffer(gl, debris.normals);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
  const dColBuf = makeArrayBuffer(gl, debris.colors);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 0, 0);
  const dSeedBuf = makeArrayBuffer(gl, debris.seeds);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 0, 0);
  const dSpinBuf = makeArrayBuffer(gl, debris.spins);
  gl.enableVertexAttribArray(4);
  gl.vertexAttribPointer(4, 3, gl.FLOAT, false, 0, 0);
  bindInstAttribs();
  gl.bindVertexArray(null);
  vaos.push(debrisVao);
  buffers.push(dPosBuf, dNormBuf, dColBuf, dSeedBuf, dSpinBuf);

  // ── 4) 8 Swirling Dust Billboards VAO ──
  const dust = buildDustBillboards(DUST_COUNT);
  const dustVao = gl.createVertexArray();
  gl.bindVertexArray(dustVao);
  const uCornerBuf = makeArrayBuffer(gl, dust.corners);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const uSeedBuf = makeArrayBuffer(gl, dust.seeds);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
  const uSizeBuf = makeArrayBuffer(gl, dust.sizes);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
  const uIdxBuf = makeIndexBuffer(gl, dust.indices);
  bindInstAttribs();
  gl.bindVertexArray(null);
  vaos.push(dustVao);
  buffers.push(uCornerBuf, uSeedBuf, uSizeBuf, uIdxBuf);

  // Cache uniform locations
  const uFunnel = {
    vp: gl.getUniformLocation(funnelProg, 'uVP'),
    camRight: gl.getUniformLocation(funnelProg, 'uCamRight'),
    camUp: gl.getUniformLocation(funnelProg, 'uCamUp'),
    mode: gl.getUniformLocation(funnelProg, 'uMode'),
  };
  const uRibbon = {
    vp: gl.getUniformLocation(ribbonProg, 'uVP'),
  };
  const uDebris = {
    vp: gl.getUniformLocation(debrisProg, 'uVP'),
  };
  const uDust = {
    vp: gl.getUniformLocation(dustProg, 'uVP'),
    camRight: gl.getUniformLocation(dustProg, 'uCamRight'),
    camUp: gl.getUniformLocation(dustProg, 'uCamUp'),
  };

  const rightVec = new Float32Array(3);
  const upVec = new Float32Array(3);
  const funnelIdxCount = grid.indices.length;
  let disposed = false;

  const singleScratch = [{ wx: 0, wy: 0, wz: 0, active: 0, time: 0, elem: 0 }];

  // TRUE GPU-INSTANCED multi-tornado render: ALL active tornadoes (up to 128!)
  // render in just 7 instanced draw calls & 4 program binds with ZERO GL stalls!
  function renderBatch(vp, camRight, camUp, list, count) {
    if (disposed || !vp || vp.length < 16 || !(count > 0)) return;
    const n = count < MAX_INST ? count : MAX_INST;

    writeVec3(rightVec, camRight, 1, 0, 0);
    writeVec3(upVec, camUp, 0, 1, 0);

    let hasAdditiveRibbon = false;
    for (let i = 0; i < n; i++) {
      const v = list[i];
      const o = i * INST_FLOATS;
      instData[o]     = v.wx;
      instData[o + 1] = v.wy;
      instData[o + 2] = v.wz;
      instData[o + 3] = v.active;
      instData[o + 4] = v.time;
      instData[o + 5] = v.elem;
      if (v.elem === 1 || v.elem === 2) hasAdditiveRibbon = true;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, instData, 0, n * INST_FLOATS);

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);

    // 1) Solid 3D tumbling debris chunks for all tornadoes in 1 instanced draw
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.useProgram(debrisProg);
    gl.uniformMatrix4fv(uDebris.vp, false, vp);
    gl.bindVertexArray(debrisVao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, debris.vertexCount, n);

    // 2) Translucent swirling funnel layers for all tornadoes in 4 instanced draws
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);

    gl.useProgram(funnelProg);
    gl.uniformMatrix4fv(uFunnel.vp, false, vp);
    gl.uniform3f(uFunnel.camRight, rightVec[0], rightVec[1], rightVec[2]);
    gl.uniform3f(uFunnel.camUp, upVec[0], upVec[1], upVec[2]);
    gl.bindVertexArray(funnelVao);

    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.uniform1i(uFunnel.mode, 1);
    gl.drawElementsInstanced(gl.TRIANGLES, funnelIdxCount, gl.UNSIGNED_SHORT, 0, n);

    gl.uniform1i(uFunnel.mode, 0);
    gl.drawElementsInstanced(gl.TRIANGLES, funnelIdxCount, gl.UNSIGNED_SHORT, 0, n);

    gl.disable(gl.CULL_FACE);
    gl.uniform1i(uFunnel.mode, 2);
    gl.drawElementsInstanced(gl.TRIANGLES, funnelIdxCount, gl.UNSIGNED_SHORT, 0, n);

    gl.uniform1i(uFunnel.mode, 3);
    gl.drawElementsInstanced(gl.TRIANGLES, funnelIdxCount, gl.UNSIGNED_SHORT, 0, n);

    // 3) 12 tapered curved 3D helical ribbons for all tornadoes in 1 instanced draw
    if (hasAdditiveRibbon) {
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    gl.useProgram(ribbonProg);
    gl.uniformMatrix4fv(uRibbon.vp, false, vp);
    gl.bindVertexArray(ribbonVao);
    gl.drawElementsInstanced(gl.TRIANGLES, ribbons.indexCount, gl.UNSIGNED_SHORT, 0, n);

    // 4) 8 camera-facing swirling billboards for all tornadoes in 1 instanced draw
    if (hasAdditiveRibbon) {
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    gl.useProgram(dustProg);
    gl.uniformMatrix4fv(uDust.vp, false, vp);
    gl.uniform3f(uDust.camRight, rightVec[0], rightVec[1], rightVec[2]);
    gl.uniform3f(uDust.camUp, upVec[0], upVec[1], upVec[2]);
    gl.bindVertexArray(dustVao);
    gl.drawElementsInstanced(gl.TRIANGLES, dust.indexCount, gl.UNSIGNED_SHORT, 0, n);

    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
  }

  function render(vp, camRight, camUp, wx, wy, wz, activeRatio, timeSec, elem = 0) {
    const active = clamp01(activeRatio);
    if (active <= 0.001) return;
    const s = singleScratch[0];
    s.wx = Number.isFinite(wx) ? wx : 0;
    s.wy = Number.isFinite(wy) ? wy : 0;
    s.wz = Number.isFinite(wz) ? wz : 0;
    s.active = active;
    s.time = Number.isFinite(timeSec) ? timeSec : 0;
    s.elem = elem | 0;
    renderBatch(vp, camRight, camUp, singleScratch, 1);
  }

  function warm(vp, camRight, camUp) {
    const s = singleScratch[0];
    s.wx = 0; s.wy = 10; s.wz = 0; s.active = 1; s.time = 0.5; s.elem = 0;
    renderBatch(vp, camRight, camUp, singleScratch, 1);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const v of vaos) gl.deleteVertexArray(v);
    for (const b of buffers) gl.deleteBuffer(b);
    for (const p of programs) gl.deleteProgram(p);
  }

  return { render, renderBatch, warm, dispose };
}

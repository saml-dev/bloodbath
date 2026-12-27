// 3D Sword-Clash Sparks & One-Shot Death Pop VFX (WebGL2, zero dependencies)
// Preallocated 1,500-particle ring buffer, zero per-frame allocations.

const GRID_SIZE = 64;
const WORLD_HALF = 32.0;
const WORLD_SCALE = 1.5;
const HEIGHT_SCALE = 16.5;
const SEA_LEVEL = 0.28;

const GRID_STRIDE = 4;
const G_HEIGHT = 0;

const AGENT_STRIDE = 8;
const A_X = 0;
const A_Y = 1;
const A_VX = 2;
const A_VY = 3;
const A_KINGDOM = 4;
const A_STATE = 5;
const A_ALIVE = 6;
const A_TAG = 7;

const ST_FIGHTING = 1;
const ST_JUST_DIED = 5;
const ST_ON_FIRE = 6;

const MAX_PARTICLES = 1500;
const MAX_TRACKED_AGENTS = 10000;
const INSTANCE_FLOATS = 16; // 4 x vec4

const MAX_DEATH_BURSTS_PER_SAMPLE = 36;
const MAX_CLASH_BURSTS_PER_SAMPLE = 8;
const MIN_CLASH_INTERVAL_SEC = 1 / 35;

// Particle kinds
const KIND_SPARK = 0.0;
const KIND_PUFF = 1.0;
const KIND_STAR = 2.0;
const KIND_GLINT = 3.0; // flash ring on death, 4-point cross glint on clash (distinguished by seed < 0.5 vs >= 0.5)

// Shared kingdom colors from CONTRACT_3D.md
const KINGDOM_COLORS = [
  [0.95, 0.24, 0.26], // 0 Crimson #ef4444
  [0.20, 0.52, 0.98], // 1 Azure   #3b82f6
  [0.98, 0.69, 0.08], // 2 Gold    #f59e0b
  [0.08, 0.78, 0.50], // 3 Emerald #10b981
];

const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuad;       // (-1..1, -1..1)
layout(location = 1) in vec4 aPosSize;    // world xyz, base size
layout(location = 2) in vec4 aVelRot;     // world velocity xyz, rotation angle rad
layout(location = 3) in vec4 aColorAlpha; // rgb, alpha
layout(location = 4) in vec4 aMeta;       // kind, normAge (0..1), stretch, seed

uniform mat4 uVP;
uniform vec3 uCamRight;
uniform vec3 uCamUp;

out vec2 vUv;
out vec4 vColorAlpha;
out vec4 vMeta;

void main() {
  vec3 center = aPosSize.xyz;
  float size = aPosSize.w;
  float rot = aVelRot.w;
  float kind = aMeta.x;
  float stretch = aMeta.z;

  vec3 offset;

  if (kind < 0.5) {
    // Velocity-aligned gleaming sword-clash spark streak
    vec3 vel = aVelRot.xyz;
    float vx = dot(vel, uCamRight);
    float vy = dot(vel, uCamUp);
    float speed2 = vx * vx + vy * vy;

    vec2 dir2;
    if (speed2 > 0.0004) {
      float invLen = inversesqrt(speed2);
      dir2 = vec2(vx * invLen, vy * invLen);
    } else {
      dir2 = vec2(cos(rot), sin(rot));
    }
    vec2 perp2 = vec2(-dir2.y, dir2.x);

    float halfLen = size * (1.0 + stretch * min(sqrt(speed2) * 0.34, 3.2));
    float halfWid = size * 0.42;

    offset = uCamRight * (dir2.x * aQuad.x * halfLen + perp2.x * aQuad.y * halfWid)
           + uCamUp    * (dir2.y * aQuad.x * halfLen + perp2.y * aQuad.y * halfWid);
  } else {
    // Rotated square billboard for 3D puff, cartoon star, and clash glint/ring
    float c = cos(rot);
    float s = sin(rot);
    vec2 q = vec2(aQuad.x * c - aQuad.y * s, aQuad.x * s + aQuad.y * c);
    offset = (uCamRight * q.x + uCamUp * q.y) * size;
  }

  vUv = aQuad;
  vColorAlpha = aColorAlpha;
  vMeta = aMeta;
  gl_Position = uVP * vec4(center + offset, 1.0);
}
`;

const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
in vec4 vColorAlpha;
in vec4 vMeta;

uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamToCam;
uniform vec3 uSunDir;

out vec4 fragColor;

// Inigo Quilez exact 2D 5-point star SDF (centered at origin)
float sdStar5(vec2 p, float r, float rf) {
  const vec2 k1 = vec2(0.809016994375, -0.587785252292);
  const vec2 k2 = vec2(-k1.x, k1.y);
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}

void main() {
  float kind = vMeta.x;
  float normAge = vMeta.y;
  float seed = vMeta.w;
  vec3 baseCol = vColorAlpha.rgb;
  float alphaIn = vColorAlpha.a;

  if (alphaIn <= 0.004) discard;

  if (kind < 0.5) {
    // 0: Gleaming white-gold metallic sword-clash spark
    float dLong = vUv.x;
    float dWid = vUv.y;
    // Tapered diamond-needle core with soft glow tail
    float shape = 1.0 - (abs(dWid) / max(0.001, 1.0 - abs(dLong) * 0.88));
    float tipFade = smoothstep(1.0, 0.2, abs(dLong));
    float core = smoothstep(0.0, 0.55, shape) * tipFade;
    float halo = exp(-((dLong * dLong) * 2.2 + (dWid * dWid) * 7.5));
    float mask = clamp(core * 1.15 + halo * 0.52, 0.0, 1.0);
    if (mask < 0.02) discard;

    // Hot white center shifting into rich gold edge
    float hot = smoothstep(0.32, 0.92, mask) * (1.0 - normAge * 0.55);
    vec3 col = mix(baseCol, vec3(1.0, 0.99, 0.94), hot) * (1.0 + 0.55 * hot);
    float a = mask * alphaIn;
    // Partially additive premultiplied output so sparks gleam in sunlit scenes
    fragColor = vec4(col * a, a * 0.22);
    return;
  }

  if (kind < 1.5) {
    // 1: Stylized 3D sunlit kingdom-colored puff (Supercell / Clash Mini toon sphere)
    float r2 = dot(vUv, vUv);
    if (r2 > 1.0) discard;
    float r = sqrt(r2);

    float edgeAA = smoothstep(1.0, 0.84, r);
    // Slight dark comic rim outline on outer silhouette for readability on grass
    float rimOutline = smoothstep(0.72, 0.92, r);

    float z = sqrt(max(0.0, 1.0 - r2));
    vec3 n = normalize(vUv.x * uCamRight + vUv.y * uCamUp + z * uCamToCam);
    float ndl = dot(n, uSunDir);

    // Chunky two-band cel lighting + cool sky shadow fill
    float lit = smoothstep(-0.22, 0.28, ndl);
    float hi = smoothstep(0.58, 0.78, ndl);

    // Glossy sunlit crimson blood droplet / toon sphere
    vec3 shadowCol = baseCol * vec3(0.42, 0.25, 0.32);
    vec3 midCol = baseCol * 1.08;
    vec3 specCol = mix(baseCol, vec3(1.0, 0.72, 0.76), 0.78);

    vec3 col = mix(shadowCol, midCol, lit);
    col = mix(col, specCol, hi * 0.78);
    col = mix(col, shadowCol * 0.55, rimOutline * 0.62);

    float a = edgeAA * alphaIn;
    fragColor = vec4(col * a, a);
    return;
  }

  if (kind < 2.5) {
    // 2: White cartoon 5-point star pop with subtle crisp golden-dark rim
    float d = sdStar5(vUv * 1.12, 0.78, 0.44);
    float body = smoothstep(0.04, -0.05, d);
    float outline = smoothstep(0.11, 0.01, d) - body;
    float mask = clamp(body + outline * 0.78, 0.0, 1.0);
    if (mask < 0.02) discard;

    // Slight bright radial warmth toward star center
    float core = smoothstep(0.65, 0.0, length(vUv));
    vec3 innerCol = mix(baseCol, vec3(1.0, 1.0, 0.98), 0.75 + 0.25 * core);
    vec3 edgeCol = mix(vec3(1.0, 0.86, 0.42), baseCol, 0.28);
    vec3 col = mix(edgeCol, innerCol, body);

    float a = mask * alphaIn;
    fragColor = vec4(col * a, a * 0.92);
    return;
  }

  // 3: Flash ring (death pop, seed < 0.5) or crisp 4-point clash glint cross (seed >= 0.5)
  if (seed < 0.5) {
    // Snappy expanding comic pop ring
    float r = length(vUv);
    float ringR = mix(0.28, 0.84, normAge);
    float thick = mix(0.24, 0.05, normAge);
    float ring = smoothstep(thick, 0.0, abs(r - ringR));
    float centerBurst = smoothstep(0.62, 0.0, r) * (1.0 - smoothstep(0.0, 0.45, normAge));
    float mask = clamp(ring + centerBurst * 0.85, 0.0, 1.0);
    if (mask < 0.02) discard;

    vec3 col = mix(baseCol, vec3(1.0, 0.99, 0.95), 0.58 + 0.35 * centerBurst);
    float a = mask * alphaIn;
    fragColor = vec4(col * a, a * 0.35);
  } else {
    // Crisp 4-point sword-clash glint cross
    vec2 ap = abs(vUv);
    float spikeX = max(0.0, 1.0 - ap.x * 1.15) * max(0.0, 1.0 - ap.y * 5.4);
    float spikeY = max(0.0, 1.0 - ap.y * 1.15) * max(0.0, 1.0 - ap.x * 5.4);
    float core = max(0.0, 1.0 - length(vUv) * 2.5);
    float mask = clamp(max(max(spikeX, spikeY), core * 1.15), 0.0, 1.0);
    if (mask < 0.02) discard;

    vec3 col = mix(baseCol, vec3(1.0, 0.99, 0.94), smoothstep(0.25, 0.88, mask)) * 1.35;
    float a = mask * alphaIn;
    fragColor = vec4(col * a, a * 0.2);
  }
}
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    gl.deleteShader(shader);
    console.error('[combat-sparks-vfx] Shader compile failed:', info);
    return null;
  }
  return shader;
}

function createProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) || 'Unknown program link error';
    gl.deleteProgram(program);
    console.error('[combat-sparks-vfx] Program link failed:', info);
    return null;
  }
  return program;
}

// Preloaded final-shot pass: cohesive Voronoi-webbed 3D liquid blood splash
// membranes (inspired by high-speed fluid crown splashes) + delicate rim
// droplets, terrain-following pressure wave, and soft crimson mist.
const SIDES = 10, BANDS = 10;
const DROP_COUNT = 64, WAVE_SEGMENTS = 144;
const SHEET_SEGS = 84, SHEET_RINGS = 22, SHEET_LAYERS = 3;
const GRAVITY = 112;

const BURST_VS = `#version 300 es
precision highp float;
layout(location=0) in vec4 aPos; // xyz, radius (or signed distance across the wave, or sheet phi/v/layer)
layout(location=1) in vec4 aMotion; // velocity, trail duration
layout(location=2) in vec4 aShape; // tint/seed, flattening, terrain slope xz
layout(location=3) in vec4 aSurface; // cos(phi), sin(phi), cos(theta), sin(theta)
uniform mat4 uVP;
uniform vec3 uOrigin, uRight, uUp;
uniform float uAge;
uniform highp int uMode;
out vec3 vWorld, vNormal;
out vec2 vUV;

float crownProfile(float phi, float layer) {
  float p = phi + layer * 1.93;
  return 1.0
    + 0.25 * sin(4.0 * p + 0.5)
    + 0.18 * cos(7.0 * p - 1.2)
    + 0.12 * sin(11.0 * p + 2.1)
    + 0.07 * cos(16.0 * p - 0.8);
}

vec3 evalSheet(float phi, float v, float layer) {
  // Smooth slow-mo fluid splash bloom over uAge in [0..0.24]
  float bloom = 1.0 - exp(-11.0 * uAge);
  float c = crownProfile(phi, layer);
  // 3 asymmetrical nested liquid splash curtains:
  // 0 = wide sweeping outer crown, 1 = tall asymmetrical surging sheet, 2 = turbulent inner plume
  float maxR = layer < 0.5 ? 2.65 : (layer < 1.5 ? 2.05 : 1.38);
  float maxH = layer < 0.5 ? 1.55 : (layer < 1.5 ? 2.25 : 2.55);
  float curl = layer < 0.5 ? 2.48 : (layer < 1.5 ? 2.18 : 1.92);
  float tiltX = layer < 0.5 ? 0.12 : (layer < 1.5 ? -0.22 : 0.16);
  float tiltZ = layer < 0.5 ? -0.10 : (layer < 1.5 ? 0.18 : -0.14);

  // Flowing fluid waves & billowing folds rippling across the liquid sheet
  float waveA = 0.11 * bloom * v * sin(v * 8.5 - uAge * 24.0 + 3.0 * phi + layer * 2.3);
  float waveB = 0.06 * bloom * v * cos(v * 14.0 - uAge * 18.0 - 5.0 * phi + layer * 1.1);
  // Flared liquid base skirt seated directly on the ground (uOrigin.y is ground + 0.55)
  float skirtFloor = (layer < 0.5 ? 0.82 : (layer < 1.5 ? 0.56 : 0.34)) * (0.40 + 0.60 * bloom);
  float baseLip = (layer < 0.5 ? 0.30 : (layer < 1.5 ? 0.22 : 0.14)) * (1.0 - smoothstep(0.0, 0.16, v)) * (0.45 + 0.55 * bloom);
  float rCurve = (0.09 + maxR * bloom) * pow(max(v, 0.0001), 0.72);
  float r = (max(rCurve, skirtFloor * (1.0 - smoothstep(0.0, 0.36, v))) + baseLip) * mix(0.84, c, v * v) + waveA + waveB;
  float arch = sin(v * curl);
  float lipWave = 0.22 * bloom * smoothstep(0.55, 1.0, v) * sin((v - 0.55) * 9.0 + 4.0 * phi + layer);
  float y = (0.08 + maxH * bloom) * arch * mix(0.82, c, v) - 0.34 * v * v * bloom * bloom + lipWave * 0.36;
  // Anchor v=0 slightly below grass (-0.62 vs ground at -0.55) so there is zero floating gap on slopes
  y = mix(-0.62, max(-0.56, y - 0.44), smoothstep(0.0, 0.18, v));
  vec3 pos = vec3(cos(phi) * r + tiltX * v * bloom, y, sin(phi) * r + tiltZ * v * bloom);
  return uOrigin + pos;
}

void main() {
  vNormal = vec3(0.,1.,0.);
  vUV = vec2(aPos.w, aShape.x);
  vWorld = aPos.xyz;
  if (uMode == 0) {
    // Delicate glossy droplets separating from the torn liquid crown tips.
    float z = aSurface.z, r = aSurface.w;
    float t = .5 * (1. - z);
    float lag = t * t * aMotion.w;
    vec3 vel = aMotion.xyz;
    vec3 gravity = vec3(0., -${GRAVITY}., 0.);
    vec3 rawAxis = vel - gravity * lag;
    float axisLen = length(rawAxis);
    vec3 axis = aShape.y > 0. ? vec3(0.,1.,0.) : (axisLen > 1e-4 ? rawAxis / axisLen : vec3(0.,1.,0.));
    vec3 upRef = abs(axis.y) > .94 ? vec3(1.,0.,0.) : vec3(0.,1.,0.);
    vec3 side = aShape.y > 0. ? vec3(1.,0.,0.) : normalize(cross(axis, upRef));
    vec3 bitan = cross(axis, side);
    float phi = atan(aSurface.y, aSurface.x);
    float phase = aShape.x * 41.73;

    float tail = smoothstep(.003, .024, aMotion.w);
    float wobble = 1. + .20 * sin(2. * phi + phase + uAge * 10.)
                      + .12 * cos(3. * phi - t * 5. + phase);
    float splatLobes = 1. + .32 * sin(3. * phi + phase) + .20 * cos(5. * phi - phase);
    float taper = 1. - tail * t * .76;
    float radialScale = r * taper * mix(wobble, splatLobes, aShape.y);

    vec3 radial = aSurface.x * side + aSurface.y * bitan;
    vec3 offset = aPos.w * (axis * (z * (1. + .22 * tail)) + radial * radialScale);
    vWorld += (gravity * (.5 * lag) - vel) * lag;
    offset.xz *= 1. + aShape.y * vec2(1.45, 1.15);
    offset.y *= 1. - .88 * aShape.y;
    offset.y += dot(offset.xz, aShape.zw) * aShape.y;
    vWorld += offset;

    float slope = aPos.w / (aPos.w + length(vel) * t * aMotion.w + 1e-4);
    vNormal = radial * max(.14, radialScale) + axis * slope * (z * taper - .42 * tail * r * r);
    vNormal.y *= 1. + 6. * aShape.y;
    vNormal.xz -= vNormal.y * aShape.zw * aShape.y;
  } else if (uMode == 3) {
    // Cohesive 3D Voronoi-webbed liquid blood splash sheets
    float phi = aPos.x;
    float v = aPos.y;
    float layer = aPos.z;
    vec3 p0 = evalSheet(phi, v, layer);
    vec3 pV1 = evalSheet(phi, min(1.0, v + 0.02), layer);
    vec3 pV0 = evalSheet(phi, max(0.0, v - 0.02), layer);
    vec3 dV = pV1 - pV0;
    float dVLen = length(dV);
    dV = dVLen > 1e-5 ? dV / dVLen : vec3(cos(phi), 1.0, sin(phi));
    vec3 dPhi = v > 0.005
      ? (evalSheet(phi + 0.02, v, layer) - evalSheet(phi - 0.02, v, layer))
      : vec3(-sin(phi), 0.0, cos(phi));
    float dPhiLen = length(dPhi);
    dPhi = dPhiLen > 1e-5 ? dPhi / dPhiLen : vec3(-sin(phi), 0.0, cos(phi));
    vec3 nrm = cross(dV, dPhi);
    float nLen = length(nrm);
    vNormal = nLen > 1e-5 ? nrm / nLen : vec3(0., -1., 0.);
    vWorld = p0;
    vUV = vec2(v, phi + layer * 2.0944);
  } else if (uMode == 2) {
    float i = float(gl_InstanceID);
    float a = i * 2.4;
    float speed = fract(i * .618 + .36);
    float size = (.22 + uAge * 3.) * (.7 + .6 * speed);
    vec3 drift = vec3(cos(a), .12 + 1.15 * fract(i * .31), sin(a));
    vUV = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
    vWorld = uOrigin + drift * uAge * (3. + speed * 6.)
           + size * (vUV.x * uRight + vUV.y * uUp);
  }
  gl_Position = uVP * vec4(vWorld, 1.);
}`;

const BURST_FS = `#version 300 es
precision highp float;
uniform highp int uMode;
uniform vec3 uEye, uSun;
uniform float uAge;
in vec3 vWorld, vNormal;
in vec2 vUV;
out vec4 fragColor;

// Seamless cylindrical Voronoi for authentic fluid fenestration (round tear-holes
// surrounded by thick, glossy interconnected liquid blood webs).
vec2 cylVoronoi(vec2 p, float cols) {
  vec2 ip = floor(p);
  vec2 fp = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 cell = ip + g;
      cell.x = mod(cell.x, cols);
      vec2 h = fract(sin(vec2(
        dot(cell, vec2(127.1, 311.7)),
        dot(cell, vec2(269.5, 183.3))
      )) * 43758.5453);
      vec2 r = g + 0.12 + 0.76 * h - fp;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  float s1 = sqrt(d1);
  return vec2(s1, sqrt(d2) - s1);
}

void main() {
  if (uMode == 0) {
    vec3 n = normalize(vNormal);
    vec3 view = normalize(uEye - vWorld);
    float lit = smoothstep(-.42, .88, dot(n, uSun));
    float rim = pow(1. - clamp(dot(n, view), 0., 1.), 2.6);
    float spec = max(0., dot(n, normalize(view + uSun)));
    vec3 red = mix(vec3(.07,.001,.004), vec3(.72,.018,.024), lit) * (.58 + .46 * vUV.y);
    red += vec3(.48,.025,.028) * rim;
    red += vec3(1.,.86,.84) * (.22 * pow(spec, 16.) + 1.65 * pow(spec, 92.));
    fragColor = vec4(red, 1.);
  } else if (uMode == 3) {
    // High-speed viscous red liquid splash sheet with Voronoi cellular webbing
    float v = vUV.x;
    float u = vUV.y / 6.2831853;
    float ageFlow = uAge * 2.2;

    // Slight organic fluid warp so holes stretch along the outward splash
    float warpU = u + 0.018 * sin(v * 9.0 + vUV.y * 3.0 - uAge * 10.0);
    float warpV = v * 1.15 - ageFlow * 0.45;

    // Primary large tear-holes + secondary smaller cellular bubbles/holes
    vec2 vor1 = cylVoronoi(vec2(warpU * 11.0, warpV * 4.4), 11.0);
    vec2 vor2 = cylVoronoi(vec2((warpU + 0.37) * 21.0, (warpV + 0.19) * 8.2), 21.0);

    // Keep lower skirt (v < 0.28) cohesive solid glossy fluid with zero detached boomerang scraps
    float skirtSolid = 1.0 - smoothstep(0.24, 0.34, v);
    float stretch = smoothstep(0.28, 0.94, v) * (0.50 + 0.58 * smoothstep(0.02, 0.20, uAge));
    float holeR1 = stretch * 0.52;
    float holeR2 = smoothstep(0.36, 0.96, v) * (0.26 + 0.32 * smoothstep(0.04, 0.22, uAge));

    // Distance inside the liquid web (positive = liquid, <= 0 = open hole)
    float web1 = vor1.x - holeR1;
    float web2 = vor2.x - holeR2;
    // Outer ragged rim breakup
    float rimBreak = (1.0 - smoothstep(0.76, 1.0, v)) * 0.32 + (0.20 - vor1.y) * 0.55;
    float liquidField = max(skirtSolid * 0.35, min(min(web1, web2), rimBreak + 0.14));

    // Compute smooth rounded thickness before discard (keeps dFdx/dFdy in uniform flow!)
    float thickness = smoothstep(0.0, 0.20, liquidField);
    vec3 dPosX = dFdx(vWorld);
    vec3 dPosY = dFdy(vWorld);
    float dThkX = dFdx(thickness);
    float dThkY = dFdy(thickness);

    if (v >= 0.28 && liquidField <= 0.0) discard;

    // Sculpt scale-invariant 3D rounded cylindrical liquid-strand normals along every hole edge!
    float vNLen = length(vNormal);
    vec3 rawBaseN = vNLen > 1e-4 ? (vNormal / vNLen) : vec3(0.0, 1.0, 0.0);
    vec3 baseN = gl_FrontFacing ? rawBaseN : -rawBaseN;
    vec3 r1v = cross(dPosY, baseN);
    vec3 r2v = cross(baseN, dPosX);
    float det = dot(dPosX, r1v);
    float safeDet = (det >= 0.0 ? 1.0 : -1.0) * max(abs(det), 1e-4);
    vec3 surfGrad = (r1v * dThkX + r2v * dThkY) / safeDet;
    float gLen = length(surfGrad);
    vec3 clampedGrad = gLen > 6.0 ? surfGrad * (6.0 / gLen) : surfGrad;
    // Also add subtle glossy fluid surface ripples
    float r1 = sin(vUV.y * 8.0 + v * 12.0 - uAge * 14.0);
    float r2 = cos(vUV.y * 15.0 - v * 17.0 + uAge * 9.0);
    vec3 nRaw = baseN - clampedGrad * 0.22 + vec3(0.05 * r1, 0.04 * r2, 0.05 * r2);
    float nLen = length(nRaw);
    vec3 n = nLen > 1e-4 ? nRaw / nLen : baseN;

    vec3 view = normalize(uEye - vWorld);
    vec3 halfVec = normalize(view + uSun);
    // Secondary crisp rim/fill light from above-opposite for studio-grade wet liquid sheen
    vec3 fillDir = normalize(vec3(-0.48, 0.72, -0.50));
    vec3 fillHalf = normalize(view + fillDir);

    float ndl = dot(n, uSun);
    float lit = smoothstep(-0.38, 0.88, ndl);
    float fresnel = pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 2.4);
    float spec1 = max(0.0, dot(n, halfVec));
    float spec2 = max(0.0, dot(n, fillHalf));

    // Deep glossy oxblood / dark venous ruby palette (matching high-speed red fluid splash!)
    vec3 oxbloodDark = vec3(0.055, 0.001, 0.003);
    vec3 viscousRed = vec3(0.48, 0.015, 0.018);
    vec3 rubyTranslucent = vec3(0.88, 0.045, 0.030);

    // Thinner edges & sunlit curves glow translucent ruby; thick ridges stay deep oxblood
    float edgeThin = 1.0 - smoothstep(0.0, 0.55, thickness);
    vec3 col = mix(oxbloodDark, viscousRed, lit * (0.68 + 0.32 * thickness));
    col = mix(col, rubyTranslucent, (edgeThin * 0.48 + lit * 0.25) * smoothstep(0.12, 0.85, v));
    col += vec3(0.55, 0.03, 0.03) * fresnel * 0.75;
    // Crisp wet studio specular highlights sliding across every liquid bridge & fold
    col += vec3(1.0, 0.88, 0.86) * (
      0.24 * pow(spec1, 18.0) +
      1.85 * pow(spec1, 96.0) +
      0.65 * pow(spec2, 48.0)
    );

    float aa = smoothstep(0.0, 0.025, liquidField);
    float fade = 1.0 - smoothstep(0.18, 0.28, uAge);
    float alpha = clamp(aa * (0.97 - 0.10 * edgeThin) * fade, 0.0, 1.0);
    if (alpha < 0.02) discard;
    fragColor = vec4(col * alpha, alpha);
  } else if (uMode == 1) {
    float d = vUV.x;
    float aa = min(.16, fwidth(d));
    float lip = 1. - smoothstep(.025, .059 + aa, abs(d));
    float wake = exp(-5. * abs(d)) + .38 * exp(-27. * abs(d + .32));
    float alpha = min(1., .8 * lip + .76 * wake) * (1. - smoothstep(.12, .24, uAge));
    vec3 col = mix(vec3(0.58, 0.015, 0.045), vec3(0.92, 0.16, 0.18), lip * 0.92);
    fragColor = vec4(col * alpha, alpha * .88);
  } else {
    float falloff = max(0., 1. - dot(vUV,vUV));
    float wisps = sin(dot(vWorld, vec3(8.,11.,-4.)) - uAge * 15.) *
                  sin(dot(vWorld, vec3(17.,-8.,7.)) + uAge * 12.);
    float alpha = (.25 + .09 * wisps) * falloff * falloff * (1. - smoothstep(.08,.24,uAge));
    fragColor = vec4(vec3(.88,.015,.085) * alpha, alpha);
  }
}`;

function createEruption(gl, rand, groundAt) {
  const program = createProgram(gl, BURST_VS, BURST_FS);
  if (!program) return null;
  const u = {};
  for (const name of ['VP', 'Origin', 'Right', 'Up', 'Age', 'Mode', 'Eye', 'Sun']) {
    u[name] = gl.getUniformLocation(program, 'u' + name);
  }
  const drops = new Float32Array(DROP_COUNT * 12);
  const wave = new Float32Array((WAVE_SEGMENTS + 1) * 8);
  const origin = new Float32Array(3);
  const particles = [];
  let age = 0, count = 0;

  const dropVAO = gl.createVertexArray(), waveVAO = gl.createVertexArray(), sheetVAO = gl.createVertexArray();
  const indexBuffer = gl.createBuffer();
  const indices = new Uint16Array(SIDES * BANDS * 6);
  for (let i = 0; i < SIDES * BANDS; i++) {
    const j = (i + 1) % SIDES ? i + 1 : i + 1 - SIDES;
    indices.set([i, j, i + SIDES, j, j + SIDES, i + SIDES], i * 6);
  }

  // Build 3-layer concentric asymmetrical 3D liquid crown sheet geometry (static VBO + IBO)
  const vertsPerLayer = (SHEET_SEGS + 1) * (SHEET_RINGS + 1);
  const sheetVerts = new Float32Array(vertsPerLayer * SHEET_LAYERS * 4);
  const sheetIdxCount = SHEET_SEGS * SHEET_RINGS * 6 * SHEET_LAYERS;
  const sheetIndices = new Uint16Array(sheetIdxCount);
  let sv = 0, si = 0;
  for (let layer = 0; layer < SHEET_LAYERS; layer++) {
    const baseV = layer * vertsPerLayer;
    for (let r = 0; r <= SHEET_RINGS; r++) {
      const v = r / SHEET_RINGS;
      for (let s = 0; s <= SHEET_SEGS; s++) {
        const phi = (s / SHEET_SEGS) * Math.PI * 2;
        sheetVerts[sv++] = phi;
        sheetVerts[sv++] = v;
        sheetVerts[sv++] = layer;
        sheetVerts[sv++] = 0;
      }
    }
    for (let r = 0; r < SHEET_RINGS; r++) {
      for (let s = 0; s < SHEET_SEGS; s++) {
        const a = baseV + r * (SHEET_SEGS + 1) + s;
        const b = a + 1;
        const c = a + (SHEET_SEGS + 1);
        const d = c + 1;
        sheetIndices[si++] = a; sheetIndices[si++] = b; sheetIndices[si++] = c;
        sheetIndices[si++] = b; sheetIndices[si++] = d; sheetIndices[si++] = c;
      }
    }
  }
  gl.bindVertexArray(sheetVAO);
  const sheetBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, sheetBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, sheetVerts, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
  const sheetIndexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sheetIndexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, sheetIndices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  function stream(vao, data, sizes, divisor) {
    gl.bindVertexArray(vao);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.STREAM_DRAW);
    const stride = sizes.reduce((sum, n) => sum + n, 0) * 4;
    let offset = 0;
    sizes.forEach((n, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, offset);
      gl.vertexAttribDivisor(i, divisor);
      offset += n * 4;
    });
    return buffer;
  }
  const waveBuffer = stream(waveVAO, wave, [4], 0);
  const dropBuffer = stream(dropVAO, drops, [4, 4, 4], 1);
  const surface = new Float32Array(SIDES * (BANDS + 1) * 4);
  for (let i = 0; i < surface.length / 4; i++) {
    const phi = (i % SIDES) * 2 * Math.PI / SIDES;
    const theta = Math.floor(i / SIDES) * Math.PI / BANDS;
    surface.set([Math.cos(phi), Math.sin(phi), Math.cos(theta), Math.sin(theta)], i * 4);
  }
  const surfaceBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, surfaceBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, surface, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  function launch(x, y, z) {
    origin.set([x, y, z]);
    age = count = 0;
    particles.length = 0;
    for (let i = 0; i < DROP_COUNT; i++) {
      // Delicate secondary droplets detaching from the liquid crown rim
      const a = i * 2.39996 + (rand() - .5) * .35;
      const crownBoost = 1.0 + 0.22 * Math.sin(5 * a + 0.4) + 0.16 * Math.cos(8 * a - 1.1);
      const radial = (6.5 + rand() * 9.5) * crownBoost;
      const vy = (7.0 + rand() * 11.5) * crownBoost;
      particles.push({
        x: x + Math.cos(a) * 0.22,
        y: y + 0.15,
        z: z + Math.sin(a) * 0.22,
        vx: radial * Math.cos(a), vy, vz: radial * Math.sin(a),
        delay: 0.012 + rand() ** 1.5 * .065,
        radius: .012 + rand() ** 1.6 * .022,
        trail: .012 + rand() * .018,
        tint: rand(), bounced: false, flat: 0, slopeX: 0, slopeZ: 0,
      });
    }
  }

  function update(dt, grid) {
    age += dt;
    count = 0;
    for (const p of particles) {
      const t = age - p.delay;
      if (t <= 0) continue;
      const step = Math.min(dt, t);
      p.x += p.vx * step;
      p.z += p.vz * step;
      p.y += (p.vy - .5 * GRAVITY * step) * step;
      p.vy -= GRAVITY * step;
      const floor = groundAt(grid, p.x, p.z);
      if (p.y < floor + p.radius && p.vy < 0) {
        p.trail = 0;
        if (!p.bounced && p.vy < -4) {
          p.y = floor + p.radius;
          p.vy *= -.32;
          p.vx *= .54;
          p.vz *= .54;
          p.bounced = true;
        } else {
          if (!p.flat) {
            const r = p.radius;
            p.slopeX = (groundAt(grid, p.x + r, p.z) - groundAt(grid, p.x - r, p.z)) / (2 * r);
            p.slopeZ = (groundAt(grid, p.x, p.z + r) - groundAt(grid, p.x, p.z - r)) / (2 * r);
          }
          p.flat = Math.min(1, p.flat + step * 50);
          p.y = floor + p.radius * (1 - .88 * p.flat);
          p.vx = p.vz = 0;
          p.vy = 0;
        }
      }
      const o = count++ * 12;
      drops[o] = p.x; drops[o+1] = p.y; drops[o+2] = p.z;
      drops[o+3] = p.radius * Math.min(1, t * 170);
      drops[o+4] = p.vx; drops[o+5] = p.vy; drops[o+6] = p.vz;
      drops[o+7] = Math.min(p.trail, t);
      drops[o+8] = p.tint; drops[o+9] = p.flat;
      drops[o+10] = p.slopeX; drops[o+11] = p.slopeZ;
    }
    const radius = .20 + 3.55 * (1 - Math.exp(-8 * age));
    const width = Math.min(.56, radius * .68);
    for (let i = 0; i <= WAVE_SEGMENTS; i++) {
      const a = i * Math.PI * 2 / WAVE_SEGMENTS;
      const dx = Math.cos(a), dz = Math.sin(a);
      for (let edge = 0; edge < 2; edge++) {
        const d = edge ? .72 : -1;
        const x = origin[0] + dx * (radius + width * d);
        const z = origin[2] + dz * (radius + width * d);
        const o = i * 8 + edge * 4;
        wave[o] = x; wave[o+1] = groundAt(grid, x, z) + .095;
        wave[o+2] = z; wave[o+3] = d;
      }
    }
  }

  function render(vp, right, up, eye, sun) {
    gl.useProgram(program);
    gl.uniformMatrix4fv(u.VP, false, vp);
    gl.uniform3fv(u.Origin, origin);
    gl.uniform3fv(u.Right, right);
    gl.uniform3fv(u.Up, up);
    gl.uniform3fv(u.Eye, eye);
    gl.uniform3fv(u.Sun, sun);
    gl.uniform1f(u.Age, age);

    gl.depthMask(true);
    gl.uniform1i(u.Mode, 0);
    gl.bindVertexArray(dropVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, dropBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, drops);
    gl.drawElementsInstanced(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0, count);

    // Cohesive 3D liquid blood crown sheet (glossy two-sided Voronoi-webbed membranes)
    if (age < 0.28) {
      gl.depthMask(age < 0.17);
      gl.uniform1i(u.Mode, 3);
      gl.bindVertexArray(sheetVAO);
      gl.drawElements(gl.TRIANGLES, sheetIdxCount, gl.UNSIGNED_SHORT, 0);
    }

    gl.depthMask(false);
    gl.uniform1i(u.Mode, 1);
    gl.bindVertexArray(waveVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, waveBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, wave);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, wave.length / 4);
    gl.uniform1i(u.Mode, 2);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 18);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  function warmup(sun) {
    // 1x1 scissor warmup draw at startup matching render()'s exact blend/colorMask/depth state
    // so Metal/ANGLE compiles & caches all 4 exact GPU PSOs before frame 1 (zero first-burst stutter!).
    const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM);
    const prevScissor = gl.isEnabled(gl.SCISSOR_TEST);
    const prevScissorBox = gl.getParameter(gl.SCISSOR_BOX);
    const prevDepthTest = gl.isEnabled(gl.DEPTH_TEST);
    const prevDepthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
    const prevBlend = gl.isEnabled(gl.BLEND);
    const prevCull = gl.isEnabled(gl.CULL_FACE);
    const prevBlendSrcRGB = gl.getParameter(gl.BLEND_SRC_RGB);
    const prevBlendDstRGB = gl.getParameter(gl.BLEND_DST_RGB);
    const prevBlendSrcA = gl.getParameter(gl.BLEND_SRC_ALPHA);
    const prevBlendDstA = gl.getParameter(gl.BLEND_DST_ALPHA);

    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 1, 1);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);

    const idVP = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
    const r = new Float32Array([1,0,0]);
    const uVec = new Float32Array([0,1,0]);
    const eVec = new Float32Array([0,2,5]);

    gl.useProgram(program);
    gl.uniformMatrix4fv(u.VP, false, idVP);
    gl.uniform3fv(u.Origin, origin);
    gl.uniform3fv(u.Right, r);
    gl.uniform3fv(u.Up, uVec);
    gl.uniform3fv(u.Eye, eVec);
    gl.uniform3fv(u.Sun, sun);
    gl.uniform1f(u.Age, 0.08);

    gl.depthMask(true);
    gl.uniform1i(u.Mode, 0);
    gl.bindVertexArray(dropVAO);
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, 1);

    gl.uniform1i(u.Mode, 3);
    gl.bindVertexArray(sheetVAO);
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);

    gl.depthMask(false);
    gl.uniform1i(u.Mode, 1);
    gl.bindVertexArray(waveVAO);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.uniform1i(u.Mode, 2);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1);

    gl.bindVertexArray(null);
    gl.useProgram(prevProgram);
    gl.blendFuncSeparate(prevBlendSrcRGB, prevBlendDstRGB, prevBlendSrcA, prevBlendDstA);
    gl.depthMask(prevDepthMask);
    gl.scissor(prevScissorBox[0], prevScissorBox[1], prevScissorBox[2], prevScissorBox[3]);
    if (!prevScissor) gl.disable(gl.SCISSOR_TEST);
    if (!prevDepthTest) gl.disable(gl.DEPTH_TEST);
    if (!prevBlend) gl.disable(gl.BLEND);
    if (prevCull) gl.enable(gl.CULL_FACE);
  }

  function dispose() {
    gl.deleteVertexArray(dropVAO);
    gl.deleteVertexArray(waveVAO);
    gl.deleteVertexArray(sheetVAO);
    gl.deleteBuffer(surfaceBuffer);
    gl.deleteBuffer(indexBuffer);
    gl.deleteBuffer(dropBuffer);
    gl.deleteBuffer(waveBuffer);
    gl.deleteBuffer(sheetBuffer);
    gl.deleteBuffer(sheetIndexBuffer);
    gl.deleteProgram(program);
  }
  return { launch, update, render, warmup, dispose };
}

export function createCombatSparksVfx(gl, volcanoSurface = null) {
  const volcanoHeightAt = volcanoSurface?.heightAt || null;
  // Defensive fallback if WebGL2 context is unavailable
  const noop = {
    sampleSim() {},
    finalBurst() {},
    update() {},
    render() {},
    reset() {},
    dispose() {},
  };
  if (!gl) return noop;

  const program = createProgram(gl, VERTEX_SHADER_SRC, FRAGMENT_SHADER_SRC);
  if (!program) return noop;

  const uVP = gl.getUniformLocation(program, 'uVP');
  const uCamRight = gl.getUniformLocation(program, 'uCamRight');
  const uCamUp = gl.getUniformLocation(program, 'uCamUp');
  const uCamToCam = gl.getUniformLocation(program, 'uCamToCam');
  const uSunDir = gl.getUniformLocation(program, 'uSunDir');

  // Normalized sun direction matching CONTRACT_3D.md: normalize(vec3(0.55, 0.85, 0.42))
  const sunRawX = 0.55;
  const sunRawY = 0.85;
  const sunRawZ = 0.42;
  const sunInvLen = 1.0 / Math.hypot(sunRawX, sunRawY, sunRawZ);
  const sunDir = new Float32Array([sunRawX * sunInvLen, sunRawY * sunInvLen, sunRawZ * sunInvLen]);

  // Unit billboard quad (TRIANGLE_STRIP)
  const quadVerts = new Float32Array([
    -1, -1,
     1, -1,
    -1,  1,
     1,  1,
  ]);

  const vao = gl.createVertexArray();
  const quadVbo = gl.createBuffer();
  const instVbo = gl.createBuffer();
  const instData = new Float32Array(MAX_PARTICLES * INSTANCE_FLOATS);

  gl.bindVertexArray(vao);

  gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
  gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.vertexAttribDivisor(0, 0);

  gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
  gl.bufferData(gl.ARRAY_BUFFER, instData.byteLength, gl.DYNAMIC_DRAW);
  const strideBytes = INSTANCE_FLOATS * 4;
  for (let i = 0; i < 4; i++) {
    const loc = i + 1;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, strideBytes, i * 16);
    gl.vertexAttribDivisor(loc, 1);
  }

  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  // Preallocated SoA ring buffer (ZERO GC)
  const posX = new Float32Array(MAX_PARTICLES);
  const posY = new Float32Array(MAX_PARTICLES);
  const posZ = new Float32Array(MAX_PARTICLES);
  const velX = new Float32Array(MAX_PARTICLES);
  const velY = new Float32Array(MAX_PARTICLES);
  const velZ = new Float32Array(MAX_PARTICLES);
  const floorY = new Float32Array(MAX_PARTICLES);
  const age = new Float32Array(MAX_PARTICLES);
  const life = new Float32Array(MAX_PARTICLES); // 0 = inactive slot
  const size = new Float32Array(MAX_PARTICLES);
  const gravity = new Float32Array(MAX_PARTICLES);
  const drag = new Float32Array(MAX_PARTICLES);
  const rot = new Float32Array(MAX_PARTICLES);
  const rotSpeed = new Float32Array(MAX_PARTICLES);
  const stretch = new Float32Array(MAX_PARTICLES);
  const colR = new Float32Array(MAX_PARTICLES);
  const colG = new Float32Array(MAX_PARTICLES);
  const colB = new Float32Array(MAX_PARTICLES);
  const kind = new Float32Array(MAX_PARTICLES);
  const seed = new Float32Array(MAX_PARTICLES);

  // Edge detection for EVERY villager death (alive 1 -> 0 or ST_JUST_DIED rising edge)
  const prevState = new Uint8Array(MAX_TRACKED_AGENTS);
  const prevAlive = new Uint8Array(MAX_TRACKED_AGENTS);

  // Preallocated camera scratch vectors (zero GC)
  const rightVec = new Float32Array([1, 0, 0]);
  const upVec = new Float32Array([0, 1, 0]);
  const toCamVec = new Float32Array([0, 0, 1]);

  let head = 0;
  let activeCount = 0;
  let liveSlots = 0;
  let scanCursor = 0;
  let clashCooldown = 0.0;
  let disposed = false;

  // Deterministic fast xorshift32 PRNG (zero GC)
  let rngState = 0x9e3779b9;
  function rand() {
    let x = rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    rngState = x;
    return ((x >>> 0) & 0x0fffffff) * (1.0 / 268435456.0);
  }

  function sampleTerrainY(gridFloat, gx, gy, offset = 0) {
    if (!gridFloat || gridFloat.length < GRID_SIZE * GRID_SIZE * GRID_STRIDE) {
      return SEA_LEVEL * HEIGHT_SCALE;
    }
    const cx = Math.max(0, Math.min(63.999, gx + offset));
    const cy = Math.max(0, Math.min(63.999, gy + offset));
    const x0 = cx | 0;
    const y0 = cy | 0;
    const x1 = x0 < 63 ? x0 + 1 : 63;
    const y1 = y0 < 63 ? y0 + 1 : 63;
    const fx = cx - x0;
    const fy = cy - y0;

    const h00 = gridFloat[(y0 * GRID_SIZE + x0) * GRID_STRIDE + G_HEIGHT];
    const h10 = gridFloat[(y0 * GRID_SIZE + x1) * GRID_STRIDE + G_HEIGHT];
    const h01 = gridFloat[(y1 * GRID_SIZE + x0) * GRID_STRIDE + G_HEIGHT];
    const h11 = gridFloat[(y1 * GRID_SIZE + x1) * GRID_STRIDE + G_HEIGHT];

    const h0 = h00 + (h10 - h00) * fx;
    const h1 = h01 + (h11 - h01) * fx;
    let h = h0 + (h1 - h0) * fy;
    if (!(h >= SEA_LEVEL)) h = SEA_LEVEL;
    const terrainY = h * HEIGHT_SCALE;
    return volcanoHeightAt
      ? Math.max(terrainY, volcanoHeightAt((gx - WORLD_HALF) * WORLD_SCALE, (gy - WORLD_HALF) * WORLD_SCALE))
      : terrainY;
  }

  function emit(
    px, py, pz,
    vx, vy, vz,
    groundY,
    pLife, pSize,
    pGravity, pDrag,
    pRot, pRotSpeed,
    pStretch,
    r, g, b,
    pKind, pSeed
  ) {
    const idx = head;
    head = (head + 1) % MAX_PARTICLES;
    if (life[idx] <= 0.0) liveSlots++;

    posX[idx] = px;
    posY[idx] = py;
    posZ[idx] = pz;
    velX[idx] = vx;
    velY[idx] = vy;
    velZ[idx] = vz;
    floorY[idx] = groundY;
    age[idx] = 0.0;
    life[idx] = pLife;
    size[idx] = pSize;
    gravity[idx] = pGravity;
    drag[idx] = pDrag;
    rot[idx] = pRot;
    rotSpeed[idx] = pRotSpeed;
    stretch[idx] = pStretch;
    colR[idx] = r;
    colG[idx] = g;
    colB[idx] = b;
    kind[idx] = pKind;
    seed[idx] = pSeed;
  }

  function spawnDeathPop(wx, terrainY, wz) {
    const popY = terrainY + 0.48;

    // 1. Snappy expanding crimson arterial splash ring (seed < 0.5)
    emit(
      wx, popY + 0.04, wz,
      0.0, 0.25, 0.0,
      terrainY,
      0.24 + rand() * 0.06,
      0.95 + rand() * 0.18,
      0.0, 4.2,
      0.0, 0.0,
      0.0,
      0.88, 0.11, 0.22, // Blood #e11d38
      KIND_GLINT,
      0.2
    );

    // 2. Stylized 3D glossy crimson blood droplets arcing upward & splattering down
    const baseAngle = rand() * 6.2831853;
    for (let p = 0; p < 5; p++) {
      const ang = baseAngle + p * 1.256637 + (rand() - 0.5) * 0.55;
      const spd = 1.6 + rand() * 2.2;
      const bright = rand();
      const r = 0.66 + 0.30 * bright;
      const g = 0.03 + 0.08 * bright;
      const b = 0.09 + 0.12 * bright;

      emit(
        wx + Math.cos(ang) * 0.12,
        popY + (rand() - 0.2) * 0.18,
        wz + Math.sin(ang) * 0.12,
        Math.cos(ang) * spd,
        2.6 + rand() * 2.8,
        Math.sin(ang) * spd,
        terrainY + 0.05,
        0.46 + rand() * 0.22,
        0.24 + rand() * 0.14,
        -14.5, 1.35,
        rand() * 6.2831853, (rand() - 0.5) * 4.0,
        0.0,
        r, g, b,
        KIND_PUFF,
        rand()
      );
    }

    // 3. Fast arterial crimson spray streaks
    for (let s = 0; s < 4; s++) {
      const ang = rand() * 6.2831853;
      const spd = 2.4 + rand() * 3.1;
      const bright = rand();
      emit(
        wx, popY + 0.08, wz,
        Math.cos(ang) * spd,
        3.2 + rand() * 3.0,
        Math.sin(ang) * spd,
        terrainY + 0.04,
        0.28 + rand() * 0.14,
        0.14 + rand() * 0.06,
        -15.5, 1.15,
        ang, 0.0,
        1.45,
        0.86 + 0.14 * bright,
        0.06 + 0.09 * bright,
        0.15 + 0.12 * bright,
        KIND_SPARK,
        rand()
      );
    }
  }

  let bursting = false;

  function groundAt(grid, x, z) {
    // Match the terrain texture's half-cell offset without shifting the volcano.
    return sampleTerrainY(grid, x / WORLD_SCALE + WORLD_HALF, z / WORLD_SCALE + WORLD_HALF, -0.5);
  }

  // Eagerly compile and warm up the 3D blood explosion shaders + GPU pipeline at startup
  // so the first final-kill explosion runs with zero frame stutter!
  const eruption = createEruption(gl, rand, groundAt);
  eruption?.warmup(sunDir);

  function finalBurst(wx, wy, wz) {
    if (disposed || !eruption) return;
    eruption.launch(wx, wy, wz);
    bursting = true;
  }

  function spawnClashSparks(wx, terrainY, wz, dirX, dirZ) {
    const clashY = terrainY + 0.58;
    // Offset slightly toward sword hand / facing direction if velocity is available
    let fx = dirX;
    let fz = dirZ;
    const fLen = Math.hypot(fx, fz);
    if (fLen > 0.001) {
      fx /= fLen;
      fz /= fLen;
    } else {
      const a = rand() * 6.2831853;
      fx = Math.cos(a);
      fz = Math.sin(a);
    }
    const sx = wx + fx * 0.24;
    const sz = wz + fz * 0.24;

    // Optional crisp 4-point white-gold clash glint cross (seed >= 0.5)
    if (rand() < 0.52) {
      emit(
        sx, clashY, sz,
        0.0, 0.15, 0.0,
        terrainY,
        0.12 + rand() * 0.05,
        0.34 + rand() * 0.16,
        0.0, 2.0,
        rand() * 0.785398, (rand() - 0.5) * 4.0,
        0.0,
        1.0, 0.92, 0.62,
        KIND_GLINT,
        0.75
      );
    }

    // 3–4 gleaming white-gold metallic sparks in crisp parabolic arcs
    const count = 3 + (rand() < 0.45 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      const ang = rand() * 6.2831853;
      const horiz = 1.6 + rand() * 2.8;
      const vy = 2.3 + rand() * 3.1;
      // Blend gleaming white-gold to crisp warm amber
      const goldMix = rand();
      const r = 1.0;
      const g = 0.80 + 0.19 * goldMix;
      const b = 0.28 + 0.64 * goldMix;

      emit(
        sx + (rand() - 0.5) * 0.08,
        clashY + (rand() - 0.5) * 0.08,
        sz + (rand() - 0.5) * 0.08,
        Math.cos(ang) * horiz,
        vy,
        Math.sin(ang) * horiz,
        terrainY + 0.04,
        0.21 + rand() * 0.18,
        0.12 + rand() * 0.06,
        -14.5, 1.05,
        ang, 0.0,
        1.55,
        r, g, b,
        KIND_SPARK,
        rand()
      );
    }
  }

  function sampleSim(agentsFloat, numAgents, gridFloat, onDeath) {
    if (disposed || !agentsFloat || !(numAgents > 0)) return;

    const maxByLen = (agentsFloat.length / AGENT_STRIDE) | 0;
    const count = numAgents < maxByLen ? (numAgents | 0) : maxByLen;
    if (count <= 0) return;

    const startIdx = scanCursor % count;
    // Advance cursor by a value unlikely to lock in phase with common counts
    scanCursor = (startIdx + 997) % count;

    let deathBursts = 0;
    let clashBursts = 0;
    const allowClashes = clashCooldown <= 0.0;
    // Keep clash density crisp without starving death pops when hundreds fight at once
    const clashProb = count > 3000 ? 0.022 : count > 800 ? 0.055 : 0.18;

    for (let step = 0; step < count; step++) {
      const i = startIdx + step < count ? startIdx + step : startIdx + step - count;
      const base = i * AGENT_STRIDE;
      const isAlive = agentsFloat[base + A_ALIVE] > 0.5 ? 1 : 0;
      const tracked = i < MAX_TRACKED_AGENTS;
      if (tracked && isAlive === 0 && prevAlive[i] === 0 && prevState[i] !== ST_JUST_DIED) {
        continue;
      }
      const state = agentsFloat[base + A_STATE] | 0;
      const diedNow = tracked
        ? ((prevAlive[i] === 1 && isAlive === 0) || (state === ST_JUST_DIED && prevState[i] !== ST_JUST_DIED))
        : (state === ST_JUST_DIED);

      if (tracked) {
        prevAlive[i] = isAlive;
        prevState[i] = state >= 0 && state <= 255 ? state : 0;
      }

      if (diedNow) {
        const ax = agentsFloat[base + A_X];
        const ay = agentsFloat[base + A_Y];
        if (ax >= 0 && ax <= GRID_SIZE && ay >= 0 && ay <= GRID_SIZE) {
          if (typeof onDeath === 'function') onDeath(ax, ay, base);
          if (deathBursts < MAX_DEATH_BURSTS_PER_SAMPLE) {
            const terrainY = sampleTerrainY(gridFloat, ax, ay);
            spawnDeathPop((ax - WORLD_HALF) * WORLD_SCALE, terrainY, (ay - WORLD_HALF) * WORLD_SCALE);
            deathBursts++;
          }
        }
        continue;
      }

      // Emit rising glowing fire embers off burning islanders sprinting for the ocean!
      if (
        allowClashes &&
        state === ST_ON_FIRE &&
        clashBursts < MAX_CLASH_BURSTS_PER_SAMPLE &&
        isAlive === 1 &&
        rand() < 0.24
      ) {
        const ax = agentsFloat[base + A_X];
        const ay = agentsFloat[base + A_Y];
        if (ax >= 0 && ax <= GRID_SIZE && ay >= 0 && ay <= GRID_SIZE) {
          const terrainY = sampleTerrainY(gridFloat, ax, ay);
          const vx = agentsFloat[base + A_VX];
          const vy = agentsFloat[base + A_VY];
          spawnClashSparks((ax - WORLD_HALF) * WORLD_SCALE, terrainY, (ay - WORLD_HALF) * WORLD_SCALE, vx, vy);
          clashBursts++;
        }
      }
    }

    if (clashBursts > 0) {
      clashCooldown = MIN_CLASH_INTERVAL_SEC;
    }
  }

  function update(dt, grid) {
    if (disposed) return;
    if (!(dt > 0)) return;
    if (bursting) return eruption.update(dt, grid);
    const step = dt > 0.05 ? 0.05 : dt;

    if (clashCooldown > 0.0) {
      clashCooldown -= step;
      if (clashCooldown < 0.0) clashCooldown = 0.0;
    }

    if (liveSlots <= 0) {
      activeCount = 0;
      return;
    }

    let writeIdx = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const pLife = life[i];
      if (pLife <= 0.0) continue;

      const pAge = age[i] + step;
      if (pAge >= pLife) {
        life[i] = 0.0;
        liveSlots--;
        continue;
      }
      age[i] = pAge;

      // Semi-implicit Euler integration with exponential drag
      const pDrag = drag[i];
      const damp = pDrag > 0.0 ? Math.exp(-pDrag * step) : 1.0;

      let vx = velX[i] * damp;
      let vy = (velY[i] + gravity[i] * step) * damp;
      let vz = velZ[i] * damp;

      let px = posX[i] + vx * step;
      let py = posY[i] + vy * step;
      let pz = posZ[i] + vz * step;

      // Crisp micro-bounce when sword sparks hit the terrain surface
      const pKind = kind[i];
      if (pKind < 0.5) {
        const minY = floorY[i];
        if (py < minY && vy < 0.0) {
          py = minY;
          vy = -vy * 0.36;
          vx *= 0.68;
          vz *= 0.68;
        }
      }

      posX[i] = px;
      posY[i] = py;
      posZ[i] = pz;
      velX[i] = vx;
      velY[i] = vy;
      velZ[i] = vz;
      rot[i] += rotSpeed[i] * step;

      // Compute snappy stylized scale & alpha curves per kind
      const t = pAge / pLife; // 0..1
      let s = size[i];
      let a = 1.0;

      if (pKind < 0.5) {
        // Metallic spark: quick bright pop, shrinks smoothly along arc
        const shrink = 1.0 - t * t * 0.85;
        s *= shrink;
        a = t < 0.08 ? t / 0.08 : 1.0 - Math.pow((t - 0.08) / 0.92, 1.55);
      } else if (pKind < 1.5) {
        // Kingdom puff: snappy overshoot inflate -> hold -> shrink cleanly out
        if (t < 0.16) {
          const u = t / 0.16;
          s *= 0.35 + (1.18 - 0.35) * (1.0 - (1.0 - u) * (1.0 - u));
        } else if (t < 0.30) {
          const u = (t - 0.16) / 0.14;
          s *= 1.18 - 0.18 * u;
        } else {
          const u = (t - 0.30) / 0.70;
          s *= 1.0 - u * u * 0.92;
        }
        a = t < 0.55 ? 0.96 : 0.96 * (1.0 - (t - 0.55) / 0.45);
      } else if (pKind < 2.5) {
        // White cartoon star pop: instant punchy overshoot then crisp shrink
        if (t < 0.22) {
          const u = t / 0.22;
          s *= 0.28 + (1.32 - 0.28) * (1.0 - (1.0 - u) * (1.0 - u));
        } else {
          const u = (t - 0.22) / 0.78;
          s *= 1.32 * (1.0 - u * u);
        }
        a = t < 0.60 ? 1.0 : 1.0 - (t - 0.60) / 0.40;
      } else {
        // Ring halo (death) / 4-point cross glint (clash)
        if (seed[i] < 0.5) {
          s *= 0.42 + 1.08 * (1.0 - (1.0 - t) * (1.0 - t));
          a = (1.0 - t) * (1.0 - t * 0.45);
        } else {
          const pop = t < 0.28 ? 0.5 + 0.7 * (t / 0.28) : 1.2 * (1.0 - (t - 0.28) / 0.72);
          s *= pop;
          a = 1.0 - t * t;
        }
      }

      const o = writeIdx * INSTANCE_FLOATS;
      instData[o + 0] = px;
      instData[o + 1] = py;
      instData[o + 2] = pz;
      instData[o + 3] = s;
      instData[o + 4] = vx;
      instData[o + 5] = vy;
      instData[o + 6] = vz;
      instData[o + 7] = rot[i];
      instData[o + 8] = colR[i];
      instData[o + 9] = colG[i];
      instData[o + 10] = colB[i];
      instData[o + 11] = a < 0.0 ? 0.0 : a > 1.0 ? 1.0 : a;
      instData[o + 12] = pKind;
      instData[o + 13] = t;
      instData[o + 14] = stretch[i];
      instData[o + 15] = seed[i];
      writeIdx++;
    }

    activeCount = writeIdx;
  }

  function render(vp, camRight, camUp, eye) {
    if (disposed || (!bursting && activeCount <= 0) || !vp) return;

    // Safely normalize camRight and camUp into preallocated scratch buffers
    let rx = camRight ? camRight[0] : 1.0;
    let ry = camRight ? camRight[1] : 0.0;
    let rz = camRight ? camRight[2] : 0.0;
    const rLen = Math.hypot(rx, ry, rz);
    if (rLen > 1e-6) {
      rx /= rLen; ry /= rLen; rz /= rLen;
    } else {
      rx = 1.0; ry = 0.0; rz = 0.0;
    }
    rightVec[0] = rx; rightVec[1] = ry; rightVec[2] = rz;

    let ux = camUp ? camUp[0] : 0.0;
    let uy = camUp ? camUp[1] : 1.0;
    let uz = camUp ? camUp[2] : 0.0;
    const uLen = Math.hypot(ux, uy, uz);
    if (uLen > 1e-6) {
      ux /= uLen; uy /= uLen; uz /= uLen;
    } else {
      ux = 0.0; uy = 1.0; uz = 0.0;
    }
    upVec[0] = ux; upVec[1] = uy; upVec[2] = uz;

    // cross(camRight, camUp) points toward camera in right-handed coordinates
    let fx = ry * uz - rz * uy;
    let fy = rz * ux - rx * uz;
    let fz = rx * uy - ry * ux;
    const fLen = Math.hypot(fx, fy, fz);
    if (fLen > 1e-6) {
      fx /= fLen; fy /= fLen; fz /= fLen;
    } else {
      fx = 0.0; fy = 0.0; fz = 1.0;
    }
    toCamVec[0] = fx; toCamVec[1] = fy; toCamVec[2] = fz;

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    // Premultiplied alpha: crisp opaque toon puffs + bright gleaming sparks in one draw call
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    if (bursting) {
      eruption.render(vp, rightVec, upVec, eye, sunDir);
    } else {
      // Upload only the active slice of the preallocated instance buffer
      gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, instData.subarray(0, activeCount * INSTANCE_FLOATS));

      gl.useProgram(program);
      gl.uniformMatrix4fv(uVP, false, vp);
      gl.uniform3fv(uCamRight, rightVec);
      gl.uniform3fv(uCamUp, upVec);
      gl.uniform3fv(uCamToCam, toCamVec);
      gl.uniform3fv(uSunDir, sunDir);

      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, activeCount);
      gl.bindVertexArray(null);
    }

    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  function reset(agentsFloat, numAgents) {
    bursting = false;
    life.fill(0.0);
    activeCount = 0;
    liveSlots = 0;
    clashCooldown = 0.0;
    prevState.fill(0);
    prevAlive.fill(0);
    if (agentsFloat && numAgents > 0) {
      const count = Math.min(numAgents, MAX_TRACKED_AGENTS);
      for (let i = 0; i < count; i++) {
        const base = i * AGENT_STRIDE;
        prevAlive[i] = agentsFloat[base + A_ALIVE] > 0.5 ? 1 : 0;
        prevState[i] = agentsFloat[base + A_STATE] | 0;
      }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    eruption?.dispose();
    gl.deleteBuffer(quadVbo);
    gl.deleteBuffer(instVbo);
    gl.deleteVertexArray(vao);
    gl.deleteProgram(program);
  }

  return {
    sampleSim,
    finalBurst,
    update,
    render,
    reset,
    dispose,
  };
}

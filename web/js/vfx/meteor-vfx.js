// Pure WebGL2 3D sky meteors and volcanic bombs.
// Zero external dependencies. Exports createMeteorVfx(gl, meteorGeom).

const SUN_DIR = [0.55 / 1.0956277, 0.85 / 1.0956277, 0.42 / 1.0956277];
const SPAWN_OFFSET = [-18.0, 44.0, -14.0];
const DEBRIS_PER_IMPACT = 40;
const MAX_DEBRIS = 1200;
const MAX_SMOKE = 2400;
const MAX_FIRE = 2400;
const GRAVITY = 28.0;

// ---------------------------------------------------------------------------
// Deterministic pseudo-random helper (cheap & reproducible)
// ---------------------------------------------------------------------------
function makeRng(seed) {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296);
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function norm3(x, y, z, fx, fy, fz) {
  const len = Math.hypot(x, y, z);
  if (len > 1e-6 && Number.isFinite(len)) {
    const inv = 1.0 / len;
    return [x * inv, y * inv, z * inv];
  }
  return [fx, fy, fz];
}

function readVec3(v, fx, fy, fz) {
  if (!v) return norm3(fx, fy, fz, fx, fy, fz);
  const x = v.x !== undefined ? v.x : v[0];
  const y = v.y !== undefined ? v.y : v[1];
  const z = v.z !== undefined ? v.z : v[2];
  return norm3(Number(x), Number(y), Number(z), fx, fy, fz);
}

function compileShader(gl, type, src, label) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'unknown shader error';
    console.error(`[meteor-vfx] ${label} compile error:\n${log}`);
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl, vsSrc, fsSrc, label) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc, `${label}:VS`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc, `${label}:FS`);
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
    const log = gl.getProgramInfoLog(prog) || 'unknown link error';
    console.error(`[meteor-vfx] ${label} link error:\n${log}`);
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

// ---------------------------------------------------------------------------
// Procedural fallback & helper 3D geometries (non-indexed, zero deps)
// ---------------------------------------------------------------------------
function subdivideOctahedron(levels) {
  const raw = [
    [0, 1, 0], [0, -1, 0],
    [1, 0, 0], [-1, 0, 0],
    [0, 0, 1], [0, 0, -1],
  ];
  let tris = [
    [raw[0], raw[4], raw[2]],
    [raw[0], raw[2], raw[5]],
    [raw[0], raw[5], raw[3]],
    [raw[0], raw[3], raw[4]],
    [raw[1], raw[2], raw[4]],
    [raw[1], raw[5], raw[2]],
    [raw[1], raw[3], raw[5]],
    [raw[1], raw[4], raw[3]],
  ];
  const mid = (a, b) => norm3(a[0] + b[0], a[1] + b[1], a[2] + b[2], 0, 1, 0);
  for (let l = 0; l < levels; l++) {
    const next = [];
    for (let i = 0; i < tris.length; i++) {
      const [a, b, c] = tris[i];
      const ab = mid(a, b);
      const bc = mid(b, c);
      const ca = mid(c, a);
      next.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    tris = next;
  }
  return tris;
}

function rockDisplacement(p, seed) {
  const x = p[0], y = p[1], z = p[2];
  const a = Math.sin(x * 3.1 + seed) * Math.cos(y * 2.7 - seed * 0.7);
  const b = Math.sin(z * 3.8 + x * 1.9 + seed * 1.3);
  const c = Math.cos(y * 5.2 - z * 4.1 + x * 2.3);
  return 0.94 + a * 0.14 + b * 0.08 + c * 0.05;
}

function buildFlatNormal(a, b, c) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
  return norm3(
    aby * acz - abz * acy,
    abz * acx - abx * acz,
    abx * acy - aby * acx,
    0, 1, 0
  );
}

function buildFallbackMeteorGeom() {
  const tris = subdivideOctahedron(2);
  const vertexCount = tris.length * 3;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const partIds = new Float32Array(vertexCount);

  let vi = 0;
  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    const pts = t.map((p) => {
      const r = rockDisplacement(p, 1.7);
      return [p[0] * r, p[1] * r, p[2] * r];
    });
    const n = buildFlatNormal(pts[0], pts[1], pts[2]);
    const cr = (Math.hypot(...pts[0]) + Math.hypot(...pts[1]) + Math.hypot(...pts[2])) / 3.0;
    const isCrack = cr < 0.92;
    const col = isCrack ? [1.0, 0.42, 0.08] : [0.24, 0.17, 0.15];
    const partId = isCrack ? 8.0 : 0.0;

    for (let k = 0; k < 3; k++) {
      positions[vi * 3] = pts[k][0];
      positions[vi * 3 + 1] = pts[k][1];
      positions[vi * 3 + 2] = pts[k][2];
      normals[vi * 3] = n[0];
      normals[vi * 3 + 1] = n[1];
      normals[vi * 3 + 2] = n[2];
      colors[vi * 3] = col[0];
      colors[vi * 3 + 1] = col[1];
      colors[vi * 3 + 2] = col[2];
      partIds[vi] = partId;
      vi++;
    }
  }
  return { positions, normals, colors, partIds, vertexCount };
}

function normalizeMeteorGeom(input) {
  if (
    !input ||
    !input.positions ||
    !input.positions.length ||
    !Number.isFinite(input.vertexCount) ||
    input.vertexCount <= 0
  ) {
    return buildFallbackMeteorGeom();
  }
  const vertexCount = Math.floor(Math.min(input.vertexCount, input.positions.length / 3));
  if (vertexCount < 3) return buildFallbackMeteorGeom();

  const positions = input.positions instanceof Float32Array
    ? input.positions
    : new Float32Array(input.positions);

  let normals;
  if (input.normals && input.normals.length >= vertexCount * 3) {
    normals = input.normals instanceof Float32Array ? input.normals : new Float32Array(input.normals);
  } else {
    normals = new Float32Array(vertexCount * 3);
    for (let i = 0; i < vertexCount; i += 3) {
      const a = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
      const b = [positions[(i + 1) * 3], positions[(i + 1) * 3 + 1], positions[(i + 1) * 3 + 2]];
      const c = [positions[(i + 2) * 3], positions[(i + 2) * 3 + 1], positions[(i + 2) * 3 + 2]];
      const n = buildFlatNormal(a, b, c);
      for (let k = 0; k < 3; k++) {
        normals[(i + k) * 3] = n[0];
        normals[(i + k) * 3 + 1] = n[1];
        normals[(i + k) * 3 + 2] = n[2];
      }
    }
  }

  let colors;
  if (input.colors && input.colors.length >= vertexCount * 3) {
    colors = input.colors instanceof Float32Array ? input.colors : new Float32Array(input.colors);
  } else {
    colors = new Float32Array(vertexCount * 3);
    for (let i = 0; i < vertexCount; i++) {
      colors[i * 3] = 0.25;
      colors[i * 3 + 1] = 0.18;
      colors[i * 3 + 2] = 0.16;
    }
  }

  let partIds;
  if (input.partIds && input.partIds.length >= vertexCount) {
    partIds = input.partIds instanceof Float32Array ? input.partIds : new Float32Array(input.partIds);
  } else {
    partIds = new Float32Array(vertexCount);
  }

  return { positions, normals, colors, partIds, vertexCount };
}

function buildDebrisChunkGeom() {
  const tris = subdivideOctahedron(1);
  const vertexCount = tris.length * 3;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const cracks = new Float32Array(vertexCount);

  let vi = 0;
  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    const pts = t.map((p) => {
      const r = rockDisplacement(p, 4.3);
      return [p[0] * r * 1.15, p[1] * r * 0.85, p[2] * r * 1.0];
    });
    const n = buildFlatNormal(pts[0], pts[1], pts[2]);
    const avgR = (Math.hypot(...pts[0]) + Math.hypot(...pts[1]) + Math.hypot(...pts[2])) / 3.0;
    const crack = clamp((0.97 - avgR) * 6.5, 0.0, 1.0);
    for (let k = 0; k < 3; k++) {
      positions[vi * 3] = pts[k][0];
      positions[vi * 3 + 1] = pts[k][1];
      positions[vi * 3 + 2] = pts[k][2];
      normals[vi * 3] = n[0];
      normals[vi * 3 + 1] = n[1];
      normals[vi * 3 + 2] = n[2];
      cracks[vi] = crack;
      vi++;
    }
  }
  return { positions, normals, cracks, vertexCount };
}

function buildFireballSphereGeom(latSegs = 14, lonSegs = 22) {
  const posList = [];
  const normList = [];
  const pushVert = (theta, phi) => {
    const sinT = Math.sin(theta);
    const x = sinT * Math.cos(phi);
    const y = Math.cos(theta);
    const z = sinT * Math.sin(phi);
    posList.push(x, y, z);
    normList.push(x, y, z);
  };
  for (let lat = 0; lat < latSegs; lat++) {
    const t0 = (lat / latSegs) * Math.PI;
    const t1 = ((lat + 1) / latSegs) * Math.PI;
    for (let lon = 0; lon < lonSegs; lon++) {
      const p0 = (lon / lonSegs) * Math.PI * 2;
      const p1 = ((lon + 1) / lonSegs) * Math.PI * 2;
      pushVert(t0, p0);
      pushVert(t1, p0);
      pushVert(t1, p1);
      pushVert(t0, p0);
      pushVert(t1, p1);
      pushVert(t0, p1);
    }
  }
  return {
    positions: new Float32Array(posList),
    normals: new Float32Array(normList),
    vertexCount: posList.length / 3,
  };
}

function buildShockwaveRingGeom(segs = 56) {
  // 3D beveled annular shockwave crest sitting on XZ plane (outer radius 1.0)
  const profile = [
    [0.42, 0.00, 0.00],
    [0.68, 0.24, 0.42],
    [0.86, 0.19, 0.72],
    [0.95, 0.07, 0.90],
    [1.00, 0.00, 1.00],
  ];
  const posList = [];
  const uvList = [];
  const pushPt = (r, y, rt, ang) => {
    posList.push(Math.cos(ang) * r, y, Math.sin(ang) * r);
    uvList.push(rt, ang);
  };
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    for (let j = 0; j < profile.length - 1; j++) {
      const p0 = profile[j];
      const p1 = profile[j + 1];
      pushPt(p0[0], p0[1], p0[2], a0);
      pushPt(p1[0], p1[1], p1[2], a0);
      pushPt(p1[0], p1[1], p1[2], a1);
      pushPt(p0[0], p0[1], p0[2], a0);
      pushPt(p1[0], p1[1], p1[2], a1);
      pushPt(p0[0], p0[1], p0[2], a1);
    }
  }
  return {
    positions: new Float32Array(posList),
    uvs: new Float32Array(uvList),
    vertexCount: posList.length / 3,
  };
}

function buildScorchDiscGeom(segs = 36) {
  const posList = [];
  const uvList = [];
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    posList.push(0, 0, 0);
    uvList.push(0, a0);
    posList.push(Math.cos(a0), 0, Math.sin(a0));
    uvList.push(1, a0);
    posList.push(Math.cos(a1), 0, Math.sin(a1));
    uvList.push(1, a1);
  }
  return {
    positions: new Float32Array(posList),
    uvs: new Float32Array(uvList),
    vertexCount: posList.length / 3,
  };
}

// ---------------------------------------------------------------------------
// GLSL ES 300 es Shaders
// ---------------------------------------------------------------------------
const METEOR_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aColor;
layout(location = 3) in float aPartId;

uniform mat4 uVP;
uniform vec3 uPos;
uniform float uScale;
uniform vec3 uRot;
uniform vec3 uVelDir;

out vec3 vNormal;
out vec3 vColor;
out float vPartId;
out vec3 vWorldPos;
out float vLeadDot;

mat3 rotXYZ(vec3 r) {
  float cx = cos(r.x), sx = sin(r.x);
  float cy = cos(r.y), sy = sin(r.y);
  float cz = cos(r.z), sz = sin(r.z);
  mat3 rx = mat3(1.0, 0.0, 0.0, 0.0, cx, sx, 0.0, -sx, cx);
  mat3 ry = mat3(cy, 0.0, -sy, 0.0, 1.0, 0.0, sy, 0.0, cy);
  mat3 rz = mat3(cz, sz, 0.0, -sz, cz, 0.0, 0.0, 0.0, 1.0);
  return rz * ry * rx;
}

void main() {
  mat3 R = rotXYZ(uRot);
  vec3 worldN = normalize(R * aNormal);
  vec3 localScaled = aPos * uScale;
  vec3 worldPos = uPos + R * localScaled;

  vNormal = worldN;
  vColor = aColor;
  vPartId = aPartId;
  vWorldPos = worldPos;
  vLeadDot = dot(worldN, uVelDir);

  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const METEOR_FS = `#version 300 es
precision highp float;

in vec3 vNormal;
in vec3 vColor;
in float vPartId;
in vec3 vWorldPos;
in float vLeadDot;

uniform vec3 uSunDir;
uniform float uTime;
uniform float uProgress;

out vec4 fragColor;

void main() {
  vec3 n = normalize(vNormal);
  float ndl = max(dot(n, uSunDir), 0.0);
  float hemi = n.y * 0.5 + 0.5;

  // Base sunlit volcanic rock
  vec3 base = mix(vColor * 0.55, vec3(0.24, 0.16, 0.14), 0.35);
  vec3 lit = base * (mix(vec3(0.35, 0.32, 0.45), vec3(1.05, 0.94, 0.80), hemi) * 0.45 + ndl * 0.72);

  // Fiery magma cracks (partId ~ 8)
  float pulse = 0.85 + 0.25 * sin(uTime * 24.0 + vWorldPos.x * 2.1 + vWorldPos.y * 2.3);
  float crackMask = smoothstep(7.0, 8.0, vPartId);
  vec3 magmaCol = mix(vec3(1.0, 0.38, 0.04), vec3(1.0, 0.94, 0.62), 0.55 + 0.4 * pulse);
  lit = mix(lit, magmaCol * (1.55 + uProgress * 0.8), crackMask);

  // Blazing atmospheric entry heating on leading hemisphere + edges
  float entryHeat = pow(clamp(vLeadDot * 0.65 + 0.45, 0.0, 1.0), 1.8) * (0.65 + 0.65 * uProgress);
  vec3 plasma = mix(vec3(1.0, 0.42, 0.06), vec3(1.0, 0.96, 0.78), clamp(entryHeat * 0.95, 0.0, 1.0));
  lit += plasma * entryHeat * 1.35;

  // Rim superheat
  float rim = pow(clamp(1.0 - abs(vLeadDot), 0.0, 1.0), 2.2);
  lit += vec3(1.0, 0.58, 0.12) * rim * (0.55 + 0.35 * pulse);

  fragColor = vec4(min(lit, vec3(1.65)), 1.0);
}
`;

const DEBRIS_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in float aCrack;

layout(location = 3) in vec4 iPosScale;
layout(location = 4) in vec4 iRotHeat;
layout(location = 5) in vec4 iSeedLife;

uniform mat4 uVP;

out vec3 vNormal;
out float vCrack;
out float vHeat;
out float vSeed;

mat3 rotXYZ(vec3 r) {
  float cx = cos(r.x), sx = sin(r.x);
  float cy = cos(r.y), sy = sin(r.y);
  float cz = cos(r.z), sz = sin(r.z);
  mat3 rx = mat3(1.0, 0.0, 0.0, 0.0, cx, sx, 0.0, -sx, cx);
  mat3 ry = mat3(cy, 0.0, -sy, 0.0, 1.0, 0.0, sy, 0.0, cy);
  mat3 rz = mat3(cz, sz, 0.0, -sz, cz, 0.0, 0.0, 0.0, 1.0);
  return rz * ry * rx;
}

void main() {
  mat3 R = rotXYZ(iRotHeat.xyz);
  float s = max(iPosScale.w, 0.001);
  vec3 worldPos = iPosScale.xyz + R * (aPos * s);
  vNormal = normalize(R * aNormal);
  vCrack = aCrack;
  vHeat = iRotHeat.w;
  vSeed = iSeedLife.x;
  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const DEBRIS_FS = `#version 300 es
precision highp float;

in vec3 vNormal;
in float vCrack;
in float vHeat;
in float vSeed;

uniform vec3 uSunDir;

out vec4 fragColor;

void main() {
  vec3 n = normalize(vNormal);
  float ndl = max(dot(n, uSunDir), 0.0);
  float hemi = n.y * 0.5 + 0.5;

  vec3 rockDark = vec3(0.16, 0.13, 0.14);
  vec3 rockWarm = vec3(0.30, 0.21, 0.17);
  vec3 base = mix(rockDark, rockWarm, clamp(vSeed * 0.7 + hemi * 0.3, 0.0, 1.0));
  vec3 lit = base * (mix(vec3(0.45, 0.50, 0.65), vec3(1.05, 0.96, 0.85), hemi) * 0.55 + ndl * 0.85);

  // Cooling molten crust & glowing cracks
  float seamGlow = clamp(vHeat * (0.55 + vCrack * 1.15), 0.0, 1.25);
  vec3 ember = mix(vec3(0.95, 0.24, 0.04), vec3(1.0, 0.88, 0.42), clamp(seamGlow, 0.0, 1.0));
  lit = mix(lit, ember * 1.45, smoothstep(0.12, 0.85, seamGlow));

  // Extra white-hot burst on fresh chunks
  float whiteHot = pow(clamp(vHeat, 0.0, 1.0), 3.0) * 0.65;
  lit += vec3(1.0, 0.95, 0.72) * whiteHot;

  fragColor = vec4(min(lit, vec3(1.6)), 1.0);
}
`;

const FIREBALL_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;

uniform mat4 uVP;
uniform vec3 uCenter;
uniform float uRadius;
uniform float uTime;
uniform float uAge;
uniform float uSeed;
uniform float uMode; // 0 = outer billowing shell, 1 = blinding white-gold core

out vec3 vNormal;
out vec3 vDir;
out float vDisp;

void main() {
  vec3 d = normalize(aPos);
  float t = uTime * 7.5 + uSeed * 6.2831;
  float n1 = sin(d.x * 5.2 + t) * cos(d.y * 4.7 - t * 0.8) * sin(d.z * 5.6 + t * 0.5);
  float n2 = cos(d.y * 8.5 + d.x * 6.1 - t * 1.3) * sin(d.z * 7.4 + t * 0.9);
  float lumpAmp = uMode < 0.5 ? (0.16 + 0.14 * uAge) : 0.06;
  float disp = (n1 * 0.7 + n2 * 0.3) * lumpAmp;

  // Slightly dome-shaped hemisphere explosion sitting on the ground
  vec3 shaped = d * (1.0 + disp);
  shaped.y = shaped.y * (uMode < 0.5 ? 0.92 : 0.86) + (uMode < 0.5 ? 0.15 * uAge : 0.0);

  vec3 worldPos = uCenter + shaped * uRadius;
  vNormal = normalize(aNormal + d * disp * 0.8);
  vDir = d;
  vDisp = disp;
  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const FIREBALL_FS = `#version 300 es
precision highp float;

in vec3 vNormal;
in vec3 vDir;
in float vDisp;

uniform float uAge;   // 0..1
uniform float uAlpha;
uniform float uMode;  // 0 = outer rolling fireball, 1 = blinding white-gold core
uniform float uTime;
uniform float uSeed;

out vec4 fragColor;

void main() {
  if (uMode > 0.5) {
    // Blinding white-gold impact flash core
    float coreHot = clamp(1.0 - uAge * 0.85, 0.0, 1.0);
    float band = 0.7 + 0.3 * sin(vDir.y * 8.0 + uTime * 22.0 + uSeed);
    vec3 col = mix(vec3(1.0, 0.58, 0.12), vec3(1.0, 0.99, 0.86), coreHot * band);
    fragColor = vec4(col * 1.4, uAlpha);
    return;
  }

  // Stylized rolling Supercell fireball cooling from white-gold -> orange -> crimson-charcoal
  float wave = sin(vDir.x * 6.0 + vDir.z * 5.0 - uTime * 8.0 + uSeed * 4.0) * 0.5 + 0.5;
  float heat = clamp((1.0 - uAge * 1.08) + vDisp * 1.6 + wave * 0.18, 0.0, 1.0);

  vec3 cChar = vec3(0.22, 0.12, 0.11);
  vec3 cRed  = vec3(0.95, 0.22, 0.05);
  vec3 cOrg  = vec3(1.00, 0.56, 0.08);
  vec3 cGold = vec3(1.00, 0.95, 0.68);

  vec3 col = mix(cChar, cRed, smoothstep(0.0, 0.32, heat));
  col = mix(col, cOrg, smoothstep(0.28, 0.62, heat));
  col = mix(col, cGold, smoothstep(0.60, 0.95, heat));

  float yShade = clamp(vDir.y * 0.35 + 0.68, 0.35, 1.0);
  col *= (0.85 + 0.45 * yShade);

  // Crisp hot crest highlight
  float rim = pow(clamp(1.0 - abs(vNormal.y * 0.7 + vDir.y * 0.3), 0.0, 1.0), 1.8);
  col += vec3(1.0, 0.55, 0.12) * rim * (1.0 - uAge) * 0.45;

  fragColor = vec4(col, uAlpha);
}
`;

const RING_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aRingUV; // x = radialT (0..1), y = angle

uniform mat4 uVP;
uniform vec3 uCenter;
uniform float uRadius;
uniform float uHeightScale;

out float vRadialT;
out float vAngle;

void main() {
  vRadialT = aRingUV.x;
  vAngle = aRingUV.y;
  vec3 worldPos = uCenter + vec3(aPos.x * uRadius, aPos.y * uHeightScale, aPos.z * uRadius);
  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const RING_FS = `#version 300 es
precision highp float;

in float vRadialT;
in float vAngle;

uniform float uAge;
uniform float uAlpha;
uniform float uMode; // 0 = expanding 3D shockwave ring, 1 = ground scorch crater, 2 = flight telegraph
uniform float uTime;

out vec4 fragColor;

void main() {
  if (uMode > 1.5) {
    // Flight telegraph shadow + glowing target ring
    float ringBand = smoothstep(0.70, 0.84, vRadialT) * (1.0 - smoothstep(0.95, 1.0, vRadialT));
    float innerShadow = (1.0 - smoothstep(0.0, 0.88, vRadialT)) * (0.28 + 0.36 * uAge);
    float pulse = 0.8 + 0.2 * sin(uTime * 18.0 + vAngle * 3.0);
    vec3 ringCol = mix(vec3(1.0, 0.52, 0.08), vec3(1.0, 0.90, 0.45), uAge * pulse);
    vec3 shadowCol = vec3(0.08, 0.04, 0.03);
    vec3 col = mix(shadowCol, ringCol, clamp(ringBand * 1.4, 0.0, 1.0));
    float a = clamp(innerShadow + ringBand * (0.45 + 0.45 * uAge), 0.0, 0.92) * uAlpha;
    if (a < 0.01) discard;
    fragColor = vec4(col, a);
    return;
  }

  if (uMode > 0.5) {
    // Persistent ground scorch crater with cooling molten center
    float jag = sin(vAngle * 7.0) * 0.06 + cos(vAngle * 13.0 + 1.2) * 0.04;
    float r = clamp(vRadialT + jag, 0.0, 1.0);
    float charMask = 1.0 - smoothstep(0.55, 0.98, r);
    float magmaCore = (1.0 - smoothstep(0.08, 0.62, r)) * pow(clamp(1.0 - uAge, 0.0, 1.0), 1.4);
    float cracks = smoothstep(0.35, 0.85, sin(vAngle * 11.0 + r * 9.0) * 0.5 + 0.5);
    float glow = magmaCore * (0.55 + 0.65 * cracks);
    vec3 soot = vec3(0.09, 0.06, 0.06);
    vec3 molten = mix(vec3(1.0, 0.30, 0.03), vec3(1.0, 0.88, 0.42), clamp(glow, 0.0, 1.0));
    vec3 col = mix(soot, molten, clamp(glow * 1.15, 0.0, 1.0));
    float a = charMask * uAlpha * 0.92;
    if (a < 0.01) discard;
    fragColor = vec4(col, a);
    return;
  }

  // Expanding 3D scorched shockwave ring: bright leading gold-white crest + dark soot wake
  float streak = 0.78 + 0.22 * sin(vAngle * 16.0 - uAge * 10.0) * cos(vAngle * 9.0 + uAge * 6.0);
  float cDist = (vRadialT - 0.62) * 4.2;
  float lDist = (vRadialT - 0.80) * 6.5;
  float crest = exp(-(cDist * cDist));
  float leadWhite = exp(-(lDist * lDist));
  float wakeFade = smoothstep(0.0, 0.32, vRadialT) * (1.0 - smoothstep(0.88, 1.0, vRadialT));

  vec3 sootCol = vec3(0.18, 0.12, 0.11);
  vec3 fireCol = mix(vec3(1.0, 0.40, 0.06), vec3(1.0, 0.94, 0.65), leadWhite);
  vec3 col = mix(sootCol, fireCol, clamp(crest * 1.25 + leadWhite * 0.9, 0.0, 1.0));
  col = mix(col, vec3(0.32, 0.20, 0.15), clamp(uAge * 0.65, 0.0, 0.65));

  float a = wakeFade * (0.45 + 0.55 * crest) * streak * uAlpha;
  if (a < 0.01) discard;
  fragColor = vec4(col, clamp(a, 0.0, 1.0));
}
`;

const BILLBOARD_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuad;

layout(location = 1) in vec4 iPosSize;     // xyz = world pos, w = size
layout(location = 2) in vec4 iColorAlpha;  // rgb = color, a = alpha
layout(location = 3) in vec4 iParams;      // x = rot, y = kind, z = lifeNorm, w = seed
layout(location = 4) in vec4 iVelStretch;  // xyz = world dir/vel, w = velocity stretch (0 = billboard)

uniform mat4 uVP;
uniform vec3 uCamRight;
uniform vec3 uCamUp;

out vec2 vUV;
out vec4 vColorAlpha;
out float vKind;
out float vLife;
out float vSeed;

void main() {
  float rot = iParams.x;
  float kind = iParams.y;
  float stretch = iVelStretch.w;

  vec3 offset;
  if (stretch > 0.01) {
    // Velocity-aligned elongated fire/spark streak (zero dotted beading on fast meteors)
    float vx = dot(iVelStretch.xyz, uCamRight);
    float vy = dot(iVelStretch.xyz, uCamUp);
    float vLen2 = vx * vx + vy * vy;
    vec2 dir2 = vLen2 > 0.0001 ? vec2(vx, vy) * inversesqrt(vLen2) : vec2(cos(rot), sin(rot));
    vec2 perp2 = vec2(-dir2.y, dir2.x);
    float lenScale = iPosSize.w * stretch;
    float widScale = iPosSize.w * (kind > 1.5 ? 0.34 : 0.72);
    offset = uCamRight * (dir2.x * aQuad.x * lenScale + perp2.x * aQuad.y * widScale)
           + uCamUp    * (dir2.y * aQuad.x * lenScale + perp2.y * aQuad.y * widScale);
  } else {
    float c = cos(rot), s = sin(rot);
    vec2 local = aQuad;
    if (kind > 1.5 && kind < 2.5) {
      // Elongated spark / ember streak
      local.x *= 1.85;
      local.y *= 0.28;
    }
    vec2 rotated = vec2(
      local.x * c - local.y * s,
      local.x * s + local.y * c
    ) * iPosSize.w;
    offset = uCamRight * rotated.x + uCamUp * rotated.y;
  }

  vec3 worldPos = iPosSize.xyz + offset;

  vUV = aQuad * 2.0; // -1..1
  vColorAlpha = iColorAlpha;
  vKind = kind;
  vLife = iParams.z;
  vSeed = iParams.w;

  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const BILLBOARD_FS = `#version 300 es
precision highp float;

in vec2 vUV;
in vec4 vColorAlpha;
in float vKind;
in float vLife;
in float vSeed;

out vec4 fragColor;

void main() {
  float d = length(vUV);
  if (d > 1.02) discard;

  float ang = atan(vUV.y, vUV.x);

  if (vKind > 2.5) {
    // Blinding halo / core flash billboard
    float glow = exp(-d * d * 4.4);
    float rDist = (d - 0.35) * 4.5;
    float ring = exp(-(rDist * rDist)) * 0.25;
    float a = clamp(glow + ring, 0.0, 1.0) * vColorAlpha.a;
    if (a < 0.01) discard;
    fragColor = vec4(vColorAlpha.rgb * (0.9 + glow * 0.65), a);
    return;
  }

  if (vKind > 1.5) {
    // Crisp glowing spark / ember streak
    float core = exp(-d * d * 5.2);
    float a = core * vColorAlpha.a;
    if (a < 0.01) discard;
    vec3 col = mix(vColorAlpha.rgb, vec3(1.0, 0.98, 0.85), core * 0.7);
    fragColor = vec4(col * 1.4, a);
    return;
  }

  if (vKind > 0.5) {
    // Stylized chunky billowing dark smoke puff
    float lobe = 0.80 + 0.14 * sin(ang * 5.0 + vSeed * 11.0) + 0.08 * cos(ang * 3.0 - vSeed * 7.0);
    float mask = 1.0 - smoothstep(lobe * 0.42, lobe, d);
    float topLight = clamp(vUV.y * 0.28 + 0.58, 0.25, 1.0);
    // Slight warm ember bounce on young smoke
    vec3 warmBounce = vec3(0.45, 0.18, 0.05) * pow(clamp(1.0 - vLife, 0.0, 1.0), 2.5) * clamp(-vUV.y + 0.35, 0.0, 1.0);
    vec3 col = vColorAlpha.rgb * topLight + warmBounce;
    float a = mask * vColorAlpha.a;
    if (a < 0.01) discard;
    fragColor = vec4(col, a);
    return;
  }

  // Roaring fire puff billboard (kind == 0)
  float lobe = 0.82 + 0.15 * sin(ang * 4.0 + vSeed * 9.0 + vLife * 5.0) + 0.08 * cos(ang * 7.0 - vSeed * 5.0);
  float mask = 1.0 - smoothstep(lobe * 0.15, lobe, d);
  float hotCore = clamp(1.0 - d * 1.15, 0.0, 1.0);
  vec3 col = mix(vColorAlpha.rgb, vec3(1.0, 0.96, 0.70), hotCore * hotCore * (0.85 - vLife * 0.55));
  float a = mask * vColorAlpha.a;
  if (a < 0.01) discard;
  fragColor = vec4(col * (1.05 + hotCore * 0.55), a);
}
`;

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------
export function createMeteorVfx(gl, meteorGeom) {
  if (!gl) {
    return {
      spawn() {},
      reset() {},
      update() {},
      render() {},
      getShake() { return 0; },
    };
  }

  const rng = makeRng(0x51a7c3d9);

  // Compile all programs
  const meteorProg = createProgram(gl, METEOR_VS, METEOR_FS, 'meteor');
  const debrisProg = createProgram(gl, DEBRIS_VS, DEBRIS_FS, 'debris');
  const fireballProg = createProgram(gl, FIREBALL_VS, FIREBALL_FS, 'fireball');
  const ringProg = createProgram(gl, RING_VS, RING_FS, 'ring');
  const billboardProg = createProgram(gl, BILLBOARD_VS, BILLBOARD_FS, 'billboard');

  // Uniform locations
  const uMeteor = meteorProg ? {
    vp: gl.getUniformLocation(meteorProg, 'uVP'),
    pos: gl.getUniformLocation(meteorProg, 'uPos'),
    scale: gl.getUniformLocation(meteorProg, 'uScale'),
    rot: gl.getUniformLocation(meteorProg, 'uRot'),
    velDir: gl.getUniformLocation(meteorProg, 'uVelDir'),
    sunDir: gl.getUniformLocation(meteorProg, 'uSunDir'),
    time: gl.getUniformLocation(meteorProg, 'uTime'),
    progress: gl.getUniformLocation(meteorProg, 'uProgress'),
  } : null;

  const uDebris = debrisProg ? {
    vp: gl.getUniformLocation(debrisProg, 'uVP'),
    sunDir: gl.getUniformLocation(debrisProg, 'uSunDir'),
  } : null;

  const uFireball = fireballProg ? {
    vp: gl.getUniformLocation(fireballProg, 'uVP'),
    center: gl.getUniformLocation(fireballProg, 'uCenter'),
    radius: gl.getUniformLocation(fireballProg, 'uRadius'),
    time: gl.getUniformLocation(fireballProg, 'uTime'),
    age: gl.getUniformLocation(fireballProg, 'uAge'),
    seed: gl.getUniformLocation(fireballProg, 'uSeed'),
    mode: gl.getUniformLocation(fireballProg, 'uMode'),
    alpha: gl.getUniformLocation(fireballProg, 'uAlpha'),
  } : null;

  const uRing = ringProg ? {
    vp: gl.getUniformLocation(ringProg, 'uVP'),
    center: gl.getUniformLocation(ringProg, 'uCenter'),
    radius: gl.getUniformLocation(ringProg, 'uRadius'),
    heightScale: gl.getUniformLocation(ringProg, 'uHeightScale'),
    age: gl.getUniformLocation(ringProg, 'uAge'),
    alpha: gl.getUniformLocation(ringProg, 'uAlpha'),
    mode: gl.getUniformLocation(ringProg, 'uMode'),
    time: gl.getUniformLocation(ringProg, 'uTime'),
  } : null;

  const uBill = billboardProg ? {
    vp: gl.getUniformLocation(billboardProg, 'uVP'),
    camRight: gl.getUniformLocation(billboardProg, 'uCamRight'),
    camUp: gl.getUniformLocation(billboardProg, 'uCamUp'),
  } : null;

  // Upload Meteor VAO
  const meteorData = normalizeMeteorGeom(meteorGeom);
  const meteorVAO = gl.createVertexArray();
  gl.bindVertexArray(meteorVAO);
  const uploadStaticAttr = (loc, data, size) => {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    return buf;
  };
  uploadStaticAttr(0, meteorData.positions, 3);
  uploadStaticAttr(1, meteorData.normals, 3);
  uploadStaticAttr(2, meteorData.colors, 3);
  uploadStaticAttr(3, meteorData.partIds, 1);
  gl.bindVertexArray(null);

  // Upload Debris Instanced VAO
  const debrisGeom = buildDebrisChunkGeom();
  const debrisVAO = gl.createVertexArray();
  gl.bindVertexArray(debrisVAO);
  uploadStaticAttr(0, debrisGeom.positions, 3);
  uploadStaticAttr(1, debrisGeom.normals, 3);
  uploadStaticAttr(2, debrisGeom.cracks, 1);

  const DEBRIS_STRIDE = 12; // 3 * vec4
  const debrisInstData = new Float32Array(MAX_DEBRIS * DEBRIS_STRIDE);
  const debrisInstBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, debrisInstBuf);
  gl.bufferData(gl.ARRAY_BUFFER, debrisInstData.byteLength, gl.DYNAMIC_DRAW);
  const strideBytes = DEBRIS_STRIDE * 4;
  for (let i = 0; i < 3; i++) {
    gl.enableVertexAttribArray(3 + i);
    gl.vertexAttribPointer(3 + i, 4, gl.FLOAT, false, strideBytes, i * 16);
    gl.vertexAttribDivisor(3 + i, 1);
  }
  gl.bindVertexArray(null);

  // Upload Fireball Sphere VAO
  const fireballGeom = buildFireballSphereGeom(14, 22);
  const fireballVAO = gl.createVertexArray();
  gl.bindVertexArray(fireballVAO);
  uploadStaticAttr(0, fireballGeom.positions, 3);
  uploadStaticAttr(1, fireballGeom.normals, 3);
  gl.bindVertexArray(null);

  // Upload Shockwave Ring VAO
  const ringGeom = buildShockwaveRingGeom(56);
  const ringVAO = gl.createVertexArray();
  gl.bindVertexArray(ringVAO);
  uploadStaticAttr(0, ringGeom.positions, 3);
  uploadStaticAttr(1, ringGeom.uvs, 2);
  gl.bindVertexArray(null);

  // Upload Scorch / Telegraph Disc VAO
  const discGeom = buildScorchDiscGeom(36);
  const discVAO = gl.createVertexArray();
  gl.bindVertexArray(discVAO);
  uploadStaticAttr(0, discGeom.positions, 3);
  uploadStaticAttr(1, discGeom.uvs, 2);
  gl.bindVertexArray(null);

  // Upload Billboard Instanced VAOs (one for smoke, one for fire)
  const quadVerts = new Float32Array([
    -0.5, -0.5,
     0.5, -0.5,
     0.5,  0.5,
    -0.5, -0.5,
     0.5,  0.5,
    -0.5,  0.5,
  ]);
  const quadBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);

  const BILL_STRIDE = 16; // 4 * vec4
  const makeBillPool = (capacity) => {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const instData = new Float32Array(capacity * BILL_STRIDE);
    const instBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, instData.byteLength, gl.DYNAMIC_DRAW);
    const bytes = BILL_STRIDE * 4;
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(1 + i);
      gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, bytes, i * 16);
      gl.vertexAttribDivisor(1 + i, 1);
    }
    gl.bindVertexArray(null);
    return { vao, instBuf, instData, capacity, particles: [], count: 0 };
  };

  const smokePool = makeBillPool(MAX_SMOKE);
  const firePool = makeBillPool(MAX_FIRE);

  // ---------------------------------------------------------------------------
  // Simulation State
  // ---------------------------------------------------------------------------
  const meteors = [];
  const fireballs = [];
  const shockwaves = [];
  const scorchMarks = [];
  const debris = [];

  let internalTime = 0;
  let shakeAmount = 0;

  function pushParticle(pool, p) {
    if (pool.particles.length >= pool.capacity) {
      // Drop oldest particle to keep pools bounded without stalling
      pool.particles.shift();
    }
    pool.particles.push(p);
  }

  function spawnSmoke(x, y, z, vx, vy, vz, sizeStart, sizeEnd, life, r, g, b, alpha, rot, spin, ax = 0, ay = 0, az = 0, stretch = 0) {
    pushParticle(smokePool, {
      x, y, z, vx, vy, vz,
      sizeStart, sizeEnd,
      age: 0, life,
      r, g, b, alpha,
      rot, spin,
      kind: 1.0,
      seed: rng(),
      ax, ay, az, stretch,
    });
  }

  function spawnFire(x, y, z, vx, vy, vz, sizeStart, sizeEnd, life, r, g, b, alpha, rot, spin, kind = 0.0, ax = 0, ay = 0, az = 0, stretch = 0) {
    pushParticle(firePool, {
      x, y, z, vx, vy, vz,
      sizeStart, sizeEnd,
      age: 0, life,
      r, g, b, alpha,
      rot, spin,
      kind,
      seed: rng(),
      ax, ay, az, stretch,
    });
  }

  function triggerImpact(m) {
    const { wx, wy, wz, onImpact } = m;

    // 1. Heavy camera shake
    shakeAmount = Math.min(2.4, Math.max(shakeAmount, 1.35) + (shakeAmount > 0.2 ? 0.35 : 0.0));

    // 2. Blinding white-gold fireball sphere (outer billowing shell + inner white-gold core)
    fireballs.push({
      wx, wy: wy + 0.55, wz,
      age: 0,
      life: 0.78,
      coreLife: 0.42,
      maxRadius: 5.8,
      coreMaxRadius: 4.1,
      seed: rng(),
    });

    // 3. Expanding 3D scorched shockwave ring + persistent cooling scorch crater decal
    shockwaves.push({
      wx, wy: wy + 0.06, wz,
      age: 0,
      life: 0.88,
      startRadius: 0.65,
      endRadius: 9.8,
      heightScale: 2.35,
    });

    scorchMarks.push({
      wx, wy: wy + 0.05, wz,
      age: 0,
      life: 3.2,
      radius: 4.8,
    });

    // 4. 40 tumbling 3D molten rock debris chunks in parabolic arcs with gravity
    for (let i = 0; i < DEBRIS_PER_IMPACT; i++) {
      if (debris.length >= MAX_DEBRIS) debris.shift();
      const angle = (i / DEBRIS_PER_IMPACT) * Math.PI * 2 + (rng() - 0.5) * 0.42;
      const horizSpeed = 3.2 + rng() * 11.8;
      const vy = 7.2 + rng() * 12.6;
      const radialOff = rng() * 0.75;
      debris.push({
        x: wx + Math.cos(angle) * radialOff,
        y: wy + 0.35 + rng() * 0.65,
        z: wz + Math.sin(angle) * radialOff,
        groundY: wy,
        vx: Math.cos(angle) * horizSpeed,
        vy,
        vz: Math.sin(angle) * horizSpeed,
        rx: rng() * Math.PI * 2,
        ry: rng() * Math.PI * 2,
        rz: rng() * Math.PI * 2,
        vrx: (rng() - 0.5) * 18.0,
        vry: (rng() - 0.5) * 18.0,
        vrz: (rng() - 0.5) * 18.0,
        scale: 0.16 + rng() * 0.30,
        heat: 0.82 + rng() * 0.35,
        age: 0,
        life: 1.75 + rng() * 1.15,
        bounces: 0,
        trailAcc: rng() * 0.05,
        seed: rng(),
      });
    }

    // 5. Impact blinding core flash billboard + fiery puff ring + spark burst + billowing dark dust/smoke
    spawnFire(wx, wy + 1.35, wz, 0, 1.2, 0, 2.2, 11.5, 0.34, 1.0, 0.96, 0.78, 1.0, 0, 0.5, 3.0);
    spawnFire(wx, wy + 1.1, wz, 0, 0.8, 0, 1.6, 8.2, 0.52, 1.0, 0.62, 0.16, 0.9, rng() * 6.28, 1.2, 3.0);

    for (let i = 0; i < 26; i++) {
      const a = rng() * Math.PI * 2;
      const spd = 2.8 + rng() * 11.5;
      const vy = 1.6 + rng() * 7.8;
      spawnFire(
        wx + Math.cos(a) * 0.55,
        wy + 0.5 + rng() * 0.8,
        wz + Math.sin(a) * 0.55,
        Math.cos(a) * spd, vy, Math.sin(a) * spd,
        1.1 + rng() * 0.9, 2.8 + rng() * 2.0,
        0.42 + rng() * 0.42,
        1.0, 0.48 + rng() * 0.34, 0.08 + rng() * 0.12,
        0.95,
        rng() * Math.PI * 2, (rng() - 0.5) * 4.5,
        0.0
      );
    }

    for (let i = 0; i < 30; i++) {
      const a = rng() * Math.PI * 2;
      const spd = 9.0 + rng() * 18.0;
      const vy = 5.0 + rng() * 12.0;
      const vx = Math.cos(a) * spd;
      const vz = Math.sin(a) * spd;
      spawnFire(
        wx + Math.cos(a) * 0.4,
        wy + 0.7 + rng() * 0.9,
        wz + Math.sin(a) * 0.4,
        vx, vy, vz,
        0.8 + rng() * 0.9, 0.25 + rng() * 0.25,
        0.35 + rng() * 0.48,
        1.0, 0.82 + rng() * 0.18, 0.35 + rng() * 0.25,
        1.0,
        a, (rng() - 0.5) * 3.0,
        2.0
      );
    }

    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2 + (rng() - 0.5) * 0.25;
      const spd = 4.2 + rng() * 8.6;
      const isDark = rng() < 0.7;
      const shade = isDark ? 0.16 + rng() * 0.10 : 0.28 + rng() * 0.10;
      spawnSmoke(
        wx + Math.cos(a) * 1.1,
        wy + 0.5 + rng() * 0.9,
        wz + Math.sin(a) * 1.1,
        Math.cos(a) * spd, 1.8 + rng() * 5.6, Math.sin(a) * spd,
        1.5 + rng() * 1.1, 4.2 + rng() * 2.4,
        1.05 + rng() * 0.85,
        shade, shade * 0.92, shade * 0.90,
        0.72 + rng() * 0.18,
        rng() * Math.PI * 2, (rng() - 0.5) * 2.4
      );
    }

    // 6. Invoke caller impact callback safely
    if (typeof onImpact === 'function') {
      try {
        onImpact();
      } catch (err) {
        console.error('[meteor-vfx] onImpact callback threw:', err);
      }
    }
  }

  function burstFromCrater(x, y, z, first) {
    shakeAmount = Math.max(shakeAmount, first ? 0.95 : 0.36);
    spawnFire(x, y + 1, z, 0, 5, 0, 2.4, first ? 9 : 5, 0.23,
      1, 0.78, 0.29, 1, 0, 0, 3);
    const count = first ? 20 : 8;
    for (let i = 0; i < count; i++) {
      const angle = (i + rng()) * Math.PI * 2 / count;
      const speed = 3 + rng() * 9;
      const vx = Math.cos(angle) * speed;
      const vz = Math.sin(angle) * speed;
      spawnFire(x, y + 0.5, z, vx, 8 + rng() * 16, vz, 1.6, 0.3, 0.32 + rng() * 0.32,
        1, 0.55 + rng() * 0.4, 0.12, 1, angle, 2, 2);
      if (i % 2 === 0) {
        spawnSmoke(x, y + 0.5, z, vx * 0.6, 4 + rng() * 5, vz * 0.6, 1.2, 4.5, 0.85,
          0.23, 0.18, 0.15, 0.65, angle, rng() - 0.5);
      }
    }
  }

  function spawn(wx, wy, wz, flightSec = 0.45, onImpact, origin = null, first = false) {
    const tx = Number.isFinite(wx) ? wx : 0;
    const ty = Number.isFinite(wy) ? wy : 0;
    const tz = Number.isFinite(wz) ? wz : 0;
    const dur = Number.isFinite(flightSec) ? flightSec : 0.45;

    const sx = origin ? origin.wx : tx + SPAWN_OFFSET[0];
    const sy = origin ? origin.wy : ty + SPAWN_OFFSET[1];
    const sz = origin ? origin.wz : tz + SPAWN_OFFSET[2];
    // Half gravity times flight time squared, giving ~19 units of lift at 0.9s.
    const arc = origin ? 96 * dur * dur : 0;
    const velDir = norm3(tx - sx, ty - sy + arc, tz - sz, 0.35, -0.88, 0.28);

    const meteor = {
      sx, sy, sz, arc,
      wx: tx, wy: ty, wz: tz,
      px: sx, py: sy, pz: sz,
      velDir,
      flightSec: Math.max(0.0, dur),
      t: 0,
      scale: 1.48,
      rx: rng() * Math.PI * 2,
      ry: rng() * Math.PI * 2,
      rz: rng() * Math.PI * 2,
      vrx: 5.5 + rng() * 4.5,
      vry: 6.2 + rng() * 5.0,
      vrz: 4.8 + rng() * 4.2,
      trailAcc: 0,
      onImpact,
    };

    if (dur <= 0) {
      triggerImpact(meteor);
      return;
    }

    if (origin) burstFromCrater(sx, sy, sz, first);
    meteors.push(meteor);
  }

  function reset() {
    meteors.length = fireballs.length = shockwaves.length = scorchMarks.length = debris.length = 0;
    smokePool.particles.length = firePool.particles.length = 0;
    smokePool.count = firePool.count = 0;
    shakeAmount = 0;
  }

  function updateBillPool(pool, dt, buoyancy, drag) {
    const list = pool.particles;
    let w = 0;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      p.age += dt;
      if (p.age >= p.life) continue;

      const damp = Math.exp(-drag * dt);
      p.vx *= damp;
      p.vy = p.vy * damp + buoyancy * dt;
      p.vz *= damp;

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.spin * dt;

      list[w++] = p;
    }
    list.length = w;

    // Pack into Float32Array
    const data = pool.instData;
    const count = Math.min(list.length, pool.capacity);
    pool.count = count;
    for (let i = 0; i < count; i++) {
      const p = list[i];
      const u = clamp(p.age / p.life, 0.0, 1.0);
      const size = p.sizeStart + (p.sizeEnd - p.sizeStart) * Math.pow(u, 0.65);
      // Fast fade-in, smooth fade-out
      const fadeIn = clamp(u / 0.12, 0.0, 1.0);
      const fadeOut = Math.pow(1.0 - u, p.kind > 0.5 && p.kind < 1.5 ? 1.45 : 1.75);
      const alpha = p.alpha * fadeIn * fadeOut;

      const o = i * BILL_STRIDE;
      data[o] = p.x;
      data[o + 1] = p.y;
      data[o + 2] = p.z;
      data[o + 3] = size;

      data[o + 4] = p.r;
      data[o + 5] = p.g;
      data[o + 6] = p.b;
      data[o + 7] = alpha;

      data[o + 8] = p.rot;
      data[o + 9] = p.kind;
      data[o + 10] = u;
      data[o + 11] = p.seed;

      data[o + 12] = p.ax;
      data[o + 13] = p.ay;
      data[o + 14] = p.az;
      data[o + 15] = p.stretch;
    }
  }

  function update(rawDt) {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    internalTime += dt;

    // Decay camera shake smoothly
    shakeAmount *= Math.exp(-5.4 * dt);
    if (shakeAmount < 0.002) shakeAmount = 0;

    // 1. Update flying meteors & emit roaring fire/smoke trail billboards
    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      const prevPx = m.px, prevPy = m.py, prevPz = m.pz;
      m.t += dt;

      if (m.t >= m.flightSec) {
        meteors.splice(i, 1);
        triggerImpact(m);
        continue;
      }

      const rawU = clamp(m.t / m.flightSec, 0.0, 1.0);
      // Keep sky meteors' accelerated dive. Bombs travel horizontally at
      // constant speed with a parabolic lift that vanishes at both ends.
      const u = m.arc ? rawU : rawU * (0.72 + 0.28 * rawU);
      m.px = m.sx + (m.wx - m.sx) * u;
      m.py = m.sy + (m.wy - m.sy) * u + m.arc * u * (1 - u);
      m.pz = m.sz + (m.wz - m.sz) * u;
      if (m.arc) {
        // Normalize d(position)/du in place for the nose glow and wake.
        const vx = m.wx - m.sx;
        const vy = m.wy - m.sy + m.arc * (1 - 2 * u);
        const vz = m.wz - m.sz;
        const speed = Math.hypot(vx, vy, vz);
        if (speed > 1e-6) {
          const invSpeed = 1 / speed;
          m.velDir[0] = vx * invSpeed;
          m.velDir[1] = vy * invSpeed;
          m.velDir[2] = vz * invSpeed;
        }
      }

      const spinBoost = 1.0 + rawU * 0.9;
      m.rx += m.vrx * spinBoost * dt;
      m.ry += m.vry * spinBoost * dt;
      m.rz += m.vrz * spinBoost * dt;

      // Subtle pre-impact rumble as the meteor roars overhead
      if (rawU > 0.55) {
        shakeAmount = Math.max(shakeAmount, (rawU - 0.55) * 0.45);
      }

      // Distance- + time-coupled trail emission with velocity-aligned fire streaks (no dotted beading)
      m.trailAcc += dt;
      const dx = m.px - prevPx;
      const dy = m.py - prevPy;
      const dz = m.pz - prevPz;
      const segLen = Math.hypot(dx, dy, dz);
      const emitStep = 0.005;
      const timeSteps = Math.floor(m.trailAcc / emitStep);
      const distSteps = Math.ceil(segLen / 0.45);
      const steps = Math.min(28, Math.max(timeSteps, distSteps));
      if (steps > 0) {
        m.trailAcc = Math.max(0, m.trailAcc - timeSteps * emitStep);
        for (let s = 0; s < steps; s++) {
          const f = (s + 0.5) / steps;
          const bx = prevPx + dx * f - m.velDir[0] * 0.7;
          const by = prevPy + dy * f - m.velDir[1] * 0.7;
          const bz = prevPz + dz * f - m.velDir[2] * 0.7;

          // Bright blazing velocity-aligned fire streak core
          spawnFire(
            bx + (rng() - 0.5) * 0.42,
            by + (rng() - 0.5) * 0.42,
            bz + (rng() - 0.5) * 0.42,
            -m.velDir[0] * (1.2 + rng() * 2.2) + (rng() - 0.5) * 1.4,
            -m.velDir[1] * (1.2 + rng() * 2.2) + (rng() - 0.5) * 1.4,
            -m.velDir[2] * (1.2 + rng() * 2.2) + (rng() - 0.5) * 1.4,
            1.6 + rng() * 0.9,
            3.3 + rng() * 1.7,
            0.28 + rng() * 0.22,
            1.0, 0.54 + rng() * 0.34, 0.10 + rng() * 0.14,
            0.94,
            rng() * Math.PI * 2, (rng() - 0.5) * 4.0,
            0.0,
            m.velDir[0], m.velDir[1], m.velDir[2], 2.15
          );

          // Dark billowing smoke puff slightly further back in wake
          if (s % 2 === 0 || rng() < 0.55) {
            const shade = 0.14 + rng() * 0.10;
            spawnSmoke(
              bx - m.velDir[0] * 1.5 + (rng() - 0.5) * 1.0,
              by - m.velDir[1] * 1.5 + (rng() - 0.5) * 1.0,
              bz - m.velDir[2] * 1.5 + (rng() - 0.5) * 1.0,
              (rng() - 0.5) * 2.0,
              0.8 + rng() * 2.4,
              (rng() - 0.5) * 2.0,
              1.5 + rng() * 0.9,
              4.4 + rng() * 2.4,
              0.82 + rng() * 0.68,
              shade, shade * 0.93, shade * 0.92,
              0.70 + rng() * 0.16,
              rng() * Math.PI * 2, (rng() - 0.5) * 2.5
            );
          }

          // Velocity-aligned glowing spark streaks peeling off the blazing rock
          if (rng() < 0.58) {
            const spAng = rng() * Math.PI * 2;
            const svx = -m.velDir[0] * (5 + rng() * 8) + Math.cos(spAng) * 4.0;
            const svy = -m.velDir[1] * (5 + rng() * 8) + (rng() - 0.3) * 3.5;
            const svz = -m.velDir[2] * (5 + rng() * 8) + Math.sin(spAng) * 4.0;
            spawnFire(
              bx + (rng() - 0.5) * 0.95,
              by + (rng() - 0.5) * 0.95,
              bz + (rng() - 0.5) * 0.95,
              svx, svy, svz,
              0.72 + rng() * 0.55,
              0.20,
              0.24 + rng() * 0.24,
              1.0, 0.84 + rng() * 0.16, 0.38,
              1.0,
              0.0, 0.0,
              2.0,
              svx, svy, svz, 3.1
            );
          }
        }
      }
    }

    // 2. Update impact fireballs
    for (let i = fireballs.length - 1; i >= 0; i--) {
      const fb = fireballs[i];
      fb.age += dt;
      if (fb.age >= fb.life) fireballs.splice(i, 1);
    }

    // 3. Update shockwave rings & scorch craters
    for (let i = shockwaves.length - 1; i >= 0; i--) {
      const sw = shockwaves[i];
      sw.age += dt;
      if (sw.age >= sw.life) shockwaves.splice(i, 1);
    }
    for (let i = scorchMarks.length - 1; i >= 0; i--) {
      const sm = scorchMarks[i];
      sm.age += dt;
      if (sm.age >= sm.life) scorchMarks.splice(i, 1);
    }

    // 4. Update 3D tumbling molten debris chunks
    let dw = 0;
    for (let i = 0; i < debris.length; i++) {
      const c = debris[i];
      c.age += dt;
      if (c.age >= c.life) continue;

      c.vy -= GRAVITY * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;

      c.rx += c.vrx * dt;
      c.ry += c.vry * dt;
      c.rz += c.vrz * dt;

      // Ground bounce with friction and spin damping
      const floorY = c.groundY + c.scale * 0.45;
      if (c.y < floorY) {
        c.y = floorY;
        if (Math.abs(c.vy) > 1.8 && c.bounces < 2) {
          c.vy = -c.vy * (0.34 + rng() * 0.12);
          c.vx *= 0.66;
          c.vz *= 0.66;
          c.vrx *= 0.72;
          c.vry *= 0.72;
          c.vrz *= 0.72;
          c.bounces++;
        } else {
          c.vy = 0;
          c.vx *= 0.78;
          c.vz *= 0.78;
          c.vrx *= 0.80;
          c.vry *= 0.80;
          c.vrz *= 0.80;
        }
      }

      // Cool down smoothly
      c.heat = Math.max(0.0, c.heat - dt * 0.46);

      // Shed little fire/smoke trail wisps while airborne & molten
      if (c.heat > 0.35 && c.y > floorY + 0.25) {
        c.trailAcc -= dt;
        if (c.trailAcc <= 0) {
          c.trailAcc = 0.045 + rng() * 0.04;
          spawnFire(
            c.x, c.y, c.z,
            (rng() - 0.5) * 0.8, 0.8 + rng() * 1.2, (rng() - 0.5) * 0.8,
            c.scale * 2.1, c.scale * 0.6,
            0.22 + rng() * 0.14,
            1.0, 0.56, 0.10, 0.82,
            rng() * 6.28, 1.5, 0.0
          );
          if (rng() < 0.55) {
            const s = 0.22 + rng() * 0.10;
            spawnSmoke(
              c.x, c.y, c.z,
              (rng() - 0.5) * 0.8, 1.4 + rng() * 1.2, (rng() - 0.5) * 0.8,
              c.scale * 2.0, c.scale * 4.5,
              0.55 + rng() * 0.35,
              s, s * 0.92, s * 0.90, 0.42,
              rng() * 6.28, (rng() - 0.5) * 2.0
            );
          }
        }
      }

      debris[dw++] = c;
    }
    debris.length = dw;

    // Pack debris instance buffer
    const dCount = Math.min(debris.length, MAX_DEBRIS);
    for (let i = 0; i < dCount; i++) {
      const c = debris[i];
      const u = clamp(c.age / c.life, 0.0, 1.0);
      const shrink = u > 0.72 ? 1.0 - (u - 0.72) / 0.28 : 1.0;
      const o = i * DEBRIS_STRIDE;
      debrisInstData[o] = c.x;
      debrisInstData[o + 1] = c.y;
      debrisInstData[o + 2] = c.z;
      debrisInstData[o + 3] = c.scale * Math.max(0.0, shrink);

      debrisInstData[o + 4] = c.rx;
      debrisInstData[o + 5] = c.ry;
      debrisInstData[o + 6] = c.rz;
      debrisInstData[o + 7] = c.heat;

      debrisInstData[o + 8] = c.seed;
      debrisInstData[o + 9] = u;
      debrisInstData[o + 10] = 0;
      debrisInstData[o + 11] = 0;
    }

    // 5. Update billboard particle pools
    updateBillPool(smokePool, dt, 2.6, 1.75);
    updateBillPool(firePool, dt, 1.9, 2.25);
  }

  function render(vp, camRight, camUp, timeSec) {
    if (!vp || vp.length < 16) return;
    if (
      meteors.length === 0 &&
      fireballs.length === 0 &&
      shockwaves.length === 0 &&
      scorchMarks.length === 0 &&
      debris.length === 0 &&
      smokePool.count === 0 &&
      firePool.count === 0
    ) {
      return;
    }

    const t = Number.isFinite(timeSec) ? timeSec : internalTime;
    const right = readVec3(camRight, 1, 0, 0);
    const up = readVec3(camUp, 0, 1, 0);

    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    // -----------------------------------------------------------------------
    // 1. Opaque Pass: Spinning 3D Blazing Meteors
    // -----------------------------------------------------------------------
    if (meteors.length > 0 && meteorProg) {
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.useProgram(meteorProg);
      gl.uniformMatrix4fv(uMeteor.vp, false, vp);
      gl.uniform3f(uMeteor.sunDir, SUN_DIR[0], SUN_DIR[1], SUN_DIR[2]);
      gl.uniform1f(uMeteor.time, t);

      gl.bindVertexArray(meteorVAO);
      for (let i = 0; i < meteors.length; i++) {
        const m = meteors[i];
        const prog = clamp(m.t / Math.max(0.001, m.flightSec), 0.0, 1.0);
        const pulseScale = m.scale * (1.0 + 0.06 * Math.sin(t * 28.0 + i * 2.1));
        gl.uniform3f(uMeteor.pos, m.px, m.py, m.pz);
        gl.uniform1f(uMeteor.scale, pulseScale);
        gl.uniform3f(uMeteor.rot, m.rx, m.ry, m.rz);
        gl.uniform3f(uMeteor.velDir, m.velDir[0], m.velDir[1], m.velDir[2]);
        gl.uniform1f(uMeteor.progress, prog);
        gl.drawArrays(gl.TRIANGLES, 0, meteorData.vertexCount);
      }
    }

    // -----------------------------------------------------------------------
    // 2. Opaque Pass: Instanced 3D Tumbling Molten Debris Chunks
    // -----------------------------------------------------------------------
    if (debris.length > 0 && debrisProg) {
      const count = Math.min(debris.length, MAX_DEBRIS);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.useProgram(debrisProg);
      gl.uniformMatrix4fv(uDebris.vp, false, vp);
      gl.uniform3f(uDebris.sunDir, SUN_DIR[0], SUN_DIR[1], SUN_DIR[2]);

      gl.bindVertexArray(debrisVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, debrisInstBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, debrisInstData.subarray(0, count * DEBRIS_STRIDE));
      gl.drawArraysInstanced(gl.TRIANGLES, 0, debrisGeom.vertexCount, count);
    }

    // -----------------------------------------------------------------------
    // 3. Alpha Pass: Telegraph Rings, Scorch Craters & 3D Shockwave Rings
    // -----------------------------------------------------------------------
    if (ringProg && (meteors.length > 0 || scorchMarks.length > 0 || shockwaves.length > 0)) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.useProgram(ringProg);
      gl.uniformMatrix4fv(uRing.vp, false, vp);
      gl.uniform1f(uRing.time, t);

      // Flight target telegraphs + persistent scorch decals
      if (meteors.length > 0 || scorchMarks.length > 0) {
        gl.bindVertexArray(discVAO);

        for (let i = 0; i < meteors.length; i++) {
          const m = meteors[i];
          const u = clamp(m.t / Math.max(0.001, m.flightSec), 0.0, 1.0);
          const radius = 3.8 - 2.3 * u;
          gl.uniform3f(uRing.center, m.wx, m.wy + 0.09, m.wz);
          gl.uniform1f(uRing.radius, radius);
          gl.uniform1f(uRing.heightScale, 1.0);
          gl.uniform1f(uRing.age, u);
          gl.uniform1f(uRing.alpha, 0.9);
          gl.uniform1f(uRing.mode, 2.0);
          gl.drawArrays(gl.TRIANGLES, 0, discGeom.vertexCount);
        }

        for (let i = 0; i < scorchMarks.length; i++) {
          const sm = scorchMarks[i];
          const u = clamp(sm.age / sm.life, 0.0, 1.0);
          const fade = Math.pow(1.0 - u, 1.3);
          gl.uniform3f(uRing.center, sm.wx, sm.wy, sm.wz);
          gl.uniform1f(uRing.radius, sm.radius);
          gl.uniform1f(uRing.heightScale, 1.0);
          gl.uniform1f(uRing.age, u);
          gl.uniform1f(uRing.alpha, fade);
          gl.uniform1f(uRing.mode, 1.0);
          gl.drawArrays(gl.TRIANGLES, 0, discGeom.vertexCount);
        }
      }

      // Expanding 3D scorched shockwave rings
      if (shockwaves.length > 0) {
        gl.bindVertexArray(ringVAO);
        for (let i = 0; i < shockwaves.length; i++) {
          const sw = shockwaves[i];
          const u = clamp(sw.age / sw.life, 0.0, 1.0);
          const easeOut = 1.0 - Math.pow(1.0 - u, 3.0);
          const radius = sw.startRadius + (sw.endRadius - sw.startRadius) * easeOut;
          const heightScale = sw.heightScale * (1.0 - u * 0.65);
          const alpha = Math.pow(1.0 - u, 1.55);
          gl.uniform3f(uRing.center, sw.wx, sw.wy, sw.wz);
          gl.uniform1f(uRing.radius, radius);
          gl.uniform1f(uRing.heightScale, heightScale);
          gl.uniform1f(uRing.age, u);
          gl.uniform1f(uRing.alpha, alpha);
          gl.uniform1f(uRing.mode, 0.0);
          gl.drawArrays(gl.TRIANGLES, 0, ringGeom.vertexCount);
        }
      }
    }

    // -----------------------------------------------------------------------
    // 4. Alpha Pass: Dark Billowing Smoke & Dust Billboards
    // -----------------------------------------------------------------------
    if (smokePool.count > 0 && billboardProg) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.useProgram(billboardProg);
      gl.uniformMatrix4fv(uBill.vp, false, vp);
      gl.uniform3f(uBill.camRight, right[0], right[1], right[2]);
      gl.uniform3f(uBill.camUp, up[0], up[1], up[2]);

      gl.bindVertexArray(smokePool.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, smokePool.instBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, smokePool.instData.subarray(0, smokePool.count * BILL_STRIDE));
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, smokePool.count);
    }

    // -----------------------------------------------------------------------
    // 5. Impact Fireball Spheres (outer billowing shell + blinding core)
    // -----------------------------------------------------------------------
    if (fireballs.length > 0 && fireballProg) {
      gl.useProgram(fireballProg);
      gl.uniformMatrix4fv(uFireball.vp, false, vp);
      gl.uniform1f(uFireball.time, t);
      gl.depthMask(false);
      gl.bindVertexArray(fireballVAO);

      // Outer rolling fireball shell (alpha blend)
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (let i = 0; i < fireballs.length; i++) {
        const fb = fireballs[i];
        const u = clamp(fb.age / fb.life, 0.0, 1.0);
        const easeOut = 1.0 - Math.pow(1.0 - u, 3.2);
        const radius = 0.55 + fb.maxRadius * easeOut;
        const alpha = Math.pow(1.0 - u, 1.45) * 0.92;
        gl.uniform3f(uFireball.center, fb.wx, fb.wy, fb.wz);
        gl.uniform1f(uFireball.radius, radius);
        gl.uniform1f(uFireball.age, u);
        gl.uniform1f(uFireball.seed, fb.seed);
        gl.uniform1f(uFireball.mode, 0.0);
        gl.uniform1f(uFireball.alpha, alpha);
        gl.drawArrays(gl.TRIANGLES, 0, fireballGeom.vertexCount);
      }

      // Inner blinding white-gold flash core (additive blend)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      for (let i = 0; i < fireballs.length; i++) {
        const fb = fireballs[i];
        if (fb.age >= fb.coreLife) continue;
        const u = clamp(fb.age / fb.coreLife, 0.0, 1.0);
        const easeOut = 1.0 - Math.pow(1.0 - u, 4.0);
        const radius = 0.4 + fb.coreMaxRadius * easeOut;
        const alpha = Math.pow(1.0 - u, 1.7);
        gl.uniform3f(uFireball.center, fb.wx, fb.wy + 0.12, fb.wz);
        gl.uniform1f(uFireball.radius, radius);
        gl.uniform1f(uFireball.age, u);
        gl.uniform1f(uFireball.seed, fb.seed + 1.7);
        gl.uniform1f(uFireball.mode, 1.0);
        gl.uniform1f(uFireball.alpha, alpha);
        gl.drawArrays(gl.TRIANGLES, 0, fireballGeom.vertexCount);
      }
    }

    // -----------------------------------------------------------------------
    // 6. Additive Pass: Glowing Fire, Plasma Halo & Spark Billboards
    // -----------------------------------------------------------------------
    if ((firePool.count > 0 || meteors.length > 0) && billboardProg) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.depthMask(false);
      gl.useProgram(billboardProg);
      gl.uniformMatrix4fv(uBill.vp, false, vp);
      gl.uniform3f(uBill.camRight, right[0], right[1], right[2]);
      gl.uniform3f(uBill.camUp, up[0], up[1], up[2]);

      let total = firePool.count;
      // Append transient meteor plasma nose-glow halos without storing them
      if (meteors.length > 0 && total < firePool.capacity) {
        const data = firePool.instData;
        for (let i = 0; i < meteors.length && total < firePool.capacity; i++) {
          const m = meteors[i];
          const u = clamp(m.t / Math.max(0.001, m.flightSec), 0.0, 1.0);
          const o = total * BILL_STRIDE;
          data[o] = m.px + m.velDir[0] * 0.25;
          data[o + 1] = m.py + m.velDir[1] * 0.25;
          data[o + 2] = m.pz + m.velDir[2] * 0.25;
          data[o + 3] = 5.4 + 1.8 * u + Math.sin(t * 32.0 + i) * 0.4;
          data[o + 4] = 1.0;
          data[o + 5] = 0.72;
          data[o + 6] = 0.24;
          data[o + 7] = 0.85;
          data[o + 8] = 0.0;
          data[o + 9] = 3.0;
          data[o + 10] = 0.0;
          data[o + 11] = i * 0.37;
          data[o + 12] = 0.0;
          data[o + 13] = 0.0;
          data[o + 14] = 0.0;
          data[o + 15] = 0.0;
          total++;
        }
      }

      if (total > 0) {
        gl.bindVertexArray(firePool.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, firePool.instBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, firePool.instData.subarray(0, total * BILL_STRIDE));
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, total);
      }
    }

    // Leave clean WebGL2 state without synchronous GPU queries
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
  }

  function warm(vp, camRight, camUp) {
    if (!vp) return;
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    if (meteorProg) {
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.useProgram(meteorProg);
      gl.uniformMatrix4fv(uMeteor.vp, false, vp);
      gl.uniform3f(uMeteor.sunDir, SUN_DIR[0], SUN_DIR[1], SUN_DIR[2]);
      gl.uniform1f(uMeteor.time, 0);
      gl.uniform3f(uMeteor.pos, 0, 10, 0);
      gl.uniform1f(uMeteor.scale, 0.1);
      gl.uniform3f(uMeteor.rot, 0, 0, 0);
      gl.uniform3f(uMeteor.velDir, 0, -1, 0);
      gl.uniform1f(uMeteor.progress, 0.5);
      gl.bindVertexArray(meteorVAO);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    if (debrisProg) {
      gl.useProgram(debrisProg);
      gl.uniformMatrix4fv(uDebris.vp, false, vp);
      gl.uniform3f(uDebris.sunDir, SUN_DIR[0], SUN_DIR[1], SUN_DIR[2]);
      gl.bindVertexArray(debrisVAO);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, 1);
    }
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    if (ringProg) {
      gl.useProgram(ringProg);
      gl.uniformMatrix4fv(uRing.vp, false, vp);
      gl.uniform1f(uRing.time, 0);
      gl.uniform3f(uRing.center, 0, 10, 0);
      gl.uniform1f(uRing.radius, 1);
      gl.uniform1f(uRing.heightScale, 1);
      gl.uniform1f(uRing.age, 0.2);
      gl.uniform1f(uRing.alpha, 0.5);
      gl.uniform1f(uRing.mode, 0);
      gl.bindVertexArray(ringVAO);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    if (fireballProg) {
      gl.useProgram(fireballProg);
      gl.uniformMatrix4fv(uFireball.vp, false, vp);
      gl.uniform1f(uFireball.time, 0);
      gl.uniform3f(uFireball.center, 0, 10, 0);
      gl.uniform1f(uFireball.radius, 1);
      gl.uniform1f(uFireball.age, 0.2);
      gl.uniform1f(uFireball.seed, 0.5);
      gl.uniform1f(uFireball.alpha, 0.5);
      gl.bindVertexArray(fireballVAO);
      gl.uniform1f(uFireball.mode, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.uniform1f(uFireball.mode, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    if (billboardProg) {
      gl.useProgram(billboardProg);
      gl.uniformMatrix4fv(uBill.vp, false, vp);
      gl.uniform3f(uBill.camRight, camRight[0], camRight[1], camRight[2]);
      gl.uniform3f(uBill.camUp, camUp[0], camUp[1], camUp[2]);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(smokePool.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 1);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.bindVertexArray(firePool.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 1);
    }
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  function getShake() {
    return shakeAmount;
  }

  return {
    spawn,
    reset,
    update,
    render,
    warm,
    getShake,
  };
}

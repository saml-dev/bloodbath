/**
 * 3D Erupting Ice Spires & Blizzard Flurry VFX (Pure WebGL2, zero dependencies).
 *
 * Exports:
 *   createFreezeVfx(gl, iceGeom) -> { trigger(wx, wy, wz), update(dt), render(vp, camRight, camUp, timeSec) }
 */

const MAX_ZONES = 48;
const MIN_SPIRES = 14;
const MAX_SPIRES = 18;
const MAX_TOTAL_SPIRES = MAX_ZONES * MAX_SPIRES;

const FLAKES_PER_ZONE = 60;
const MAX_TOTAL_FLAKES = MAX_ZONES * FLAKES_PER_ZONE;

const ERUPT_DURATION = 0.25;
const HOLD_DURATION = 4.0;
const MELT_DURATION = 0.9;
const TOTAL_DURATION = ERUPT_DURATION + HOLD_DURATION + MELT_DURATION;

const SPIRE_FLOATS = 12; // pos(3), scaleXZ, scaleY, yaw, tiltAngle, tiltDir, alpha, frostFlash, phase, _pad
const FLAKE_FLOATS = 8;  // pos(3), size, spin, alpha, brightness, seed
const RING_FLOATS = 8;   // pos(3), radius, alpha, flash, age, seed

const SPIRE_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 aColor;
layout(location = 3) in float aPartId;

// Per-instance attributes
layout(location = 4) in vec3 iPos;
layout(location = 5) in vec4 iTransform; // x=scaleXZ, y=scaleY, z=yaw, w=tiltAngle
layout(location = 6) in vec4 iMeta;      // x=tiltDir, y=alpha, z=frostFlash, w=phase

uniform mat4 uVP;

out vec3 vWorldPos;
out vec3 vNormal;
out vec3 vColor;
out float vPartId;
out float vLocalY;
out float vAlpha;
out float vFlash;
out float vPhase;

vec3 rotateY(vec3 v, float a) {
  float s = sin(a);
  float c = cos(a);
  return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}

vec3 rotateAxis(vec3 v, vec3 axis, float a) {
  float s = sin(a);
  float c = cos(a);
  return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
}

void main() {
  float scaleXZ = iTransform.x;
  float scaleY = iTransform.y;
  float yaw = iTransform.z;
  float tiltAngle = iTransform.w;
  float tiltDir = iMeta.x;

  vec3 p = vec3(aPos.x * scaleXZ, aPos.y * scaleY, aPos.z * scaleXZ);
  vec3 n = normalize(vec3(
    aNorm.x / max(scaleXZ, 0.001),
    aNorm.y / max(scaleY, 0.001),
    aNorm.z / max(scaleXZ, 0.001)
  ));

  p = rotateY(p, yaw);
  n = rotateY(n, yaw);

  vec3 tiltAxis = vec3(-sin(tiltDir), 0.0, cos(tiltDir));
  p = rotateAxis(p, tiltAxis, tiltAngle);
  n = normalize(rotateAxis(n, tiltAxis, tiltAngle));

  vec3 worldPos = iPos + p;
  vWorldPos = worldPos;
  vNormal = n;
  vColor = aColor;
  vPartId = aPartId;
  vLocalY = aPos.y;
  vAlpha = iMeta.y;
  vFlash = iMeta.z;
  vPhase = iMeta.w;

  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const SPIRE_FRAG = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNormal;
in vec3 vColor;
in float vPartId;
in float vLocalY;
in float vAlpha;
in float vFlash;
in float vPhase;

uniform vec3 uViewDir; // unit vector pointing toward camera
uniform float uTime;

out vec4 fragColor;

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

void main() {
  if (vAlpha <= 0.005) discard;

  vec3 N = normalize(vNormal);
  vec3 V = normalize(uViewDir);
  vec3 L = normalize(vec3(0.55, 0.85, 0.42));
  vec3 H = normalize(L + V);

  float ndl = max(dot(N, L), 0.0);
  float hemi = N.y * 0.5 + 0.5;
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.4);
  float spec = pow(max(dot(N, H), 0.0), 28.0);

  // Glacial gradient: deep cyan-blue base to crisp sunlit white-cyan tips
  float h = clamp(vLocalY / 2.4, 0.0, 1.0);
  vec3 deepIce = vec3(0.24, 0.64, 0.96);
  vec3 brightIce = vec3(0.84, 0.96, 1.0);
  vec3 baseCol = mix(vColor, mix(deepIce, brightIce, h * 0.82 + 0.18), 0.72);

  // Warm key + cool sky hemisphere fill + crisp rim
  vec3 lit = baseCol * (vec3(0.46, 0.62, 0.82) * mix(0.62, 1.05, hemi) + vec3(1.05, 0.99, 0.94) * ndl * 0.85);
  lit += vec3(0.68, 0.92, 1.0) * fresnel * 0.62;
  lit += vec3(1.0, 1.0, 1.0) * spec * 0.92;

  // Shimmering crystalline glint sweep across facets during hold
  float cellNoise = hash13(floor(vWorldPos * 3.8));
  float shimmerWave = sin(uTime * 5.2 + vPhase * 6.28318 + vWorldPos.y * 2.4 + vWorldPos.x * 1.1);
  float sparkle = pow(max(0.0, shimmerWave * 0.5 + 0.5), 14.0) * (0.45 + 0.55 * cellNoise);
  lit += vec3(0.75, 0.95, 1.0) * sparkle * 0.78;

  // Subtle internal frost core glow + eruption flash
  float baseGlow = (1.0 - smoothstep(0.0, 1.35, vLocalY)) * 0.28;
  float partGlow = vPartId > 7.5 ? 0.35 : 0.0;
  lit += vec3(0.32, 0.78, 1.0) * (baseGlow + partGlow);
  lit += vec3(0.85, 0.97, 1.0) * vFlash * 0.65;

  float outAlpha = clamp(vAlpha * (0.86 + fresnel * 0.14), 0.0, 1.0);
  fragColor = vec4(lit, outAlpha);
}
`;

const FLAKE_VERT = `#version 300 es
precision highp float;

// Quad corner in [-1, 1]
layout(location = 0) in vec2 aCorner;

// Per-instance attributes
layout(location = 1) in vec3 iPos;
layout(location = 2) in vec4 iProps; // x=size, y=spin, z=alpha, w=brightness

uniform mat4 uVP;
uniform vec3 uCamRight;
uniform vec3 uCamUp;

out vec2 vUV;
out float vAlpha;
out float vBright;

void main() {
  float s = sin(iProps.y);
  float c = cos(iProps.y);
  vec2 rc = vec2(aCorner.x * c - aCorner.y * s, aCorner.x * s + aCorner.y * c);

  vec3 worldPos = iPos + (uCamRight * rc.x + uCamUp * rc.y) * iProps.x;
  vUV = aCorner;
  vAlpha = iProps.z;
  vBright = iProps.w;
  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const FLAKE_FRAG = `#version 300 es
precision highp float;

in vec2 vUV;
in float vAlpha;
in float vBright;

out vec4 fragColor;

void main() {
  float r = length(vUV);
  if (r > 1.0) discard;

  // Crisp 6-pointed snowflake star + soft icy core
  float a = atan(vUV.y, vUV.x);
  float star = pow(abs(cos(a * 3.0)), 6.0);
  float arm = smoothstep(1.0, 0.08, r / (0.36 + 0.64 * star));
  float core = exp(-r * r * 7.5);
  float halo = exp(-r * r * 2.8) * 0.35;

  float shape = clamp(arm * 0.72 + core * 0.85 + halo, 0.0, 1.0);
  float alpha = shape * vAlpha;
  if (alpha < 0.01) discard;

  vec3 col = mix(vec3(0.68, 0.90, 1.0), vec3(1.0, 1.0, 1.0), core) * (0.9 + 0.45 * vBright);
  fragColor = vec4(col * alpha, alpha);
}
`;

const RING_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner; // [-1, 1] in XZ plane

layout(location = 1) in vec3 iPos;
layout(location = 2) in vec4 iProps; // x=radius, y=alpha, z=flash, w=age
layout(location = 3) in float iSeed;

uniform mat4 uVP;

out vec2 vUV;
out float vAlpha;
out float vFlash;
out float vAge;
out float vSeed;

void main() {
  vec3 worldPos = iPos + vec3(aCorner.x * iProps.x, 0.0, aCorner.y * iProps.x);
  vUV = aCorner;
  vAlpha = iProps.y;
  vFlash = iProps.z;
  vAge = iProps.w;
  vSeed = iSeed;
  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const RING_FRAG = `#version 300 es
precision highp float;

in vec2 vUV;
in float vAlpha;
in float vFlash;
in float vAge;
in float vSeed;

uniform float uTime;

out vec4 fragColor;

void main() {
  float r = length(vUV);
  if (r > 1.0) discard;

  float angle = atan(vUV.y, vUV.x);

  // Inner frosted ice patch with subtle radial crystal striations
  float spokes = 0.5 + 0.5 * cos(angle * 12.0 + vSeed * 6.28318);
  float hexWave = 0.5 + 0.5 * cos(angle * 6.0 - uTime * 0.45 + r * 8.0);
  float innerFrost = smoothstep(0.95, 0.15, r) * (0.14 + 0.08 * spokes);

  // Crisp glowing outer frost ring border
  float outerRing = smoothstep(0.11, 0.0, abs(r - 0.86));
  float innerRing = smoothstep(0.06, 0.0, abs(r - 0.62)) * (0.45 + 0.55 * hexWave);

  // Fast expanding shockwave crest on eruption
  float waveT = clamp(vAge / 0.55, 0.0, 1.0);
  float shockR = mix(0.12, 0.98, 1.0 - pow(1.0 - waveT, 3.0));
  float shock = smoothstep(0.09, 0.0, abs(r - shockR)) * (1.0 - waveT);

  float shimmer = 0.85 + 0.15 * sin(uTime * 4.2 + angle * 4.0 + vSeed * 12.0);
  float intensity = clamp(innerFrost + outerRing * 0.95 * shimmer + innerRing * 0.42 + shock * 1.15, 0.0, 1.0);
  float edgeFade = smoothstep(1.0, 0.9, r);
  float alpha = intensity * edgeFade * vAlpha;
  if (alpha < 0.008) discard;

  vec3 deepCyan = vec3(0.22, 0.68, 1.0);
  vec3 icyWhite = vec3(0.86, 0.97, 1.0);
  float highlight = clamp(outerRing * 0.8 + shock + vFlash * 0.5, 0.0, 1.0);
  vec3 col = mix(deepCyan, icyWhite, highlight);

  fragColor = vec4(col * alpha, alpha);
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
    console.error('[freeze-vfx] Shader compile failed:', info);
    return null;
  }
  return shader;
}

function createProgram(gl, vertSrc, fragSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog) || 'Unknown program link error';
    gl.deleteProgram(prog);
    console.error('[freeze-vfx] Program link failed:', info);
    return null;
  }
  return prog;
}

function easeOutBack(t) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = t - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Lightweight fallback crystal cluster if iceGeom is missing or invalid
function createFallbackIceGeom() {
  const positions = [];
  const normals = [];
  const colors = [];
  const partIds = [];

  function addTri(ax, ay, az, bx, by, bz, cx, cy, cz, cr, cg, cb) {
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    colors.push(cr, cg, cb, cr, cg, cb, cr, cg, cb);
    partIds.push(0, 0, 0);
  }

  const sides = 5;
  const r = 0.42;
  const h = 2.1;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const x0 = Math.cos(a0) * r, z0 = Math.sin(a0) * r;
    const x1 = Math.cos(a1) * r, z1 = Math.sin(a1) * r;
    const shade = 0.72 + 0.2 * (i % 2);
    addTri(x0, 0, z0, x1, 0, z1, 0, h, 0, 0.55 * shade, 0.88 * shade, 1.0);
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    partIds: new Float32Array(partIds),
    vertexCount: positions.length / 3,
  };
}

function normalizeIceGeom(iceGeom) {
  if (
    !iceGeom ||
    !iceGeom.positions ||
    !(iceGeom.positions.length >= 9)
  ) {
    return createFallbackIceGeom();
  }

  const positions = iceGeom.positions instanceof Float32Array
    ? iceGeom.positions
    : new Float32Array(iceGeom.positions);
  const vertexCount = Math.floor(
    Number.isFinite(iceGeom.vertexCount) && iceGeom.vertexCount > 0
      ? Math.min(iceGeom.vertexCount, positions.length / 3)
      : positions.length / 3
  );

  let normals;
  if (iceGeom.normals && iceGeom.normals.length >= vertexCount * 3) {
    normals = iceGeom.normals instanceof Float32Array
      ? iceGeom.normals
      : new Float32Array(iceGeom.normals);
  } else {
    normals = new Float32Array(vertexCount * 3);
    for (let i = 0; i < vertexCount; i += 3) {
      const o = i * 3;
      const ax = positions[o], ay = positions[o + 1], az = positions[o + 2];
      const ux = positions[o + 3] - ax, uy = positions[o + 4] - ay, uz = positions[o + 5] - az;
      const vx = positions[o + 6] - ax, vy = positions[o + 7] - ay, vz = positions[o + 8] - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      for (let k = 0; k < 3; k++) {
        normals[o + k * 3] = nx;
        normals[o + k * 3 + 1] = ny;
        normals[o + k * 3 + 2] = nz;
      }
    }
  }

  let colors;
  if (iceGeom.colors && iceGeom.colors.length >= vertexCount * 3) {
    colors = iceGeom.colors instanceof Float32Array
      ? iceGeom.colors
      : new Float32Array(iceGeom.colors);
  } else {
    colors = new Float32Array(vertexCount * 3);
    for (let i = 0; i < vertexCount; i++) {
      colors[i * 3] = 0.62;
      colors[i * 3 + 1] = 0.9;
      colors[i * 3 + 2] = 1.0;
    }
  }

  let partIds;
  if (iceGeom.partIds && iceGeom.partIds.length >= vertexCount) {
    partIds = iceGeom.partIds instanceof Float32Array
      ? iceGeom.partIds
      : new Float32Array(iceGeom.partIds);
  } else {
    partIds = new Float32Array(vertexCount);
  }

  return { positions, normals, colors, partIds, vertexCount };
}

function makeZone() {
  const spires = [];
  for (let i = 0; i < MAX_SPIRES; i++) {
    spires.push({
      ox: 0, oz: 0,
      scaleXZ: 1, scaleY: 1,
      yaw: 0, tiltAngle: 0, tiltDir: 0,
      delay: 0, phase: 0, sinkOffset: 0.16,
    });
  }

  const flakes = [];
  for (let i = 0; i < FLAKES_PER_ZONE; i++) {
    flakes.push({
      baseRadius: 1,
      angle: 0,
      angularSpeed: 1,
      baseHeight: 1,
      fallSpeed: 0.5,
      bobAmp: 0.25,
      bobFreq: 1.5,
      size: 0.18,
      spin: 0,
      spinSpeed: 2,
      brightness: 0.8,
      seed: 0,
    });
  }

  return {
    active: false,
    age: 0,
    wx: 0,
    wy: 0,
    wz: 0,
    seed: 0,
    spireCount: 16,
    spires,
    flakes,
  };
}

export function createFreezeVfx(gl, iceGeom) {
  const noop = {
    trigger() {},
    update() {},
    render() {},
  };

  if (!gl) {
    return noop;
  }

  const geom = normalizeIceGeom(iceGeom);
  const spireProg = createProgram(gl, SPIRE_VERT, SPIRE_FRAG);
  const flakeProg = createProgram(gl, FLAKE_VERT, FLAKE_FRAG);
  const ringProg = createProgram(gl, RING_VERT, RING_FRAG);

  if (!spireProg || !flakeProg || !ringProg) {
    return noop;
  }

  // Uniform locations
  const spireLoc = {
    uVP: gl.getUniformLocation(spireProg, 'uVP'),
    uViewDir: gl.getUniformLocation(spireProg, 'uViewDir'),
    uTime: gl.getUniformLocation(spireProg, 'uTime'),
  };
  const flakeLoc = {
    uVP: gl.getUniformLocation(flakeProg, 'uVP'),
    uCamRight: gl.getUniformLocation(flakeProg, 'uCamRight'),
    uCamUp: gl.getUniformLocation(flakeProg, 'uCamUp'),
  };
  const ringLoc = {
    uVP: gl.getUniformLocation(ringProg, 'uVP'),
    uTime: gl.getUniformLocation(ringProg, 'uTime'),
  };

  // --- Spire VAO (instanced iceGeom) ---
  const spireVao = gl.createVertexArray();
  gl.bindVertexArray(spireVao);

  const posBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, geom.positions, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

  const normBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
  gl.bufferData(gl.ARRAY_BUFFER, geom.normals, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

  const colBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
  gl.bufferData(gl.ARRAY_BUFFER, geom.colors, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 0, 0);

  const partBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, partBuf);
  gl.bufferData(gl.ARRAY_BUFFER, geom.partIds, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);

  const spireInstanceData = new Float32Array(MAX_TOTAL_SPIRES * SPIRE_FLOATS);
  const spireInstanceBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, spireInstanceBuf);
  gl.bufferData(gl.ARRAY_BUFFER, spireInstanceData.byteLength, gl.DYNAMIC_DRAW);

  const spireStride = SPIRE_FLOATS * 4;
  gl.enableVertexAttribArray(4);
  gl.vertexAttribPointer(4, 3, gl.FLOAT, false, spireStride, 0);
  gl.vertexAttribDivisor(4, 1);

  gl.enableVertexAttribArray(5);
  gl.vertexAttribPointer(5, 4, gl.FLOAT, false, spireStride, 12);
  gl.vertexAttribDivisor(5, 1);

  gl.enableVertexAttribArray(6);
  gl.vertexAttribPointer(6, 4, gl.FLOAT, false, spireStride, 28);
  gl.vertexAttribDivisor(6, 1);

  // --- Shared quad corners [-1, 1] ---
  const quadCorners = new Float32Array([
    -1, -1,  1, -1,  1,  1,
    -1, -1,  1,  1, -1,  1,
  ]);
  const quadBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, quadCorners, gl.STATIC_DRAW);

  // --- Snowflake VAO ---
  const flakeVao = gl.createVertexArray();
  gl.bindVertexArray(flakeVao);

  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const flakeInstanceData = new Float32Array(MAX_TOTAL_FLAKES * FLAKE_FLOATS);
  const flakeInstanceBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, flakeInstanceBuf);
  gl.bufferData(gl.ARRAY_BUFFER, flakeInstanceData.byteLength, gl.DYNAMIC_DRAW);

  const flakeStride = FLAKE_FLOATS * 4;
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, flakeStride, 0);
  gl.vertexAttribDivisor(1, 1);

  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, flakeStride, 12);
  gl.vertexAttribDivisor(2, 1);

  // --- Frost Ring VAO ---
  const ringVao = gl.createVertexArray();
  gl.bindVertexArray(ringVao);

  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const ringInstanceData = new Float32Array(MAX_ZONES * RING_FLOATS);
  const ringInstanceBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, ringInstanceBuf);
  gl.bufferData(gl.ARRAY_BUFFER, ringInstanceData.byteLength, gl.DYNAMIC_DRAW);

  const ringStride = RING_FLOATS * 4;
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, ringStride, 0);
  gl.vertexAttribDivisor(1, 1);

  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, ringStride, 12);
  gl.vertexAttribDivisor(2, 1);

  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 1, gl.FLOAT, false, ringStride, 28);
  gl.vertexAttribDivisor(3, 1);

  gl.bindVertexArray(null);

  // --- Pool of active freeze zones ---
  const zones = Array.from({ length: MAX_ZONES }, makeZone);
  let nextZoneIdx = 0;

  // Deterministic-per-trigger seeded PRNG (Mulberry32)
  function createRng(seed) {
    let s = seed >>> 0;
    return function next() {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  let triggerCounter = 1;

  function trigger(wx, wy, wz) {
    if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) {
      return;
    }

    const z = zones[nextZoneIdx];
    nextZoneIdx = (nextZoneIdx + 1) % MAX_ZONES;

    const seed = (triggerCounter++ * 2654435761) ^ Math.floor((wx + 64) * 97 + (wz + 64) * 193);
    const rand = createRng(seed);

    z.active = true;
    z.age = 0;
    z.wx = wx;
    z.wy = wy;
    z.wz = wz;
    z.seed = rand();

    // 14 to 18 jagged ice crystal clusters per freeze burst
    z.spireCount = MIN_SPIRES + Math.floor(rand() * (MAX_SPIRES - MIN_SPIRES + 1));

    const innerCount = Math.max(4, Math.floor(z.spireCount * 0.36));
    const outerCount = Math.max(1, z.spireCount - 1 - innerCount);

    for (let i = 0; i < z.spireCount; i++) {
      const sp = z.spires[i];
      if (i === 0) {
        // Tall dramatic central ice cluster
        const r = 0.08 + rand() * 0.45;
        const a = rand() * Math.PI * 2;
        sp.ox = Math.cos(a) * r;
        sp.oz = Math.sin(a) * r;
        sp.scaleXZ = 1.05 + rand() * 0.35;
        sp.scaleY = 1.25 + rand() * 0.35;
        sp.tiltAngle = 0.04 + rand() * 0.14;
        sp.tiltDir = a;
        sp.delay = 0.0;
        sp.sinkOffset = 0.22;
      } else if (i <= innerCount) {
        // Inner ring of bold outward-angled spires
        const k = i - 1;
        const baseA = (k / innerCount) * Math.PI * 2 + (rand() - 0.5) * 0.42;
        const r = 1.35 + rand() * 1.45;
        sp.ox = Math.cos(baseA) * r;
        sp.oz = Math.sin(baseA) * r;
        sp.scaleXZ = 0.85 + rand() * 0.38;
        sp.scaleY = 0.92 + rand() * 0.44;
        sp.tiltAngle = 0.18 + rand() * 0.22;
        sp.tiltDir = baseA + (rand() - 0.5) * 0.25;
        sp.delay = 0.02 + rand() * 0.045;
        sp.sinkOffset = 0.2;
      } else {
        // Outer perimeter shards bursting radially outward
        const k = i - 1 - innerCount;
        const baseA = (k / outerCount) * Math.PI * 2 + (rand() - 0.5) * 0.36;
        const r = 2.95 + rand() * 2.15;
        sp.ox = Math.cos(baseA) * r;
        sp.oz = Math.sin(baseA) * r;
        sp.scaleXZ = 0.62 + rand() * 0.38;
        sp.scaleY = 0.62 + rand() * 0.44;
        sp.tiltAngle = 0.32 + rand() * 0.28;
        sp.tiltDir = baseA + (rand() - 0.5) * 0.3;
        sp.delay = 0.045 + rand() * 0.055;
        sp.sinkOffset = 0.18;
      }
      sp.yaw = rand() * Math.PI * 2;
      sp.phase = rand();
    }

    // 60 bright swirling 3D snowflakes
    for (let i = 0; i < FLAKES_PER_ZONE; i++) {
      const f = z.flakes[i];
      const radiusT = Math.sqrt(rand());
      f.baseRadius = 0.45 + radiusT * 5.85;
      f.angle = rand() * Math.PI * 2;
      f.angularSpeed = (0.85 + rand() * 1.45) * (rand() < 0.15 ? -0.6 : 1.0);
      f.baseHeight = 0.35 + rand() * 4.85;
      f.fallSpeed = 0.35 + rand() * 0.85;
      f.bobAmp = 0.14 + rand() * 0.34;
      f.bobFreq = 1.6 + rand() * 2.2;
      f.size = 0.12 + rand() * 0.19;
      f.spin = rand() * Math.PI * 2;
      f.spinSpeed = (rand() < 0.5 ? -1 : 1) * (1.2 + rand() * 3.4);
      f.brightness = 0.65 + rand() * 0.6;
      f.seed = rand();
    }
  }

  function update(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const clampedDt = Math.min(dt, 0.1);

    for (let i = 0; i < MAX_ZONES; i++) {
      const z = zones[i];
      if (!z.active) continue;
      z.age += clampedDt;
      if (z.age >= TOTAL_DURATION) {
        z.active = false;
      }
    }
  }

  // Reusable view direction vector
  const viewDir = new Float32Array(3);
  const rightVec = new Float32Array([1, 0, 0]);
  const upVec = new Float32Array([0, 1, 0]);

  function render(vp, camRight, camUp, timeSec) {
    if (!vp || vp.length < 16) return;

    const tSec = Number.isFinite(timeSec) ? timeSec : 0;

    // Extract normalized camera right/up and compute camera-facing view vector
    if (camRight && camRight.length >= 3) {
      const rl = Math.hypot(camRight[0], camRight[1], camRight[2]) || 1;
      rightVec[0] = camRight[0] / rl;
      rightVec[1] = camRight[1] / rl;
      rightVec[2] = camRight[2] / rl;
    } else {
      rightVec[0] = 1; rightVec[1] = 0; rightVec[2] = 0;
    }
    if (camUp && camUp.length >= 3) {
      const ul = Math.hypot(camUp[0], camUp[1], camUp[2]) || 1;
      upVec[0] = camUp[0] / ul;
      upVec[1] = camUp[1] / ul;
      upVec[2] = camUp[2] / ul;
    } else {
      upVec[0] = 0; upVec[1] = 1; upVec[2] = 0;
    }

    // Right-handed basis: cross(right, up) points back toward the camera
    let vx = rightVec[1] * upVec[2] - rightVec[2] * upVec[1];
    let vy = rightVec[2] * upVec[0] - rightVec[0] * upVec[2];
    let vz = rightVec[0] * upVec[1] - rightVec[1] * upVec[0];
    const vl = Math.hypot(vx, vy, vz);
    if (vl > 1e-4) {
      viewDir[0] = vx / vl;
      viewDir[1] = vy / vl;
      viewDir[2] = vz / vl;
    } else {
      viewDir[0] = 0; viewDir[1] = 0.6; viewDir[2] = 0.8;
    }

    // Build instance buffers across active zones
    let spireCount = 0;
    let flakeCount = 0;
    let ringCount = 0;

    for (let zi = 0; zi < MAX_ZONES; zi++) {
      const z = zones[zi];
      if (!z.active) continue;

      const age = z.age;
      const meltStart = ERUPT_DURATION + HOLD_DURATION;
      const meltT = age > meltStart ? Math.min(1, (age - meltStart) / MELT_DURATION) : 0;
      const meltEase = meltT * meltT * (3 - 2 * meltT);

      // --- Frost Ring ---
      const ringGrow = easeOutBack(Math.min(1, age / 0.38));
      const ringRadius = Math.max(0.2, 6.2 * Math.min(1.06, ringGrow) * (1.0 - meltEase * 0.14));
      const ringFadeIn = smoothstep(0.0, 0.1, age);
      const ringFadeOut = 1.0 - meltEase;
      const ringAlpha = ringFadeIn * ringFadeOut * 0.88;
      const ringFlash = Math.max(0, 1.0 - age / 0.35);

      const rOff = ringCount * RING_FLOATS;
      ringInstanceData[rOff] = z.wx;
      ringInstanceData[rOff + 1] = z.wy + 0.16;
      ringInstanceData[rOff + 2] = z.wz;
      ringInstanceData[rOff + 3] = ringRadius;
      ringInstanceData[rOff + 4] = ringAlpha;
      ringInstanceData[rOff + 5] = ringFlash;
      ringInstanceData[rOff + 6] = age;
      ringInstanceData[rOff + 7] = z.seed;
      ringCount++;

      // --- 3D Ice Spires ---
      for (let i = 0; i < z.spireCount; i++) {
        const sp = z.spires[i];
        const localAge = age - sp.delay;
        if (localAge <= 0) continue;

        const eruptSpan = Math.max(0.08, ERUPT_DURATION - sp.delay * 0.5);
        const eruptT = Math.min(1, localAge / eruptSpan);
        const eruptScale = eruptT < 1 ? easeOutBack(eruptT) : 1.0;

        // Subtle crisp frost breathing shimmer during hold
        const holdBreath = 1.0 + Math.sin(tSec * 2.8 + sp.phase * 6.28318) * 0.015 * (1.0 - meltEase);

        // Smooth melt: shrinks in height and width while sinking gently back into terrain
        const sY = Math.max(0.01, sp.scaleY * eruptScale * holdBreath * (1.0 - meltEase * 0.96));
        const sXZ = Math.max(0.01, sp.scaleXZ * (0.45 + 0.55 * Math.min(1, eruptT)) * (1.0 - meltEase * 0.42));
        const ySink = -sp.sinkOffset - (1.0 - Math.min(1, eruptT)) * 0.9 - meltEase * 0.85;
        const alpha = Math.min(1, eruptT * 2.2) * (1.0 - meltEase * meltEase);
        const flash = Math.max(0, 1.0 - localAge / 0.34);

        const sOff = spireCount * SPIRE_FLOATS;
        spireInstanceData[sOff] = z.wx + sp.ox;
        spireInstanceData[sOff + 1] = z.wy + ySink;
        spireInstanceData[sOff + 2] = z.wz + sp.oz;
        spireInstanceData[sOff + 3] = sXZ;
        spireInstanceData[sOff + 4] = sY;
        spireInstanceData[sOff + 5] = sp.yaw;
        spireInstanceData[sOff + 6] = sp.tiltAngle * (0.65 + 0.35 * Math.min(1, eruptT));
        spireInstanceData[sOff + 7] = sp.tiltDir;
        spireInstanceData[sOff + 8] = alpha;
        spireInstanceData[sOff + 9] = flash;
        spireInstanceData[sOff + 10] = sp.phase;
        spireInstanceData[sOff + 11] = 0;
        spireCount++;
      }

      // --- 60 Swirling 3D Snowflakes ---
      const flakeIn = smoothstep(0.0, 0.32, age);
      const flakeOut = 1.0 - smoothstep(0.1, 1.0, meltT);
      const flakeMasterAlpha = flakeIn * flakeOut;

      for (let i = 0; i < FLAKES_PER_ZONE; i++) {
        const f = z.flakes[i];
        // Faster initial outward swirl burst, then brisk blizzard vortex
        const burstSwirl = age * (1.0 + 1.2 * Math.exp(-age * 2.5));
        const theta = f.angle + burstSwirl * f.angularSpeed;

        const expand = (0.35 + 0.65 * smoothstep(0.0, 0.4, age)) * (1.0 + meltEase * 0.28);
        const r = f.baseRadius * expand + Math.sin(tSec * 2.2 + f.seed * 18.0) * 0.25;

        const wrapH = ((f.baseHeight - age * f.fallSpeed) % 5.2 + 5.2) % 5.2 + 0.25;
        const bob = Math.sin(tSec * f.bobFreq + f.seed * 12.566) * f.bobAmp;
        const heightFade = smoothstep(0.2, 0.85, wrapH) * smoothstep(5.5, 4.4, wrapH);
        const twinkle = 0.72 + 0.28 * Math.sin(tSec * 7.5 + f.seed * 41.0);

        const fOff = flakeCount * FLAKE_FLOATS;
        flakeInstanceData[fOff] = z.wx + Math.cos(theta) * r;
        flakeInstanceData[fOff + 1] = z.wy + wrapH + bob;
        flakeInstanceData[fOff + 2] = z.wz + Math.sin(theta) * r;
        flakeInstanceData[fOff + 3] = f.size * (0.7 + 0.3 * flakeIn);
        flakeInstanceData[fOff + 4] = f.spin + age * f.spinSpeed;
        flakeInstanceData[fOff + 5] = flakeMasterAlpha * heightFade * twinkle * 0.95;
        flakeInstanceData[fOff + 6] = f.brightness;
        flakeInstanceData[fOff + 7] = 0;
        flakeCount++;
      }
    }

    if (ringCount === 0 && spireCount === 0 && flakeCount === 0) return;

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.disable(gl.CULL_FACE);

    // 1. Erupting 3D Ice Spires (depth-writing translucent crystal clusters)
    if (spireCount > 0) {
      gl.depthMask(true);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      gl.useProgram(spireProg);
      gl.uniformMatrix4fv(spireLoc.uVP, false, vp);
      gl.uniform3fv(spireLoc.uViewDir, viewDir);
      gl.uniform1f(spireLoc.uTime, tSec);

      gl.bindVertexArray(spireVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, spireInstanceBuf);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        0,
        spireInstanceData.subarray(0, spireCount * SPIRE_FLOATS)
      );
      gl.drawArraysInstanced(gl.TRIANGLES, 0, geom.vertexCount, spireCount);
    }

    // 2. Ground Frost Ring (additive glow, no depth write)
    gl.depthMask(false);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    if (ringCount > 0) {
      gl.useProgram(ringProg);
      gl.uniformMatrix4fv(ringLoc.uVP, false, vp);
      gl.uniform1f(ringLoc.uTime, tSec);

      gl.bindVertexArray(ringVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, ringInstanceBuf);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        0,
        ringInstanceData.subarray(0, ringCount * RING_FLOATS)
      );
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, ringCount);
    }

    // 3. Swirling 3D Snowflakes (additive sparkle)
    if (flakeCount > 0) {
      gl.blendFunc(gl.ONE, gl.ONE);

      gl.useProgram(flakeProg);
      gl.uniformMatrix4fv(flakeLoc.uVP, false, vp);
      gl.uniform3fv(flakeLoc.uCamRight, rightVec);
      gl.uniform3fv(flakeLoc.uCamUp, upVec);

      gl.bindVertexArray(flakeVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, flakeInstanceBuf);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        0,
        flakeInstanceData.subarray(0, flakeCount * FLAKE_FLOATS)
      );
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, flakeCount);
    }

    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  function warm(vp, camRight, camUp) {
    if (!vp) return;
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.disable(gl.CULL_FACE);

    gl.depthMask(true);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(spireProg);
    gl.uniformMatrix4fv(spireLoc.uVP, false, vp);
    gl.uniform3f(spireLoc.uViewDir, 0, 0.6, 0.8);
    gl.uniform1f(spireLoc.uTime, 0);
    gl.bindVertexArray(spireVao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, 1);

    gl.depthMask(false);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(ringProg);
    gl.uniformMatrix4fv(ringLoc.uVP, false, vp);
    gl.uniform1f(ringLoc.uTime, 0);
    gl.bindVertexArray(ringVao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 1);

    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(flakeProg);
    gl.uniformMatrix4fv(flakeLoc.uVP, false, vp);
    gl.uniform3f(flakeLoc.uCamRight, camRight[0], camRight[1], camRight[2]);
    gl.uniform3f(flakeLoc.uCamUp, camUp[0], camUp[1], camUp[2]);
    gl.bindVertexArray(flakeVao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 1);

    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  return { trigger, update, render, warm };
}

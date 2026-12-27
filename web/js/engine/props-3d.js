import { MAGMA_Y, CRATER_DEPTH, FLOOR_SCALE } from '../models/volcano-model.js?v=64';

/**
 * Instanced WebGL2 3D world-prop renderer for POLIS 3D Studio.
 * Zero external dependencies. Conforms to CONTRACT_3D.md.
 *
 * Exports:
 *   createProps3D(gl, models) -> { syncFromGrid(gridFloat, tick), render(vp, eye, timeSec) }
 *
 * Expected `models`:
 *   { castle, watchtower, cottage, pine, oak, rock, sailboat, cloud }
 * Each model follows the flat non-indexed format:
 *   { positions, normals, colors, partIds, vertexCount }
 */

const GRID_W = 64;
const GRID_H = 64;
const CELL_STRIDE = 4;
const G_HEIGHT = 0;
const G_OWNER = 1;
const G_FX = 2;
const G_BLDG = 3;

const HALF_GRID = 32.0;
const WORLD_SCALE = 1.5;
const HEIGHT_SCALE = 16.5;
const SEA_LEVEL = 0.28;
const WATER_Y = SEA_LEVEL * HEIGHT_SCALE; // 4.62

const BLDG_PINE = 1;
const BLDG_OAK = 2;
const BLDG_COTTAGE = 3;
const BLDG_WATCHTOWER = 4;
const BLDG_CASTLE = 5;
const BLDG_ROCK = 6;

const ANIM_LAND = 0;
const ANIM_BOAT = 1;
const ANIM_CLOUD = 2;
const ANIM_VOLCANO = 3;

// Cheerful tropical island village palette (no warring teams!)
const OWNER_COLORS = [
  [0.92, 0.56, 0.24], // 0: warm tropical thatch / sunset terracotta
  [0.96, 0.36, 0.32], // 1: hibiscus coral
  [0.14, 0.78, 0.86], // 2: lagoon turquoise
  [0.98, 0.74, 0.16], // 3: sunny mango
  [0.24, 0.82, 0.44], // 4: palm leaf
];

// Per-instance packed float layout:
//   loc 4: vec4 aInstPosScale   (x, y, z, scale)
//   loc 5: vec4 aInstRotPhaseFx (yaw, phase, fx, extra)
//   loc 6: vec3 aInstTint       (r, g, b)
const INSTANCE_FLOATS = 11;
const INSTANCE_BYTES = INSTANCE_FLOATS * 4;

const BOAT_COUNT = 8;
const CLOUD_COUNT = 7;
const SHORE_BINS = 64;

const VERT_SRC = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aColor;
layout(location = 3) in float aPartId;

layout(location = 4) in vec4 aInstPosScale;   // x, y, z, scale
layout(location = 5) in vec4 aInstRotPhaseFx; // yaw, phase, fx, extra
layout(location = 6) in vec3 aInstTint;

uniform mat4 uVP;
uniform vec3 uEye;
uniform float uDrain;
uniform vec4 uShot; // last kill xz, horizontal direction toward the lens
uniform float uTime;
uniform int uAnimMode; // 0 = land, 1 = sailboat, 2 = cloud

out vec3 vNormal;
out vec3 vColor;
out vec3 vWorldPos;
out float vPartId;
out float vFx;

vec3 rotY(vec3 v, float c, float s) {
  return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}

vec3 rotX(vec3 v, float c, float s) {
  return vec3(v.x, v.y * c - v.z * s, v.y * s + v.z * c);
}

vec3 rotZ(vec3 v, float c, float s) {
  return vec3(v.x * c - v.y * s, v.x * s + v.y * c, v.z);
}

void main() {
  vec3 pos = aPos;
  vec3 nrm = normalize(length(aNormal) > 0.0001 ? aNormal : vec3(0.0, 1.0, 0.0));

  vec3 instPos = aInstPosScale.xyz;
  float scale = aInstPosScale.w;
  // Clear foreground scenery along the final dolly, keeping the ground
  // and the caldera intact. The normal camera has no shot direction.
  if (uAnimMode == ${ANIM_LAND} && dot(uShot.zw, uShot.zw) > 0.5) {
    vec2 delta = instPos.xz - uShot.xy;
    float along = clamp(dot(delta, uShot.zw), 0.0, 13.0);
    float gap = length(delta - along * uShot.zw);
    scale *= smoothstep(1.45, 2.65, gap);
  }
  float yaw = aInstRotPhaseFx.x;
  float phase = aInstRotPhaseFx.y;
  float fx = aInstRotPhaseFx.z;
  float extra = aInstRotPhaseFx.w;

  float isTint = step(abs(aPartId - 1.0), 0.25);
  float isFlag = step(abs(aPartId - 6.0), 0.25);
  float isSway = step(abs(aPartId - 7.0), 0.25);
  float isEmissive = step(abs(aPartId - 8.0), 0.25);

  if (uAnimMode == ${ANIM_LAND}) {
    // Fluttering castle/watchtower flags & war banners (partId == 6)
    if (isFlag > 0.5) {
      float radial = length(pos.xz);
      float pin = smoothstep(0.015, 0.20, radial);
      float waveArg = uTime * 6.4 + phase + pos.x * 7.8 + pos.z * 5.2;
      float flutter = sin(waveArg) * 0.048 + sin(waveArg * 1.9 + pos.y * 4.5) * 0.020;
      float lift = cos(waveArg * 1.15) * 0.016;
      pos.z += flutter * pin;
      pos.y += lift * pin;
      nrm = normalize(nrm + vec3(0.0, lift * 2.2, cos(waveArg) * 0.28 * pin));
    }

    // Gentle wind sway for pine & oak foliage (partId == 7)
    if (isSway > 0.5) {
      float hW = smoothstep(0.22, 1.85, max(pos.y, 0.0));
      float g1 = sin(uTime * 1.55 + phase + instPos.x * 0.22 + instPos.z * 0.17);
      float g2 = cos(uTime * 1.21 + phase * 1.37 + instPos.z * 0.24 - instPos.x * 0.12);
      float gust = 0.055 * hW * hW;
      pos.x += g1 * gust;
      pos.z += g2 * gust * 0.78;
      pos.y += sin(uTime * 2.8 + phase + pos.x * 2.3 + pos.z * 2.1) * 0.012 * hW;
    }
  } else if (uAnimMode == ${ANIM_BOAT}) {
    // Masthead pennant flutter (partId == 6), trailing aft along -Z
    if (isFlag > 0.5) {
      float aft = clamp((0.15 - pos.z) * 1.85, 0.0, 1.0);
      float waveArg = uTime * 7.4 + phase + pos.z * 9.5;
      float flutter = sin(waveArg) * 0.052 + sin(waveArg * 1.8) * 0.018;
      pos.x += flutter * aft;
      pos.y += cos(waveArg * 1.2) * 0.014 * aft;
      nrm = normalize(nrm + vec3(cos(waveArg) * 0.30 * aft, 0.0, 0.0));
    }

    // Subtle sail breath on upper sail geometry (excludes mast & stays near x=0)
    if (pos.y > 0.78 && pos.y < 1.88 && pos.z > 0.12) {
      float sailArch = sin((pos.y - 0.78) / 1.10 * 3.14159265);
      float puff = sin(uTime * 2.1 + phase) * 0.032 * sailArch;
      pos.z += puff;
    }

    // Whole-boat ocean wave heave, pitch & roll
    float heave = sin(uTime * 1.9 + phase) * 0.095 + sin(uTime * 3.1 + phase * 1.7) * 0.025;
    float pitch = sin(uTime * 1.45 + phase + 0.8) * 0.068;
    float roll = cos(uTime * 1.72 + phase) * 0.088;

    float cp = cos(pitch), sp = sin(pitch);
    float cr = cos(roll), sr = sin(roll);
    pos = rotX(pos, cp, sp);
    pos = rotZ(pos, cr, sr);
    pos.y += heave;
    nrm = rotX(nrm, cp, sp);
    nrm = rotZ(nrm, cr, sr);
  } else if (uAnimMode == ${ANIM_VOLCANO} && isEmissive > 0.5) {
    pos.y -= uDrain * ${CRATER_DEPTH};
    pos.xz *= mix(1.0, ${FLOOR_SCALE}, uDrain);
  } else if (uAnimMode == ${ANIM_CLOUD}) {
    // Cloud: soft gentle breathing puff
    float puff = 1.0 + sin(uTime * 0.45 + phase) * 0.025;
    pos.x *= puff;
    pos.z *= puff;
    pos.y *= 1.0 + extra * 0.14;
  }

  // Apply instance scale & Y rotation
  float cy = cos(yaw), sy = sin(yaw);
  pos *= scale;
  pos = rotY(pos, cy, sy);
  nrm = normalize(rotY(nrm, cy, sy));

  vec3 worldPos = pos + instPos;

  // Color assembly: kingdom tint for partId 1 & 6, slight emissive boost for partId 8
  vec3 baseCol = aColor;
  if (uAnimMode != ${ANIM_CLOUD}) {
    float useTint = max(isTint, isFlag);
    baseCol = mix(baseCol, baseCol * aInstTint, useTint);
  }

  if (isEmissive > 0.5) {
    float flicker = 0.94 + 0.14 * sin(uTime * 3.1 + phase) + 0.07 * sin(uTime * 7.3 + phase * 2.1);
    baseCol *= flicker;
  }

  vNormal = nrm;
  vColor = baseCol;
  vWorldPos = worldPos;
  vPartId = aPartId;
  vFx = fx;

  gl_Position = uVP * vec4(worldPos, 1.0);
  // Terrain can reach 15.84 under the mouth. Compress the pit's depth
  // buffer range into the gap above it, preserving screen XY and depth
  // order by moving clip Z in proportion to depth below the pool plane.
  if (uAnimMode == ${ANIM_VOLCANO} && aPartId >= 8.0 && aPartId <= 9.0
      && worldPos.y < ${MAGMA_Y} && uEye.y > ${MAGMA_Y}) {
    float eyeZ = (uVP * vec4(uEye, 1.0)).z;
    gl_Position.z += eyeZ * 0.95 * (${MAGMA_Y} - worldPos.y) / (uEye.y - ${MAGMA_Y});
  }
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
precision highp int;

uniform vec3 uEye;
uniform float uHeat;
uniform float uDrain;
uniform float uTime;
uniform int uAnimMode;

in vec3 vNormal;
in vec3 vColor;
in vec3 vWorldPos;
in float vPartId;
in float vFx;

out vec4 fragColor;

const vec3 SUN_DIR = normalize(vec3(0.55, 0.85, 0.42));
const vec3 SUN_COL = vec3(1.06, 0.98, 0.85);
const vec3 SKY_FILL = vec3(0.56, 0.72, 0.96);
const vec3 GND_FILL = vec3(0.32, 0.29, 0.26);
const vec3 RIM_COL = vec3(0.80, 0.91, 1.00);
const vec3 FOG_COL = vec3(0.58, 0.81, 0.96);

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uEye - vWorldPos);

  float isEmissive = step(abs(vPartId - 8.0), 0.25);

  vec3 col;
  if (uAnimMode == ${ANIM_CLOUD}) {
    // Soft sunlit ivory cloud puff with cool sky-blue bounce on underside
    float ndl = max(dot(N, SUN_DIR), 0.0);
    float up = N.y * 0.5 + 0.5;
    vec3 lit = mix(vec3(0.74, 0.84, 0.96), vec3(1.02, 0.99, 0.94), clamp(up * 0.72 + ndl * 0.42, 0.0, 1.0));
    float rim = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0001, 1.0), 2.5) * 0.14;
    col = vColor * lit + vec3(0.95, 0.98, 1.0) * rim;
  } else if (uAnimMode == ${ANIM_VOLCANO} && vPartId > 7.5) {
    vec2 p = vWorldPos.xz;
    float y = vWorldPos.y - ${MAGMA_Y};
    // At grazing angles, clip buried faces outside the mouth's footprint.
    if (vPartId < 9.5 && y < 0.0) {
      if (uEye.y <= ${MAGMA_Y}) discard;
      vec2 opening = p - y * (uEye.xz - p) / (uEye.y - vWorldPos.y);
      if (length(opening) > 3.81) discard;
    }
    float sun = max(dot(N, SUN_DIR), 0.0);
    vec3 light = SKY_FILL * (0.32 + 0.15 * N.y) + SUN_COL * sun * 0.78;
    vec3 cold;
    float pulse = 0.94 + 0.06 * sin(uTime * 3.6 + dot(p, vec2(1.5, 0.8)));
    if (vPartId < 8.5) {
      // Drifting crust breaks into bright channels over the molten pool.
      vec2 q = p * 2.6 + sin(p.yx * 1.8 + uTime * vec2(0.9, -0.6)) * 0.65;
      float flow = sin(q.x + uTime) + cos(q.y - uTime * 0.7) + sin(q.x + q.y - uTime * 1.2);
      float channel = 1.0 - smoothstep(0.08, 0.42, abs(flow));
      float heat = clamp(1.02 - length(p) * 0.21 + flow * 0.12 + channel * 0.48, 0.0, 1.0);
      col = mix(vec3(0.66, 0.036, 0.018), vec3(1.35, 0.32, 0.012), smoothstep(0.0, 0.56, heat));
      col += vec3(0.2, 0.56, 0.16) * smoothstep(0.52, 1.0, heat);
      col *= pulse * vec3(sqrt(uHeat), uHeat, uHeat);
      float ash = 0.065 + 0.012 * sin(p.x * 5.0 + cos(p.y * 6.0)) * cos(p.y * 4.0);
      cold = light * ash * (1.0 - 0.42 * smoothstep(0.8, 2.1, length(p)));
    } else if (vPartId < 9.5) {
      // The walls face inward. Only the lower facets catch strong light from below.
      float bounce = exp(-max(y + uDrain * ${CRATER_DEPTH}, 0.0) * 1.62) * (0.75 + N.y * 0.65);
      col = vColor * (0.58 + 0.36 * sun);
      col += vec3(1.35, 0.25, 0.025) * bounce * pulse * uHeat;
      float sky = smoothstep(-${CRATER_DEPTH}, 2.6, y);
      cold = vec3(0.027, 0.031, 0.045) + light * (0.035 + 0.19 * sky) * (0.5 + 3.0 * vColor.r);
    } else {
      float flow = 0.82 + 0.18 * sin(y * 3.0 + uTime * 4.0 + p.x);
      col = vColor * vec3(1.3, flow, 1.0) * pulse * uHeat;
      cold = vec3(0.105, 0.11, 0.14) * light * vColor.r;
    }
    col = mix(col, cold, uDrain);
  } else if (isEmissive > 0.5) {
    // Warm cozy glowing windows, hearth lights, and watchtower braziers
    col = vColor * 1.28 + vec3(0.12, 0.06, 0.01);
  } else {
    // Stylized low-poly sunlit shading: golden key + sky hemisphere + soft rim
    float ndl = max(dot(N, SUN_DIR), 0.0);
    float wrapDiff = ndl * 0.78 + 0.22 * (dot(N, SUN_DIR) * 0.5 + 0.5);
    vec3 hemi = mix(GND_FILL, SKY_FILL, N.y * 0.5 + 0.5);
    float rim = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0001, 1.0), 3.0) * 0.22;

    // Gentle crisp specular highlight on roofs/stone/sails
    vec3 H = normalize(SUN_DIR + V);
    float specAmt = (abs(vPartId - 1.0) < 0.25 || abs(vPartId - 6.0) < 0.25 || uAnimMode == ${ANIM_BOAT}) ? 0.16 : 0.08;
    float spec = pow(max(dot(N, H), 0.0001), 26.0) * specAmt;

    vec3 lighting = hemi * 0.52 + SUN_COL * wrapDiff * 0.88;
    col = vColor * lighting + RIM_COL * rim + SUN_COL * spec;
    if (uAnimMode == ${ANIM_VOLCANO}) {
      float soot = smoothstep(15.8, 18.0, vWorldPos.y) * uDrain;
      col = mix(col, vec3(0.54, 0.55, 0.59) * vColor.r * lighting + RIM_COL * rim, soot);
    }

    // Subtle tile status tinting: frozen frost glaze or active fire warmth
    if (vFx < -0.05) {
      float frost = clamp(-vFx, 0.0, 1.0) * 0.42;
      col = mix(col, vec3(0.76, 0.92, 1.02), frost);
    } else if (vFx > 0.05) {
      float heat = clamp(vFx, 0.0, 1.0);
      float emberPulse = 0.85 + 0.15 * sin(uTime * 8.0 + vWorldPos.x * 2.0 + vWorldPos.z * 2.0);
      col = mix(col, vec3(0.28, 0.16, 0.12), heat * 0.32);
      col += vec3(0.95, 0.36, 0.06) * heat * 0.22 * emberPulse * (1.0 - max(N.y, 0.0) * 0.5);
    }
  }

  // Subtle distant atmospheric haze so horizon blends harmoniously with sky
  float dist = length(uEye - vWorldPos);
  float fog = smoothstep(82.0, 190.0, dist) * (uAnimMode == ${ANIM_CLOUD} ? 0.42 : 0.28);
  col = mix(col, FOG_COL, fog);

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('props-3d: failed to create shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh) || 'unknown shader error';
    gl.deleteShader(sh);
    throw new Error(`props-3d shader compile error: ${info}`);
  }
  return sh;
}

function createProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error('props-3d: failed to create program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog) || 'unknown link error';
    gl.deleteProgram(prog);
    throw new Error(`props-3d program link error: ${info}`);
  }
  return prog;
}

function hash2(ix, iy, salt) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(salt, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  n = (n ^ (n >>> 16)) >>> 0;
  return n / 4294967296;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function sampleHeightBilinear(gridFloat, gx, gy) {
  const cx = clamp(gx, 0, GRID_W - 1.0001);
  const cy = clamp(gy, 0, GRID_H - 1.0001);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(x0 + 1, GRID_W - 1);
  const y1 = Math.min(y0 + 1, GRID_H - 1);
  const tx = cx - x0;
  const ty = cy - y0;

  const h00 = gridFloat[(y0 * GRID_W + x0) * CELL_STRIDE + G_HEIGHT];
  const h10 = gridFloat[(y0 * GRID_W + x1) * CELL_STRIDE + G_HEIGHT];
  const h01 = gridFloat[(y1 * GRID_W + x0) * CELL_STRIDE + G_HEIGHT];
  const h11 = gridFloat[(y1 * GRID_W + x1) * CELL_STRIDE + G_HEIGHT];

  const hx0 = h00 + (h10 - h00) * tx;
  const hx1 = h01 + (h11 - h01) * tx;
  return hx0 + (hx1 - hx0) * ty;
}

function createPropBatch(gl, model, initialCapacity, animMode) {
  if (!model || !model.positions || !model.vertexCount || model.vertexCount <= 0) {
    return null;
  }

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const staticBuffers = [];

  function bindStatic(loc, data, size) {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(loc, 0);
    staticBuffers.push(buf);
  }

  const vc = model.vertexCount;
  const positions = model.positions instanceof Float32Array ? model.positions : new Float32Array(model.positions);
  const normals = model.normals instanceof Float32Array ? model.normals : new Float32Array(model.normals || vc * 3);
  const colors = model.colors instanceof Float32Array ? model.colors : new Float32Array(model.colors || vc * 3);
  const partIds = model.partIds instanceof Float32Array ? model.partIds : new Float32Array(model.partIds || vc);

  bindStatic(0, positions, 3);
  bindStatic(1, normals, 3);
  bindStatic(2, colors, 3);
  bindStatic(3, partIds, 1);

  const instBuf = gl.createBuffer();
  const cap = Math.max(1, initialCapacity | 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
  gl.bufferData(gl.ARRAY_BUFFER, cap * INSTANCE_BYTES, gl.DYNAMIC_DRAW);

  gl.enableVertexAttribArray(4);
  gl.vertexAttribPointer(4, 4, gl.FLOAT, false, INSTANCE_BYTES, 0);
  gl.vertexAttribDivisor(4, 1);

  gl.enableVertexAttribArray(5);
  gl.vertexAttribPointer(5, 4, gl.FLOAT, false, INSTANCE_BYTES, 16);
  gl.vertexAttribDivisor(5, 1);

  gl.enableVertexAttribArray(6);
  gl.vertexAttribPointer(6, 3, gl.FLOAT, false, INSTANCE_BYTES, 32);
  gl.vertexAttribDivisor(6, 1);

  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  return {
    vao,
    staticBuffers,
    instBuf,
    vertexCount: vc,
    animMode,
    capacity: cap,
    data: new Float32Array(cap * INSTANCE_FLOATS),
    count: 0,
    dirty: false,
  };
}

function resetBatch(batch) {
  if (!batch) return;
  batch.count = 0;
}

function pushInstance(batch, x, y, z, scale, yaw, phase, fx, extra, tint) {
  if (!batch) return;
  if (batch.count >= batch.capacity) {
    const newCap = batch.capacity * 2;
    const grown = new Float32Array(newCap * INSTANCE_FLOATS);
    grown.set(batch.data);
    batch.data = grown;
    batch.capacity = newCap;
    batch.needsRealloc = true;
  }
  const o = batch.count * INSTANCE_FLOATS;
  const d = batch.data;
  d[o + 0] = x;
  d[o + 1] = y;
  d[o + 2] = z;
  d[o + 3] = scale;
  d[o + 4] = yaw;
  d[o + 5] = phase;
  d[o + 6] = fx;
  d[o + 7] = extra;
  d[o + 8] = tint[0];
  d[o + 9] = tint[1];
  d[o + 10] = tint[2];
  batch.count++;
  batch.dirty = true;
}

function uploadBatch(gl, batch) {
  if (!batch || !batch.dirty) return;
  gl.bindBuffer(gl.ARRAY_BUFFER, batch.instBuf);
  if (batch.needsRealloc) {
    gl.bufferData(gl.ARRAY_BUFFER, batch.data.byteLength, gl.DYNAMIC_DRAW);
    batch.needsRealloc = false;
  }
  if (batch.count > 0) {
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.data.subarray(0, batch.count * INSTANCE_FLOATS));
  }
  batch.dirty = false;
}

function buildSailboatConfigs() {
  const configs = [];
  for (let i = 0; i < BOAT_COUNT; i++) {
    const baseAngle = (i / BOAT_COUNT) * Math.PI * 2 + 0.35;
    const dir = i % 2 === 0 ? 1 : -1;
    const clearance = 3.2 + (i % 3) * 2.15 + ((i * 7) % 5) * 0.38;
    const speed = (0.048 + ((i * 13) % 7) * 0.0068) * dir;
    const scale = 0.88 + ((i * 5) % 4) * 0.11;
    const phase = i * 1.17 + 0.4;
    const owner = (i % 4) + 1;
    configs.push({
      baseAngle,
      dir,
      clearance,
      speed,
      scale,
      phase,
      owner,
      bobFreq: 0.72 + (i % 3) * 0.18,
    });
  }
  return configs;
}

function buildCloudConfigs() {
  return [
    { x: -34, y: 20.6, z: -22, scale: 1.42, yaw: 0.28, speed: 0.78, phase: 0.4, stretch: 0.18 },
    { x: -8,  y: 22.8, z: -30, scale: 1.18, yaw: 1.12, speed: 0.62, phase: 1.7, stretch: -0.10 },
    { x: 24,  y: 21.4, z: -14, scale: 1.54, yaw: 2.34, speed: 0.88, phase: 2.9, stretch: 0.12 },
    { x: -26, y: 23.6, z: 8,   scale: 1.08, yaw: 0.75, speed: 0.96, phase: 3.8, stretch: 0.06 },
    { x: 6,   y: 20.2, z: 18,  scale: 1.32, yaw: 1.88, speed: 0.68, phase: 4.9, stretch: -0.14 },
    { x: 32,  y: 22.4, z: 26,  scale: 1.24, yaw: 2.92, speed: 0.84, phase: 5.5, stretch: 0.22 },
    { x: -12, y: 24.0, z: 32,  scale: 1.04, yaw: 0.14, speed: 1.05, phase: 0.9, stretch: 0.00 },
  ];
}

function wrapCoord(v, halfSpan) {
  const span = halfSpan * 2;
  let r = (v + halfSpan) % span;
  if (r < 0) r += span;
  return r - halfSpan;
}

export function createProps3D(gl, models) {
  if (!gl) throw new Error('createProps3D: WebGL2 context is required');
  const m = models || {};

  const program = createProgram(gl, VERT_SRC, FRAG_SRC);
  const uVP = gl.getUniformLocation(program, 'uVP');
  const uShot = gl.getUniformLocation(program, 'uShot');
  const uEye = gl.getUniformLocation(program, 'uEye');
  const uTime = gl.getUniformLocation(program, 'uTime');
  const uAnimMode = gl.getUniformLocation(program, 'uAnimMode');
  const uHeat = gl.getUniformLocation(program, 'uHeat');
  const uDrain = gl.getUniformLocation(program, 'uDrain');

  const batches = {
    volcano: createPropBatch(gl, m.volcano, 1, ANIM_VOLCANO),
    pine: createPropBatch(gl, m.pine, 512, ANIM_LAND),
    oak: createPropBatch(gl, m.oak, 512, ANIM_LAND),
    cottage: createPropBatch(gl, m.cottage, 256, ANIM_LAND),
    watchtower: createPropBatch(gl, m.tiki || m.watchtower, 64, ANIM_LAND),
    castle: createPropBatch(gl, m.castle, 16, ANIM_LAND),
    rock: createPropBatch(gl, m.rock, 256, ANIM_LAND),
    partyTotem: createPropBatch(gl, m.tiki || m.watchtower, 32, ANIM_LAND),
    sailboat: createPropBatch(gl, m.sailboat, BOAT_COUNT, ANIM_BOAT),
    cloud: createPropBatch(gl, m.cloud, CLOUD_COUNT, ANIM_CLOUD),
  };

  // The cone never moves or changes topology across resets and replays.
  pushInstance(batches.volcano, 0, 0, 0, 1, 0, 0, 0, 0, OWNER_COLORS[0]);
  uploadBatch(gl, batches.volcano);
  let eruptionAge = 0;
  let prevRenderTime = null;
  let partyList = [];
  function setPartyTotems(list) {
    partyList = Array.isArray(list) ? list : [];
  }

  const landBatchList = [
    batches.castle,
    batches.watchtower,
    batches.cottage,
    batches.pine,
    batches.oak,
    batches.rock,
  ].filter(Boolean);

  // Smoothed shoreline radius per angular bin so boats glide around coves cleanly
  const shoreRadius = new Float32Array(SHORE_BINS);
  shoreRadius.fill(29.0);
  const rawShore = new Float32Array(SHORE_BINS);

  const boatConfigs = buildSailboatConfigs();
  const cloudConfigs = buildCloudConfigs();

  function sampleShoreRadius(angle) {
    let a = angle % (Math.PI * 2);
    if (a < 0) a += Math.PI * 2;
    const f = (a / (Math.PI * 2)) * SHORE_BINS;
    const i0 = Math.floor(f) % SHORE_BINS;
    const i1 = (i0 + 1) % SHORE_BINS;
    const t = f - Math.floor(f);
    return shoreRadius[i0] + (shoreRadius[i1] - shoreRadius[i0]) * t;
  }

  function updateShoreProfile(gridFloat) {
    rawShore.fill(28.0);
    for (let gy = 0; gy < GRID_H; gy++) {
      const wz = (gy - HALF_GRID) * WORLD_SCALE;
      for (let gx = 0; gx < GRID_W; gx++) {
        const h = gridFloat[(gy * GRID_W + gx) * CELL_STRIDE + G_HEIGHT];
        if (h <= SEA_LEVEL) continue;
        const wx = (gx - HALF_GRID) * WORLD_SCALE;
        const r = Math.hypot(wx, wz);
        let a = Math.atan2(wz, wx);
        if (a < 0) a += Math.PI * 2;
        const bin = Math.min(SHORE_BINS - 1, Math.floor((a / (Math.PI * 2)) * SHORE_BINS));
        if (r > rawShore[bin]) rawShore[bin] = r;
      }
    }

    for (let i = 0; i < SHORE_BINS; i++) {
      let maxNeighbor = rawShore[i];
      let sum = 0;
      for (let k = -2; k <= 2; k++) {
        const idx = (i + k + SHORE_BINS) % SHORE_BINS;
        const val = rawShore[idx];
        if (val > maxNeighbor) maxNeighbor = val;
        sum += val;
      }
      const avg = sum / 5;
      shoreRadius[i] = clamp(avg * 0.45 + maxNeighbor * 0.55, 34.0, 56.0);
    }
  }

  function syncFromGrid(gridFloat, _tick) {
    if (!gridFloat || gridFloat.length < GRID_W * GRID_H * CELL_STRIDE) return;

    updateShoreProfile(gridFloat);

    for (let i = 0; i < landBatchList.length; i++) {
      resetBatch(landBatchList[i]);
    }

    for (let gy = 0; gy < GRID_H; gy++) {
      for (let gx = 0; gx < GRID_W; gx++) {
        const idx = (gy * GRID_W + gx) * CELL_STRIDE;
        const bldg = Math.round(gridFloat[idx + G_BLDG]);
        if (bldg < BLDG_PINE || bldg > BLDG_ROCK) continue; // skips 0 (none) & 7 (crater)

        // Leave the ridges clear. Keep rocks and trees at the foot of the cone.
        if (batches.volcano && (gx - HALF_GRID) ** 2 + (gy - HALF_GRID) ** 2 < 6.3 ** 2) continue;
        const hBase = gridFloat[idx + G_HEIGHT];
        if (!(hBase > SEA_LEVEL)) continue; // skip flooded/submerged/NaN tiles

        const fx = gridFloat[idx + G_FX];
        // Skip heavily burning trees that haven't finished clearing
        if ((bldg === BLDG_PINE || bldg === BLDG_OAK) && fx > 0.55) continue;

        const ownerRaw = Math.round(gridFloat[idx + G_OWNER]);
        const ownerIdx = ownerRaw >= 1 && ownerRaw <= 4 ? ownerRaw : 0;
        const tint = OWNER_COLORS[ownerIdx];

        const r0 = hash2(gx, gy, 11);
        const r1 = hash2(gx, gy, 29);
        const r2 = hash2(gx, gy, 47);
        const r3 = hash2(gx, gy, 73);
        const phase = r3 * Math.PI * 2;

        const wxBase = (gx - HALF_GRID) * WORLD_SCALE;
        const wzBase = (gy - HALF_GRID) * WORLD_SCALE;

        if (bldg === BLDG_PINE) {
          const jx = (r0 - 0.5) * 0.42;
          const jz = (r1 - 0.5) * 0.42;
          const h = sampleHeightBilinear(gridFloat, gx + jx, gy + jz);
          if (h <= SEA_LEVEL) continue;
          const scale = 1.05 + r2 * 0.48;
          const yaw = r1 * Math.PI * 2;
          pushInstance(
            batches.pine,
            wxBase + jx * WORLD_SCALE,
            h * HEIGHT_SCALE - 0.08,
            wzBase + jz * WORLD_SCALE,
            scale,
            yaw,
            phase,
            fx,
            0,
            tint,
          );
        } else if (bldg === BLDG_OAK) {
          const jx = (r0 - 0.5) * 0.42;
          const jz = (r1 - 0.5) * 0.42;
          const h = sampleHeightBilinear(gridFloat, gx + jx, gy + jz);
          if (h <= SEA_LEVEL) continue;
          const scale = 1.02 + r2 * 0.46;
          const yaw = r0 * Math.PI * 2;
          pushInstance(
            batches.oak,
            wxBase + jx * WORLD_SCALE,
            h * HEIGHT_SCALE - 0.08,
            wzBase + jz * WORLD_SCALE,
            scale,
            yaw,
            phase,
            fx,
            0,
            tint,
          );
        } else if (bldg === BLDG_COTTAGE) {
          const jx = (r0 - 0.5) * 0.20;
          const jz = (r1 - 0.5) * 0.20;
          const h = sampleHeightBilinear(gridFloat, gx + jx, gy + jz);
          if (h <= SEA_LEVEL) continue;
          const scale = 1.12 + r2 * 0.28;
          const yaw = Math.floor(r0 * 4) * (Math.PI * 0.5) + (r1 - 0.5) * 0.45;
          pushInstance(
            batches.cottage,
            wxBase + jx * WORLD_SCALE,
            h * HEIGHT_SCALE - 0.09,
            wzBase + jz * WORLD_SCALE,
            scale,
            yaw,
            phase,
            fx,
            0,
            tint,
          );
        } else if (bldg === BLDG_WATCHTOWER) {
          const scale = 1.18 + r2 * 0.16;
          const yaw = Math.atan2(-wxBase, -wzBase) + (r0 - 0.5) * 0.35;
          pushInstance(
            batches.watchtower,
            wxBase,
            hBase * HEIGHT_SCALE - 0.14,
            wzBase,
            scale,
            yaw,
            phase,
            fx,
            0,
            tint,
          );
        } else if (bldg === BLDG_CASTLE) {
          // Face majestic front gate inward toward the central battlefield valley
          const yaw = Math.atan2(-wxBase, -wzBase);
          pushInstance(
            batches.castle,
            wxBase,
            hBase * HEIGHT_SCALE - 0.18,
            wzBase,
            1.32,
            yaw,
            phase,
            fx,
            0,
            tint,
          );
        } else if (bldg === BLDG_ROCK) {
          const jx = (r0 - 0.5) * 0.36;
          const jz = (r1 - 0.5) * 0.36;
          const h = sampleHeightBilinear(gridFloat, gx + jx, gy + jz);
          if (h <= SEA_LEVEL) continue;
          const scale = 1.05 + r2 * 0.72;
          const yaw = r1 * Math.PI * 2;
          pushInstance(
            batches.rock,
            wxBase + jx * WORLD_SCALE,
            h * HEIGHT_SCALE - 0.12,
            wzBase + jz * WORLD_SCALE,
            scale,
            yaw,
            phase,
            fx,
            0,
            tint,
          );
        }
      }
    }

    for (let i = 0; i < landBatchList.length; i++) {
      uploadBatch(gl, landBatchList[i]);
    }
  }

  function updateAmbientActors(t, ex, ey, ez) {
    // 8 coastal sailboats gently circling the island
    if (batches.sailboat) {
      resetBatch(batches.sailboat);
      for (let i = 0; i < boatConfigs.length; i++) {
        const b = boatConfigs[i];
        const ang = b.baseAngle + t * b.speed;
        const r = sampleShoreRadius(ang) + b.clearance + Math.sin(t * b.bobFreq + b.phase) * 0.65;
        const x = Math.cos(ang) * r;
        const z = Math.sin(ang) * r;

        // Tangent heading so bow (+Z in dock-boat-model.js) leads along travel direction
        const angNext = ang + b.dir * 0.05;
        const rNext = sampleShoreRadius(angNext) + b.clearance + Math.sin(t * b.bobFreq + b.phase + 0.03) * 0.65;
        const dx = Math.cos(angNext) * rNext - x;
        const dz = Math.sin(angNext) * rNext - z;
        const yaw = Math.atan2(dx, dz);

        pushInstance(
          batches.sailboat,
          x,
          WATER_Y - 0.08,
          z,
          b.scale,
          yaw,
          b.phase,
          0.0,
          0.0,
          OWNER_COLORS[b.owner],
        );
      }
      uploadBatch(gl, batches.sailboat);
    }

    // Dynamic glowing Tiki Party Bonfires wherever the player tapped Party!
    if (batches.partyTotem) {
      resetBatch(batches.partyTotem);
      for (let i = 0; i < partyList.length; i++) {
        const p = partyList[i];
        const bounce = 1.48 + Math.sin(t * 7.5 + i * 1.4) * 0.06;
        pushInstance(
          batches.partyTotem,
          p.wx,
          p.wy - 0.14,
          p.wz,
          bounce,
          t * 0.45 + i * 0.9,
          i * 1.2,
          0.6,
          0.0,
          [1.0, 0.72, 0.18],
        );
      }
      uploadBatch(gl, batches.partyTotem);
    }

    // 7 fluffy low-poly clouds gracefully framing the distant ocean horizon (never blocking camera sightlines)
    if (batches.cloud) {
      resetBatch(batches.cloud);
      for (let i = 0; i < cloudConfigs.length; i++) {
        const c = cloudConfigs[i];
        const ang = (i / cloudConfigs.length) * Math.PI * 2 + t * (0.012 + (i % 3) * 0.004);
        const rad = 68.0 + (i % 3) * 11.0 + Math.sin(t * 0.10 + c.phase) * 3.0;
        const x = Math.cos(ang) * rad;
        const z = Math.sin(ang) * rad;
        const y = 18.0 + (i % 3) * 2.8 + Math.sin(t * 0.36 + c.phase) * 0.4;
        if (Math.hypot(x - ex, y - ey, z - ez) < 34.0) continue;
        pushInstance(
          batches.cloud,
          x,
          y,
          z,
          c.scale * 1.45,
          c.yaw + ang * 0.3,
          c.phase,
          0.0,
          c.stretch,
          OWNER_COLORS[0],
        );
      }
      uploadBatch(gl, batches.cloud);
    }
  }

  function drawBatch(batch) {
    if (!batch || batch.count <= 0) return;
    gl.uniform1i(uAnimMode, batch.animMode);
    gl.bindVertexArray(batch.vao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, batch.vertexCount, batch.count);
  }

  function render(vp, eye, timeSec, volcanoSpent = false, shot = null) {
    if (!vp) return;
    const t = Number.isFinite(timeSec) ? timeSec : 0;
    const ex = eye ? eye[0] : 0;
    const ey = eye ? eye[1] : 40;
    const ez = eye ? eye[2] : 50;

    updateAmbientActors(t, ex, ey, ez);

    const prevCull = gl.isEnabled(gl.CULL_FACE);
    const prevBlend = gl.isEnabled(gl.BLEND);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);

    gl.useProgram(program);
    gl.uniformMatrix4fv(uVP, false, vp);
    gl.uniform3f(uEye, ex, ey, ez);
    if (shot) gl.uniform4f(uShot, shot.wx, shot.wz, Math.sin(shot.yaw), Math.cos(shot.yaw));
    else gl.uniform4f(uShot, 0, 0, 0, 0);
    gl.uniform1f(uTime, t);
    if (!volcanoSpent) {
      eruptionAge = 0;
    } else if (Number.isFinite(timeSec) && prevRenderTime !== null) {
      eruptionAge += Math.max(0, t - prevRenderTime);
    }
    if (Number.isFinite(timeSec)) prevRenderTime = t;
    // Follow the scene clock through pauses and slow motion. Keep the pool
    // high for the bomb volley, then ease it down as the glow dies out.
    const age = volcanoSpent ? eruptionAge : 0;
    const drain = clamp((age - 1.2) / 1.8, 0, 1);
    gl.uniform1f(uDrain, drain * drain * (3 - 2 * drain));
    gl.uniform1f(uHeat, volcanoSpent ? 1 + 1.15 * Math.max(0, 1 - age / 1.5) : 1);
    drawBatch(batches.volcano);

    for (let i = 0; i < landBatchList.length; i++) {
      drawBatch(landBatchList[i]);
    }
    drawBatch(batches.partyTotem);
    drawBatch(batches.sailboat);
    drawBatch(batches.cloud);

    gl.bindVertexArray(null);
    if (prevCull) gl.enable(gl.CULL_FACE);
    if (prevBlend) gl.enable(gl.BLEND);
  }

  function dispose() {
    for (const batch of Object.values(batches)) {
      if (!batch) continue;
      for (const buf of batch.staticBuffers) gl.deleteBuffer(buf);
      gl.deleteBuffer(batch.instBuf);
      gl.deleteVertexArray(batch.vao);
    }
    gl.deleteProgram(program);
  }

  return {
    dispose,
    syncFromGrid,
    setPartyTotems,
    render,
  };
}

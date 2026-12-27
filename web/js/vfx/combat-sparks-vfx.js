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

  function sampleTerrainY(gridFloat, gx, gy) {
    if (!gridFloat || gridFloat.length < GRID_SIZE * GRID_SIZE * GRID_STRIDE) {
      return SEA_LEVEL * HEIGHT_SCALE;
    }
    const cx = gx < 0 ? 0 : gx > 63.999 ? 63.999 : gx;
    const cy = gy < 0 ? 0 : gy > 63.999 ? 63.999 : gy;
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

  // Guarantee a burst even if the regular per-tick death budget was
  // exhausted. Spread the initial spray out so it reads in bullet time.
  function finalBurst(wx, wy, wz) {
    for (let i = 0; i < 26; i++) {
      const a = i * 2.4;
      const radius = 0.25 + rand() * 0.82;
      const speed = 4 + rand() * 9;
      emit(wx + radius * Math.cos(a), wy + rand() * 1.1 - 0.25, wz + radius * Math.sin(a),
        Math.cos(a) * speed, 2 + rand() * 9, Math.sin(a) * speed,
        wy - 0.52, 0.4 + rand() * 0.25, 0.08 + rand() * 0.14,
        -18, 1.8, a, 2, 0, 0.72 + rand() * 0.26, 0.02, 0.1, KIND_PUFF, rand());
    }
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
      const state = agentsFloat[base + A_STATE] | 0;
      const isAlive = agentsFloat[base + A_ALIVE] > 0.5 ? 1 : 0;

      const tracked = i < MAX_TRACKED_AGENTS;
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

  function update(dt) {
    if (disposed) return;
    if (!(dt > 0)) return;
    const step = dt > 0.05 ? 0.05 : dt;

    if (clashCooldown > 0.0) {
      clashCooldown -= step;
      if (clashCooldown < 0.0) clashCooldown = 0.0;
    }

    let writeIdx = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const pLife = life[i];
      if (pLife <= 0.0) continue;

      const pAge = age[i] + step;
      if (pAge >= pLife) {
        life[i] = 0.0;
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

  function render(vp, camRight, camUp, _timeSec) {
    if (disposed || activeCount <= 0 || !vp) return;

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

    // Upload only the active slice of the preallocated instance buffer
    gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, instData.subarray(0, activeCount * INSTANCE_FLOATS));

    const prevBlend = gl.isEnabled(gl.BLEND);
    const prevDepthTest = gl.isEnabled(gl.DEPTH_TEST);
    const prevCull = gl.isEnabled(gl.CULL_FACE);
    const prevDepthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
    const prevBlendSrcRGB = gl.getParameter(gl.BLEND_SRC_RGB);
    const prevBlendDstRGB = gl.getParameter(gl.BLEND_DST_RGB);
    const prevBlendSrcA = gl.getParameter(gl.BLEND_SRC_ALPHA);
    const prevBlendDstA = gl.getParameter(gl.BLEND_DST_ALPHA);

    gl.useProgram(program);
    gl.uniformMatrix4fv(uVP, false, vp);
    gl.uniform3fv(uCamRight, rightVec);
    gl.uniform3fv(uCamUp, upVec);
    gl.uniform3fv(uCamToCam, toCamVec);
    gl.uniform3fv(uSunDir, sunDir);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    // Premultiplied alpha: crisp opaque toon puffs + bright gleaming sparks in one draw call
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    gl.bindVertexArray(vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, activeCount);
    gl.bindVertexArray(null);

    // Restore caller GL state
    gl.blendFuncSeparate(prevBlendSrcRGB, prevBlendDstRGB, prevBlendSrcA, prevBlendDstA);
    gl.depthMask(prevDepthMask);
    if (!prevBlend) gl.disable(gl.BLEND);
    if (!prevDepthTest) gl.disable(gl.DEPTH_TEST);
    if (prevCull) gl.enable(gl.CULL_FACE);
  }

  function reset(agentsFloat, numAgents) {
    life.fill(0.0);
    activeCount = 0;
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

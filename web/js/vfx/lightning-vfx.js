/**
 * @fileoverview 3D Lightning Bolt & Berserk Strike VFX (pure WebGL2, zero deps).
 * Renders jagged camera-facing ribbon bolts crashing from the sky (wy + 46)
 * into (wx, wy, wz) with 4 branching secondary forks, incandescent white-gold
 * and electric-cyan flicker pulses, expanding 3D ground shockwave rings,
 * orbiting crackling spark arcs around the Berserk zone, flying spark streaks,
 * and sky-flash / camera-shake intensity readouts.
 */

const DURATION = 0.55;
const SKY_HEIGHT = 46.0;
const MAX_STRIKES = 200;
const INITIAL_STRIKE_CAP = 32;
const MAIN_SEGMENTS = 32; // 2^5 recursive midpoint subdivisions
const FORK_COUNT = 4;
const FORK_SEGMENTS = 12;
const RING_PRIMARY_SEGS = 48;
const RING_SECONDARY_SEGS = 36;
const ORBIT_ARC_COUNT = 4;
const ORBIT_ARC_SEGS = 7;
const SPARK_COUNT = 18;
const TAU = Math.PI * 2;

// 16 floats per vertex (64 bytes, 4 x vec4 aligned)
const FLOATS_PER_VERT = 16;
const MAX_VERTS_PER_STRIKE = 2176;
const MAX_VERTICES = MAX_STRIKES * MAX_VERTS_PER_STRIKE;

const COL_WHITE_GOLD = [1.0, 0.96, 0.80];
const COL_GOLD = [1.0, 0.78, 0.24];
const COL_CYAN = [0.22, 0.88, 1.0];
const COL_ELECTRIC_BLUE = [0.14, 0.56, 1.0];

const VERT_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in float aMode;
layout(location = 2) in vec3 aDir;
layout(location = 3) in float aHalfWidth;
layout(location = 4) in vec2 aUv;
layout(location = 5) in vec2 aMeta;
layout(location = 6) in vec4 aColor;

uniform mat4 uVP;
uniform vec3 uCamRight;
uniform vec3 uCamUp;

out vec2 vUv;
out vec2 vMeta;
out vec4 vColor;

void main() {
  vec3 worldPos = aPos;

  if (aMode < 0.5) {
    // Camera-facing 3D ribbon segment (aDir = p1 - p0)
    vec2 screenDir = vec2(dot(aDir, uCamRight), dot(aDir, uCamUp));
    float len = length(screenDir);
    vec2 tan2D = len > 1e-5 ? (screenDir / len) : vec2(0.0, 1.0);
    vec2 perp2D = vec2(-tan2D.y, tan2D.x);

    vec3 rightVec = uCamRight * perp2D.x + uCamUp * perp2D.y;
    vec3 tanVec = uCamRight * tan2D.x + uCamUp * tan2D.y;

    // Slight endcap overlap welds jagged lightning bends with a bright spark node
    float capBoost = aMeta.y < 0.5 ? 0.44 : 0.0;
    worldPos += rightVec * (aUv.x * aHalfWidth) + tanVec * (aMeta.x * aHalfWidth * capBoost);
  } else if (aMode > 1.5) {
    // Camera-facing quad billboard (impact starburst & sky breach flash)
    worldPos += uCamRight * (aUv.x * aHalfWidth) + uCamUp * (aUv.y * aHalfWidth);
  }

  gl_Position = uVP * vec4(worldPos, 1.0);
  vUv = aUv;
  vMeta = aMeta;
  vColor = aColor;
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
in vec2 vMeta;
in vec4 vColor;

uniform float uTime;

out vec4 fragColor;

void main() {
  float alpha = vColor.a;
  if (alpha <= 0.002) discard;

  float style = vMeta.y;
  vec3 col = vColor.rgb;
  float intensity = 0.0;

  if (style < 0.5) {
    // Bolt, fork, and orbiting arc ribbon: white-hot core + electric halo
    float d = abs(vUv.x);
    float core = exp(-d * d * 18.0);
    float mid = exp(-d * d * 4.5);
    float halo = max(0.0, 1.0 - d);
    halo = halo * halo;
    float shimmer = 0.86 + 0.14 * sin(vUv.y * 44.0 - uTime * 78.0);
    intensity = (core * 1.18 + mid * 0.58 + halo * 0.30) * shimmer;
    col = mix(col, vec3(1.0, 0.98, 0.88), clamp(core * 0.82, 0.0, 1.0));
  } else if (style < 1.5) {
    // 3D ground shockwave ring with live circumferential electric crackle
    float d = abs(vUv.x);
    float core = exp(-d * d * 15.0);
    float halo = pow(max(1e-5, 1.0 - d), 1.75);
    float crackle = 0.72 + 0.28 * sin(vUv.y * 62.8318 + uTime * 52.0)
                  * cos(vUv.y * 113.1 - uTime * 64.0);
    intensity = (core * 1.15 + halo * 0.44) * crackle;
    col = mix(col, vec3(1.0, 0.97, 0.82), clamp(core * 0.74, 0.0, 1.0));
  } else if (style < 2.5) {
    // Soft radial ground scorch / electric bloom disc
    float r = length(vUv);
    if (r >= 1.0) discard;
    float glow = pow(max(1e-5, 1.0 - r), 2.25);
    float hot = exp(-r * r * 10.0);
    intensity = glow * 0.56 + hot * 0.68;
    col = mix(col, vec3(1.0, 0.96, 0.80), clamp(hot * 0.82, 0.0, 1.0));
  } else if (style < 3.5) {
    // Camera-facing starburst flare (impact & sky breach)
    float r = length(vUv);
    if (r >= 1.0) discard;
    float radial = exp(-r * r * 7.5) * 0.88 + pow(max(1e-5, 1.0 - r), 2.6) * 0.38;
    float ax = abs(vUv.x);
    float ay = abs(vUv.y);
    float crossRay = exp(-ax * 22.0) * max(0.0, 1.0 - ay)
                   + exp(-ay * 22.0) * max(0.0, 1.0 - ax);
    vec2 diag = vec2(vUv.x + vUv.y, vUv.x - vUv.y) * 0.70710678;
    float diagRay = (exp(-abs(diag.x) * 28.0) * max(0.0, 1.0 - abs(diag.y))
                  + exp(-abs(diag.y) * 28.0) * max(0.0, 1.0 - abs(diag.x))) * 0.46;
    float hot = exp(-r * r * 26.0);
    intensity = radial + (crossRay * 0.58 + diagRay) * (1.0 - r * 0.55);
    col = mix(col, vec3(1.0, 0.99, 0.92), clamp(hot + crossRay * 0.36, 0.0, 1.0));
  } else {
    // Tapered flying spark streak
    float d = abs(vUv.x);
    float core = exp(-d * d * 10.0);
    float tail = pow(max(1e-5, 1.0 - vUv.y), 1.35);
    float head = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.22, vUv.y);
    intensity = core * (0.45 + 0.78 * tail) * max(head, 0.18);
    col = mix(col, vec3(1.0, 0.98, 0.86), clamp(core * 0.72, 0.0, 1.0));
  }

  float outAlpha = clamp(alpha * intensity, 0.0, 1.0);
  if (outAlpha <= 0.002) discard;
  fragColor = vec4(col, outAlpha);
}
`;

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function easeOutCubic(t) {
  const inv = 1 - t;
  return 1 - inv * inv * inv;
}

function easeOutQuart(t) {
  const inv = 1 - t;
  return 1 - inv * inv * inv * inv;
}

function mix3(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function sanitizeColor(rgb) {
  if (!rgb || rgb.length < 3) return [COL_GOLD[0], COL_GOLD[1], COL_GOLD[2]];
  let r = Number(rgb[0]);
  let g = Number(rgb[1]);
  let b = Number(rgb[2]);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return [COL_GOLD[0], COL_GOLD[1], COL_GOLD[2]];
  }
  if (r > 1.5 || g > 1.5 || b > 1.5) {
    r /= 255;
    g /= 255;
    b /= 255;
  }
  return [clamp01(r), clamp01(g), clamp01(b)];
}

function normalizeVec3(v, fallback) {
  if (!v || v.length < 3) return [fallback[0], fallback[1], fallback[2]];
  const x = Number(v[0]);
  const y = Number(v[1]);
  const z = Number(v[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    return [fallback[0], fallback[1], fallback[2]];
  }
  const len = Math.hypot(x, y, z);
  if (len < 1e-6) return [fallback[0], fallback[1], fallback[2]];
  return [x / len, y / len, z / len];
}

function randRange(min, max) {
  return min + Math.random() * (max - min);
}

/**
 * Generates a jagged 3D polyline between two points using recursive midpoint displacement.
 * Returns a flat array of length (segments + 1) * 3.
 */
function buildJaggedPath(ax, ay, az, bx, by, bz, segments, maxOffset, endTaperPower) {
  const count = segments + 1;
  const pts = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const t = i / segments;
    pts[i * 3 + 0] = ax + (bx - ax) * t;
    pts[i * 3 + 1] = ay + (by - ay) * t;
    pts[i * 3 + 2] = az + (bz - az) * t;
  }

  // Recursive subdivision when power-of-two; otherwise iterative midpoint pass
  const isPow2 = (segments & (segments - 1)) === 0;
  if (isPow2) {
    let step = segments;
    let amp = maxOffset;
    while (step > 1) {
      const half = step >> 1;
      for (let i = 0; i < segments; i += step) {
        const i0 = i * 3;
        const i1 = (i + step) * 3;
        const im = (i + half) * 3;
        const t = (i + half) / segments;
        const env = Math.pow(Math.sin(t * Math.PI), endTaperPower);
        const mx = (pts[i0] + pts[i1]) * 0.5;
        const my = (pts[i0 + 1] + pts[i1 + 1]) * 0.5;
        const mz = (pts[i0 + 2] + pts[i1 + 2]) * 0.5;
        const j = amp * env;
        pts[im + 0] = mx + randRange(-j, j);
        pts[im + 1] = my + randRange(-j * 0.22, j * 0.22);
        pts[im + 2] = mz + randRange(-j, j);
      }
      step = half;
      amp *= 0.54;
    }
  } else {
    for (let i = 1; i < segments; i++) {
      const t = i / segments;
      const env = Math.pow(Math.sin(t * Math.PI), endTaperPower);
      const zig = (i & 1 ? 1 : -1) * randRange(0.35, 1.0);
      const j = maxOffset * env;
      pts[i * 3 + 0] += zig * j * randRange(0.65, 1.15);
      pts[i * 3 + 1] += randRange(-j * 0.3, j * 0.3);
      pts[i * 3 + 2] += randRange(-j, j);
    }
  }

  return pts;
}

/**
 * Multi-pulse flicker curve for a 0.55s lightning strike (normalized t in [0, 1]).
 */
function flickerEnvelope(t) {
  if (t >= 1 || t < 0) return 0;
  // Initial blinding return stroke
  if (t < 0.10) return 0.94 + 0.06 * Math.sin(t * 90.0);
  // Ionized dip before secondary restrike
  if (t < 0.23) {
    const u = (t - 0.10) / 0.13;
    return 0.48 - 0.16 * u + 0.14 * Math.sin(t * 140.0);
  }
  // Secondary vivid restrike
  if (t < 0.37) {
    const u = (t - 0.23) / 0.14;
    return 0.92 * (1.0 - 0.28 * u) + 0.10 * Math.cos(t * 165.0);
  }
  // Crackling flutter
  if (t < 0.52) {
    return 0.44 + 0.24 * Math.sin(t * 190.0) * Math.cos(t * 95.0);
  }
  // Third dart pulse then smooth dissolve
  if (t < 0.66) {
    const u = (t - 0.52) / 0.14;
    return (0.62 * Math.sin((1.0 - u * 0.72) * Math.PI * 0.5)) + 0.08 * Math.sin(t * 210.0);
  }
  const u = (t - 0.66) / 0.34;
  return Math.max(0, Math.pow(1.0 - u, 1.85) * 0.48);
}

/**
 * Returns a cyan↔white-gold pulse factor (0 = pure white-gold, 1 = electric-cyan).
 */
function cyanMixEnvelope(t) {
  if (t < 0.09) return 0.08;
  if (t < 0.23) return 0.72;
  if (t < 0.34) return 0.22;
  if (t < 0.55) return 0.65;
  return clamp01(0.55 + (t - 0.55) * 0.85);
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'unknown shader error';
    gl.deleteShader(shader);
    console.error('[lightning-vfx] Shader compile failed:', info);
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
    const info = gl.getProgramInfoLog(prog) || 'unknown link error';
    gl.deleteProgram(prog);
    console.error('[lightning-vfx] Program link failed:', info);
    return null;
  }
  return prog;
}

function createNoopVfx() {
  return {
    trigger() {},
    update() {},
    render() {},
    getFlash() { return 0; },
    getShake() { return 0; },
  };
}

/**
 * Creates a WebGL2 Lightning Bolt & Berserk Strike VFX controller.
 * @param {WebGL2RenderingContext} gl
 */
export function createLightningVfx(gl) {
  if (!gl || typeof gl.createProgram !== 'function' || typeof gl.createVertexArray !== 'function') {
    return createNoopVfx();
  }

  const program = createProgram(gl, VERT_SRC, FRAG_SRC);
  if (!program) return createNoopVfx();

  const uVP = gl.getUniformLocation(program, 'uVP');
  const uCamRight = gl.getUniformLocation(program, 'uCamRight');
  const uCamUp = gl.getUniformLocation(program, 'uCamUp');
  const uTime = gl.getUniformLocation(program, 'uTime');

  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  let capVerts = INITIAL_STRIKE_CAP * MAX_VERTS_PER_STRIKE;
  let vertexData = new Float32Array(capVerts * FLOATS_PER_VERT);

  function ensureVertexCapacity(neededStrikes) {
    const neededVerts = Math.min(MAX_VERTICES, Math.max(INITIAL_STRIKE_CAP, neededStrikes) * MAX_VERTS_PER_STRIKE);
    if (neededVerts <= capVerts) return;
    let nextCap = capVerts;
    while (nextCap < neededVerts) nextCap *= 2;
    capVerts = Math.min(MAX_VERTICES, nextCap);
    vertexData = new Float32Array(capVerts * FLOATS_PER_VERT);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, vertexData.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, vertexData.byteLength, gl.DYNAMIC_DRAW);

  const stride = FLOATS_PER_VERT * 4;
  // 0: aPos (vec3)
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
  // 1: aMode (float)
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 1, gl.FLOAT, false, stride, 12);
  // 2: aDir (vec3)
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 16);
  // 3: aHalfWidth (float)
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 28);
  // 4: aUv (vec2)
  gl.enableVertexAttribArray(4);
  gl.vertexAttribPointer(4, 2, gl.FLOAT, false, stride, 32);
  // 5: aMeta (vec2)
  gl.enableVertexAttribArray(5);
  gl.vertexAttribPointer(5, 2, gl.FLOAT, false, stride, 40);
  // 6: aColor (vec4)
  gl.enableVertexAttribArray(6);
  gl.vertexAttribPointer(6, 4, gl.FLOAT, false, stride, 48);

  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  const strikes = [];
  let flashIntensity = 0;
  let shakeIntensity = 0;
  let vertCount = 0;

  function writeVert(px, py, pz, mode, dx, dy, dz, hw, u, v, m0, m1, r, g, b, a) {
    if (vertCount >= capVerts) return;
    const o = vertCount * FLOATS_PER_VERT;
    vertexData[o + 0] = px;
    vertexData[o + 1] = py;
    vertexData[o + 2] = pz;
    vertexData[o + 3] = mode;
    vertexData[o + 4] = dx;
    vertexData[o + 5] = dy;
    vertexData[o + 6] = dz;
    vertexData[o + 7] = hw;
    vertexData[o + 8] = u;
    vertexData[o + 9] = v;
    vertexData[o + 10] = m0;
    vertexData[o + 11] = m1;
    vertexData[o + 12] = r;
    vertexData[o + 13] = g;
    vertexData[o + 14] = b;
    vertexData[o + 15] = a;
    vertCount++;
  }

  function pushRibbonSeg(x0, y0, z0, x1, y1, z1, hw0, hw1, v0, v1, style, col, a0, a1) {
    if (vertCount + 6 > MAX_VERTICES) return;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const r = col[0], g = col[1], b = col[2];

    // Triangle 1: p0(-), p0(+), p1(+)
    writeVert(x0, y0, z0, 0, dx, dy, dz, hw0, -1, v0, -1, style, r, g, b, a0);
    writeVert(x0, y0, z0, 0, dx, dy, dz, hw0,  1, v0, -1, style, r, g, b, a0);
    writeVert(x1, y1, z1, 0, dx, dy, dz, hw1,  1, v1,  1, style, r, g, b, a1);
    // Triangle 2: p0(-), p1(+), p1(-)
    writeVert(x0, y0, z0, 0, dx, dy, dz, hw0, -1, v0, -1, style, r, g, b, a0);
    writeVert(x1, y1, z1, 0, dx, dy, dz, hw1,  1, v1,  1, style, r, g, b, a1);
    writeVert(x1, y1, z1, 0, dx, dy, dz, hw1, -1, v1,  1, style, r, g, b, a1);
  }

  function pushBillboard(cx, cy, cz, halfSize, style, col, alpha) {
    if (vertCount + 6 > MAX_VERTICES) return;
    const r = col[0], g = col[1], b = col[2];
    writeVert(cx, cy, cz, 2, 0, 0, 0, halfSize, -1, -1, 0, style, r, g, b, alpha);
    writeVert(cx, cy, cz, 2, 0, 0, 0, halfSize,  1, -1, 0, style, r, g, b, alpha);
    writeVert(cx, cy, cz, 2, 0, 0, 0, halfSize,  1,  1, 0, style, r, g, b, alpha);
    writeVert(cx, cy, cz, 2, 0, 0, 0, halfSize, -1, -1, 0, style, r, g, b, alpha);
    writeVert(cx, cy, cz, 2, 0, 0, 0, halfSize,  1,  1, 0, style, r, g, b, alpha);
    writeVert(cx, cy, cz, 2, 0, 0, 0, halfSize, -1,  1, 0, style, r, g, b, alpha);
  }

  function pushGroundDisc(cx, cy, cz, radius, col, alpha) {
    if (vertCount + 6 > MAX_VERTICES) return;
    const r = col[0], g = col[1], b = col[2];
    writeVert(cx - radius, cy, cz - radius, 1, 0, 0, 0, 0, -1, -1, 0, 2, r, g, b, alpha);
    writeVert(cx + radius, cy, cz - radius, 1, 0, 0, 0, 0,  1, -1, 0, 2, r, g, b, alpha);
    writeVert(cx + radius, cy, cz + radius, 1, 0, 0, 0, 0,  1,  1, 0, 2, r, g, b, alpha);
    writeVert(cx - radius, cy, cz - radius, 1, 0, 0, 0, 0, -1, -1, 0, 2, r, g, b, alpha);
    writeVert(cx + radius, cy, cz + radius, 1, 0, 0, 0, 0,  1,  1, 0, 2, r, g, b, alpha);
    writeVert(cx - radius, cy, cz + radius, 1, 0, 0, 0, 0, -1,  1, 0, 2, r, g, b, alpha);
  }

  function pushGroundShockRing(cx, cy, cz, segs, radius, halfBand, jitterAmp, liftAmp, phase, col, alpha) {
    if (vertCount + segs * 6 > MAX_VERTICES) return;
    const r = col[0], g = col[1], b = col[2];

    for (let i = 0; i < segs; i++) {
      const u0 = i / segs;
      const u1 = (i + 1) / segs;
      const a0 = u0 * TAU;
      const a1 = u1 * TAU;

      const j0 = Math.sin(a0 * 11.0 + phase * 18.0) * 0.55
               + Math.cos(a0 * 19.0 - phase * 27.0) * 0.45;
      const j1 = Math.sin(a1 * 11.0 + phase * 18.0) * 0.55
               + Math.cos(a1 * 19.0 - phase * 27.0) * 0.45;

      const r0 = Math.max(0.1, radius + j0 * jitterAmp);
      const r1 = Math.max(0.1, radius + j1 * jitterAmp);
      const rIn0 = Math.max(0.05, r0 - halfBand);
      const rOut0 = r0 + halfBand;
      const rIn1 = Math.max(0.05, r1 - halfBand);
      const rOut1 = r1 + halfBand;

      const y0 = cy + Math.abs(j0) * liftAmp;
      const y1 = cy + Math.abs(j1) * liftAmp;

      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);

      const ix0 = cx + c0 * rIn0, iz0 = cz + s0 * rIn0;
      const ox0 = cx + c0 * rOut0, oz0 = cz + s0 * rOut0;
      const ix1 = cx + c1 * rIn1, iz1 = cz + s1 * rIn1;
      const ox1 = cx + c1 * rOut1, oz1 = cz + s1 * rOut1;

      writeVert(ix0, y0, iz0, 1, 0, 0, 0, 0, -1, u0, 0, 1, r, g, b, alpha);
      writeVert(ox0, y0, oz0, 1, 0, 0, 0, 0,  1, u0, 0, 1, r, g, b, alpha);
      writeVert(ox1, y1, oz1, 1, 0, 0, 0, 0,  1, u1, 0, 1, r, g, b, alpha);

      writeVert(ix0, y0, iz0, 1, 0, 0, 0, 0, -1, u0, 0, 1, r, g, b, alpha);
      writeVert(ox1, y1, oz1, 1, 0, 0, 0, 0,  1, u1, 0, 1, r, g, b, alpha);
      writeVert(ix1, y1, iz1, 1, 0, 0, 0, 0, -1, u1, 0, 1, r, g, b, alpha);
    }
  }

  function populateStrikeGeometry(strike) {
    const { wx, wy, wz, teamRgb } = strike;
    const topX = wx + randRange(-3.4, 3.4);
    const topY = wy + SKY_HEIGHT;
    const topZ = wz + randRange(-3.4, 3.4);
    strike.topX = topX;
    strike.topY = topY;
    strike.topZ = topZ;

    strike.mainPts = buildJaggedPath(
      topX, topY, topZ,
      wx, wy + 0.12, wz,
      MAIN_SEGMENTS,
      4.4,
      0.72
    );

    // Exactly 4 branching secondary forks sprouting along the upper & mid bolt
    const baseAngle = randRange(0, TAU);
    strike.forks = [];
    for (let f = 0; f < FORK_COUNT; f++) {
      const nodeFrac = 0.20 + f * 0.15 + randRange(-0.04, 0.04);
      const nodeIdx = Math.max(2, Math.min(MAIN_SEGMENTS - 4, Math.round(nodeFrac * MAIN_SEGMENTS)));
      const sx = strike.mainPts[nodeIdx * 3 + 0];
      const sy = strike.mainPts[nodeIdx * 3 + 1];
      const sz = strike.mainPts[nodeIdx * 3 + 2];

      const angle = baseAngle + f * (TAU / FORK_COUNT) + randRange(-0.42, 0.42);
      const reach = randRange(6.5, 12.5) * (1.0 - f * 0.1);
      const drop = randRange(10.0, 18.0);
      const ex = sx + Math.cos(angle) * reach;
      const ey = Math.max(wy + 1.2, sy - drop);
      const ez = sz + Math.sin(angle) * reach;

      strike.forks.push({
        nodeIdx,
        angle,
        reach,
        drop,
        pts: buildJaggedPath(sx, sy, sz, ex, ey, ez, FORK_SEGMENTS, 2.35, 0.65),
        widthScale: randRange(0.72, 1.05),
        phase: randRange(0, TAU),
      });
    }

    // Store subtle tint color blend for ground/orbit accents
    strike.ringAccent = mix3(COL_CYAN, teamRgb, 0.28);
    strike.arcAccent = mix3(COL_GOLD, teamRgb, 0.25);
  }

  function rejitterStrike(strike, ampScale) {
    const { wx, wy, wz } = strike;
    const topX = strike.topX + randRange(-0.8, 0.8);
    const topZ = strike.topZ + randRange(-0.8, 0.8);
    strike.mainPts = buildJaggedPath(
      topX, strike.topY, topZ,
      wx, wy + 0.12, wz,
      MAIN_SEGMENTS,
      4.4 * ampScale,
      0.72
    );

    for (let f = 0; f < strike.forks.length; f++) {
      const fork = strike.forks[f];
      const ni = fork.nodeIdx;
      const sx = strike.mainPts[ni * 3 + 0];
      const sy = strike.mainPts[ni * 3 + 1];
      const sz = strike.mainPts[ni * 3 + 2];
      const ang = fork.angle + randRange(-0.18, 0.18);
      const ex = sx + Math.cos(ang) * fork.reach;
      const ey = Math.max(wy + 1.2, sy - fork.drop);
      const ez = sz + Math.sin(ang) * fork.reach;
      fork.pts = buildJaggedPath(sx, sy, sz, ex, ey, ez, FORK_SEGMENTS, 2.35 * ampScale, 0.65);
    }
  }

  function trigger(wx, wy, wz, teamRgb) {
    const x = Number(wx);
    const y = Number(wy);
    const z = Number(wz);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;

    const cleanRgb = sanitizeColor(teamRgb);

    const orbitArcs = [];
    for (let i = 0; i < ORBIT_ARC_COUNT; i++) {
      orbitArcs.push({
        baseAngle: (i / ORBIT_ARC_COUNT) * TAU + randRange(-0.25, 0.25),
        radius: randRange(2.3, 4.4),
        speed: (i % 2 === 0 ? 1 : -1) * randRange(5.2, 8.6),
        baseHeight: randRange(0.55, 2.1),
        arcSpan: randRange(0.85, 1.45),
        jitterSeed: randRange(0, 100),
      });
    }

    const sparks = [];
    for (let i = 0; i < SPARK_COUNT; i++) {
      const ang = (i / SPARK_COUNT) * TAU + randRange(-0.22, 0.22);
      const speed = randRange(7.5, 17.5);
      sparks.push({
        angle: ang,
        vx: Math.cos(ang) * speed,
        vy: randRange(3.2, 11.5),
        vz: Math.sin(ang) * speed,
        drag: randRange(2.6, 4.4),
        length: randRange(0.65, 1.55),
        width: randRange(0.08, 0.17),
        isCyan: i % 3 === 0,
        seed: randRange(0, TAU),
      });
    }

    const strike = {
      wx: x,
      wy: y,
      wz: z,
      teamRgb: cleanRgb,
      age: 0,
      duration: DURATION,
      lastJitterStep: 0,
      didRestrike: false,
      topX: x,
      topY: y + SKY_HEIGHT,
      topZ: z,
      mainPts: null,
      forks: [],
      ringAccent: COL_CYAN,
      arcAccent: COL_GOLD,
      orbitArcs,
      sparks,
    };

    populateStrikeGeometry(strike);

    if (strikes.length >= MAX_STRIKES) {
      strikes.shift();
    }
    strikes.push(strike);

    // Immediate crisp impulse so getFlash()/getShake() react on trigger frame
    flashIntensity = 1.0;
    shakeIntensity = 1.0;
  }

  function update(dt) {
    const rawDt = Number(dt);
    const step = Number.isFinite(rawDt) ? Math.min(Math.max(rawDt, 0), 0.1) : 0;

    let maxFlash = 0;
    let maxShake = 0;

    for (let i = strikes.length - 1; i >= 0; i--) {
      const s = strikes[i];
      s.age += step;
      if (s.age >= s.duration) {
        strikes.splice(i, 1);
        continue;
      }

      const t = s.age / s.duration;

      // Re-jitter the jagged path every ~40ms for electric high-voltage vibration
      const jitterStep = Math.floor(s.age / 0.042);
      if (jitterStep !== s.lastJitterStep) {
        s.lastJitterStep = jitterStep;
        if (!s.didRestrike && t >= 0.23) {
          s.didRestrike = true;
          rejitterStrike(s, 1.16);
        } else {
          rejitterStrike(s, 0.85 + 0.30 * (1.0 - t));
        }
      }

      // Sky-flash: blazing initial spike + crisp secondary restrike flash
      const fInit = Math.exp(-s.age * 11.2);
      const fRestrike = 0.56 * Math.exp(-Math.pow((s.age - 0.145) / 0.042, 2));
      const fFinal = 0.22 * Math.exp(-Math.pow((s.age - 0.31) / 0.048, 2));
      const sFlash = clamp01(Math.max(fInit, fRestrike, fFinal) * (1.0 - t * 0.25));
      if (sFlash > maxFlash) maxFlash = sFlash;

      // Camera shake: heavy impact thud + sharp restrike rattle
      const shInit = Math.pow(1.0 - t, 2.0) * Math.exp(-s.age * 3.8);
      const shRestrike = 0.44 * Math.exp(-Math.pow((s.age - 0.145) / 0.055, 2));
      const sShake = clamp01(shInit + shRestrike);
      if (sShake > maxShake) maxShake = sShake;
    }

    flashIntensity = maxFlash;
    shakeIntensity = maxShake;
  }

  function emitStrikeVertices(strike, timeSec) {
    const t = clamp01(strike.age / strike.duration);
    const flicker = flickerEnvelope(t);
    if (flicker <= 0.005) return;

    const cyanMix = cyanMixEnvelope(t);
    const boltHaloCol = mix3(COL_GOLD, COL_CYAN, cyanMix);
    const boltCoreCol = mix3(COL_WHITE_GOLD, [0.85, 0.98, 1.0], cyanMix * 0.55);
    const widthMul = 0.58 + 0.72 * flicker;

    // 1. Main sky-to-ground lightning bolt (outer electric halo + blazing core)
    const mPts = strike.mainPts;
    for (let i = 0; i < MAIN_SEGMENTS; i++) {
      const i0 = i * 3;
      const i1 = (i + 1) * 3;
      const v0 = i / MAIN_SEGMENTS;
      const v1 = (i + 1) / MAIN_SEGMENTS;

      // Slightly wider near the sky breach, razor crisp punching into the ground
      const taper0 = 1.18 - 0.28 * v0;
      const taper1 = 1.18 - 0.28 * v1;

      pushRibbonSeg(
        mPts[i0], mPts[i0 + 1], mPts[i0 + 2],
        mPts[i1], mPts[i1 + 1], mPts[i1 + 2],
        1.15 * widthMul * taper0,
        1.15 * widthMul * taper1,
        v0, v1, 0,
        boltHaloCol,
        clamp01(0.62 * flicker),
        clamp01(0.62 * flicker)
      );

      pushRibbonSeg(
        mPts[i0], mPts[i0 + 1], mPts[i0 + 2],
        mPts[i1], mPts[i1 + 1], mPts[i1 + 2],
        0.38 * widthMul * taper0,
        0.38 * widthMul * taper1,
        v0, v1, 0,
        boltCoreCol,
        clamp01(1.0 * flicker),
        clamp01(1.0 * flicker)
      );
    }

    // 2. Four branching secondary forks
    const forkHaloCol = mix3(COL_ELECTRIC_BLUE, COL_CYAN, 0.75);
    const forkCoreCol = mix3(COL_WHITE_GOLD, COL_CYAN, 0.42);
    for (let f = 0; f < strike.forks.length; f++) {
      const fork = strike.forks[f];
      const fPts = fork.pts;
      const fFlicker = flicker * (0.72 + 0.28 * Math.sin(timeSec * 55.0 + fork.phase));
      if (fFlicker <= 0.01) continue;

      for (let i = 0; i < FORK_SEGMENTS; i++) {
        const i0 = i * 3;
        const i1 = (i + 1) * 3;
        const v0 = i / FORK_SEGMENTS;
        const v1 = (i + 1) / FORK_SEGMENTS;
        const taper0 = (1.0 - v0 * 0.72) * fork.widthScale;
        const taper1 = (1.0 - v1 * 0.72) * fork.widthScale;

        pushRibbonSeg(
          fPts[i0], fPts[i0 + 1], fPts[i0 + 2],
          fPts[i1], fPts[i1 + 1], fPts[i1 + 2],
          0.66 * widthMul * taper0,
          0.66 * widthMul * taper1,
          v0, v1, 0,
          forkHaloCol,
          clamp01(0.55 * fFlicker * (1.0 - v0 * 0.45)),
          clamp01(0.55 * fFlicker * (1.0 - v1 * 0.45))
        );

        pushRibbonSeg(
          fPts[i0], fPts[i0 + 1], fPts[i0 + 2],
          fPts[i1], fPts[i1 + 1], fPts[i1 + 2],
          0.22 * widthMul * taper0,
          0.22 * widthMul * taper1,
          v0, v1, 0,
          forkCoreCol,
          clamp01(0.95 * fFlicker * (1.0 - v0 * 0.35)),
          clamp01(0.95 * fFlicker * (1.0 - v1 * 0.35))
        );
      }
    }

    // 3. Expanding 3D electric ground shockwave rings
    const ringEase1 = easeOutQuart(t);
    const ringRadius1 = 0.65 + ringEase1 * 7.6;
    const ringFade1 = Math.pow(1.0 - t, 1.35) * (0.72 + 0.28 * flicker);
    const ringCol1 = mix3(COL_WHITE_GOLD, strike.ringAccent, 0.38 + cyanMix * 0.35);
    pushGroundShockRing(
      strike.wx, strike.wy + 0.20, strike.wz,
      RING_PRIMARY_SEGS,
      ringRadius1,
      0.58 * (1.0 - t * 0.35) + 0.14,
      0.32 * (1.0 - t * 0.3),
      0.38 * (1.0 - t * 0.55),
      timeSec + strike.age * 3.0,
      ringCol1,
      clamp01(ringFade1 * 0.96)
    );

    const t2 = clamp01((t - 0.08) / 0.92);
    if (t2 > 0) {
      const ringEase2 = easeOutCubic(t2);
      const ringRadius2 = 0.45 + ringEase2 * 5.2;
      const ringFade2 = Math.pow(1.0 - t2, 1.55) * (0.65 + 0.35 * flicker);
      const ringCol2 = mix3(COL_CYAN, COL_GOLD, 0.45);
      pushGroundShockRing(
        strike.wx, strike.wy + 0.32, strike.wz,
        RING_SECONDARY_SEGS,
        ringRadius2,
        0.38 * (1.0 - t2 * 0.45) + 0.1,
        0.24 * (1.0 - t2 * 0.25),
        0.52 * (1.0 - t2 * 0.6),
        timeSec * 1.4 - strike.age * 2.5,
        ringCol2,
        clamp01(ringFade2 * 0.85)
      );
    }

    // Ground glow disc under the Berserk impact point
    const discRadius = 2.8 + ringEase1 * 4.4;
    const discCol = mix3(COL_GOLD, strike.ringAccent, cyanMix * 0.55);
    pushGroundDisc(
      strike.wx, strike.wy + 0.11, strike.wz,
      discRadius,
      discCol,
      clamp01(0.75 * flicker * (1.0 - t * 0.45))
    );

    // 4. Orbiting crackling spark arcs around the Berserk zone
    const arcAlpha = clamp01((1.0 - t * 0.82) * (0.55 + 0.45 * flicker));
    for (let a = 0; a < strike.orbitArcs.length; a++) {
      const arc = strike.orbitArcs[a];
      const orbitAngle = arc.baseAngle + arc.speed * strike.age;
      const rad = arc.radius + easeOutCubic(t) * 1.4;
      const arcCol = a % 2 === 0 ? COL_CYAN : strike.arcAccent;

      let px = 0, py = 0, pz = 0;
      for (let i = 0; i <= ORBIT_ARC_SEGS; i++) {
        const u = i / ORBIT_ARC_SEGS;
        const theta = orbitAngle + (u - 0.5) * arc.arcSpan;
        const wave = Math.sin(u * Math.PI * 3.0 + timeSec * 42.0 + arc.jitterSeed);
        const zig = Math.cos(u * 19.0 - timeSec * 68.0 + arc.jitterSeed);
        const rr = rad + wave * 0.36;
        const nx = strike.wx + Math.cos(theta) * rr;
        const ny = strike.wy + arc.baseHeight + Math.sin(u * Math.PI) * 0.85 + zig * 0.28;
        const nz = strike.wz + Math.sin(theta) * rr;

        if (i > 0) {
          const prevU = (i - 1) / ORBIT_ARC_SEGS;
          const fade0 = Math.sin(prevU * Math.PI);
          const fade1 = Math.sin(u * Math.PI);
          pushRibbonSeg(
            px, py, pz, nx, ny, nz,
            0.28 * (0.6 + 0.5 * fade0),
            0.28 * (0.6 + 0.5 * fade1),
            prevU, u, 0,
            arcCol,
            clamp01(arcAlpha * 0.62 * (0.4 + 0.6 * fade0)),
            clamp01(arcAlpha * 0.62 * (0.4 + 0.6 * fade1))
          );
          pushRibbonSeg(
            px, py, pz, nx, ny, nz,
            0.10, 0.10,
            prevU, u, 0,
            COL_WHITE_GOLD,
            clamp01(arcAlpha * 0.95 * (0.35 + 0.65 * fade0)),
            clamp01(arcAlpha * 0.95 * (0.35 + 0.65 * fade1))
          );
        }
        px = nx; py = ny; pz = nz;
      }
    }

    // 5. Radial flying crackling spark streaks
    const sparkFade = clamp01(1.0 - Math.pow(t, 1.4));
    for (let i = 0; i < strike.sparks.length; i++) {
      const sp = strike.sparks[i];
      // Decelerating ballistic distance with slight swirl
      const dFactor = (1.0 - Math.exp(-sp.drag * strike.age)) / sp.drag;
      const swirl = strike.age * 1.1;
      const hx = strike.wx + sp.vx * dFactor + Math.cos(sp.angle + 1.57) * swirl * 0.4;
      const hy = Math.max(strike.wy + 0.12, strike.wy + 0.45 + sp.vy * dFactor - 12.5 * strike.age * strike.age);
      const hz = strike.wz + sp.vz * dFactor + Math.sin(sp.angle + 1.57) * swirl * 0.4;

      const velScale = Math.exp(-sp.drag * strike.age);
      const tx = hx - sp.vx * velScale * 0.085 * sp.length;
      const ty = Math.max(strike.wy + 0.08, hy - (sp.vy * velScale - 25.0 * strike.age) * 0.055 * sp.length);
      const tz = hz - sp.vz * velScale * 0.085 * sp.length;

      const sCol = sp.isCyan ? COL_CYAN : COL_WHITE_GOLD;
      const sAlpha = clamp01(sparkFade * (0.75 + 0.25 * Math.sin(timeSec * 65.0 + sp.seed)));
      pushRibbonSeg(
        hx, hy, hz,
        tx, ty, tz,
        sp.width * (0.65 + 0.45 * sparkFade),
        sp.width * 0.28,
        0.0, 1.0, 4,
        sCol,
        sAlpha,
        sAlpha * 0.25
      );
    }

    // 6. Blazing impact starburst flare & sky breach flare
    pushBillboard(
      strike.wx, strike.wy + 0.85, strike.wz,
      4.6 + 3.4 * flicker,
      3,
      mix3(COL_WHITE_GOLD, COL_CYAN, cyanMix * 0.35),
      clamp01(0.95 * flicker)
    );

    pushBillboard(
      strike.topX, strike.topY, strike.topZ,
      7.5 + 4.8 * flicker,
      3,
      mix3(COL_CYAN, COL_WHITE_GOLD, 0.45),
      clamp01(0.75 * flicker * (1.0 - t * 0.3))
    );
  }

  function render(vp, camRight, camUp, timeSec) {
    if (strikes.length === 0) return;
    if (!vp || vp.length < 16) return;
    if (typeof gl.isContextLost === 'function' && gl.isContextLost()) return;

    const right = normalizeVec3(camRight, [1, 0, 0]);
    const up = normalizeVec3(camUp, [0, 1, 0]);
    const tSec = Number.isFinite(Number(timeSec)) ? Number(timeSec) : 0;

    ensureVertexCapacity(strikes.length);
    vertCount = 0;
    for (let i = 0; i < strikes.length; i++) {
      emitStrikeVertices(strikes[i], tSec);
    }
    if (vertCount === 0) return;

    // Preserve host WebGL2 state so we integrate cleanly with any 3D renderer
    const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM);
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const prevArrayBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    const prevBlend = gl.isEnabled(gl.BLEND);
    const prevDepthTest = gl.isEnabled(gl.DEPTH_TEST);
    const prevCullFace = gl.isEnabled(gl.CULL_FACE);
    const prevDepthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
    const prevDepthFunc = gl.getParameter(gl.DEPTH_FUNC);
    const prevSrcRgb = gl.getParameter(gl.BLEND_SRC_RGB);
    const prevDstRgb = gl.getParameter(gl.BLEND_DST_RGB);
    const prevSrcAlpha = gl.getParameter(gl.BLEND_SRC_ALPHA);
    const prevDstAlpha = gl.getParameter(gl.BLEND_DST_ALPHA);

    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertexData.subarray(0, vertCount * FLOATS_PER_VERT));

    if (uVP) gl.uniformMatrix4fv(uVP, false, vp);
    if (uCamRight) gl.uniform3f(uCamRight, right[0], right[1], right[2]);
    if (uCamUp) gl.uniform3f(uCamUp, up[0], up[1], up[2]);
    if (uTime) gl.uniform1f(uTime, tSec);

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ZERO, gl.ONE);

    gl.drawArrays(gl.TRIANGLES, 0, vertCount);

    // Restore prior state
    gl.blendFuncSeparate(prevSrcRgb, prevDstRgb, prevSrcAlpha, prevDstAlpha);
    if (!prevBlend) gl.disable(gl.BLEND);
    gl.depthMask(prevDepthMask);
    gl.depthFunc(prevDepthFunc);
    if (!prevDepthTest) gl.disable(gl.DEPTH_TEST);
    if (prevCullFace) gl.enable(gl.CULL_FACE);

    gl.bindVertexArray(prevVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, prevArrayBuf);
    gl.useProgram(prevProgram);
  }

  return {
    trigger,
    update,
    render,
    getFlash() { return flashIntensity; },
    getShake() { return shakeIntensity; },
  };
}

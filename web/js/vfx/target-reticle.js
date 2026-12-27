import { VOLCANO_GLSL } from '../models/volcano-model.js?v=64';

// Terrain-hugging 3D ground targeting reticle for Polis powers.
// Pure WebGL2, zero external dependencies.

const WORLD_SCALE = 1.5;
const HEIGHT_SCALE = 16.5;
const SEA_LEVEL = 0.28;
const SURFACE_LIFT = 0.16;
const RING_SEGMENTS = 96;
const DISC_RADIAL_RINGS = 8;
const DISC_ANGULAR_SEGS = 48;

const VERT_SRC = `#version 300 es
precision highp float;

// aPolar: (angleNorm [0..1], radiusNorm [0..1], kind)
//   kind 0.0 = filled radial AoE dome/disc
//   kind 1.0 = outer segmented glowing ring
//   kind 2.0 = inner crisp counter-rotating ring
//   kind 3.0 = center dot + cardinal ticks
layout(location = 0) in vec3 aPolar;

uniform mat4 uVP;
uniform sampler2D uHeightTex;
${VOLCANO_GLSL}
uniform vec2 uCenterGrid;
uniform float uRadiusGrid;
uniform float uTime;
uniform float uHeightScale;
uniform float uSeaLevel;

out float vAngle;
out float vRadiusNorm;
out float vKind;
out float vEdge;
out float vOnWater;

const float TAU = 6.283185307179586;

float sampleH(vec2 g) {
  vec2 uv = clamp(g, vec2(0.5), vec2(63.5)) / 64.0;
  float cone = volcanoHeight((g - 32.0) * ${WORLD_SCALE.toFixed(2)});
  return max(texture(uHeightTex, uv).r, cone / uHeightScale);
}

void main() {
  float ang = aPolar.x * TAU;
  float rNorm = aPolar.y;
  float kind = aPolar.z;

  float pulse = 1.0 + 0.022 * sin(uTime * 4.4);
  float rScale = uRadiusGrid;

  if (kind > 0.5 && kind < 1.5) {
    // Outer segmented ring hugs exact radius with slight breathing
    float halfBand = clamp(0.18 / max(uRadiusGrid, 1.0), 0.035, 0.12);
    float bandT = rNorm; // 0 = inner edge, 1 = outer edge
    float r = rScale * pulse + mix(-halfBand, halfBand, bandT) * rScale;
    vec2 g = uCenterGrid + vec2(cos(ang), sin(ang)) * r;
    float h = sampleH(g);
    float y = max(h, uSeaLevel) * uHeightScale + ${SURFACE_LIFT.toFixed(2)} + 0.08;
    vEdge = bandT;
    vOnWater = step(h, uSeaLevel);
    vAngle = aPolar.x;
    vRadiusNorm = 1.0;
    vKind = kind;
    gl_Position = uVP * vec4((g.x - 32.0) * ${WORLD_SCALE.toFixed(2)}, y, (g.y - 32.0) * ${WORLD_SCALE.toFixed(2)}, 1.0);
    return;
  }

  if (kind > 1.5 && kind < 2.5) {
    // Secondary thin inner crisp ring
    float baseR = rScale * 0.84;
    float halfBand = clamp(0.08 / max(uRadiusGrid, 1.0), 0.018, 0.06);
    float bandT = rNorm;
    float r = baseR + mix(-halfBand, halfBand, bandT) * rScale;
    vec2 g = uCenterGrid + vec2(cos(ang), sin(ang)) * r;
    float h = sampleH(g);
    float y = max(h, uSeaLevel) * uHeightScale + ${SURFACE_LIFT.toFixed(2)} + 0.05;
    vEdge = bandT;
    vOnWater = step(h, uSeaLevel);
    vAngle = aPolar.x;
    vRadiusNorm = 0.84;
    vKind = kind;
    gl_Position = uVP * vec4((g.x - 32.0) * ${WORLD_SCALE.toFixed(2)}, y, (g.y - 32.0) * ${WORLD_SCALE.toFixed(2)}, 1.0);
    return;
  }

  if (kind > 2.5) {
    // Center dot (rNorm in [0..1]) scaled in world units so it stays crisp
    float dotR = clamp(uRadiusGrid * 0.09, 0.22, 0.55) * rNorm;
    vec2 g = uCenterGrid + vec2(cos(ang), sin(ang)) * dotR;
    float h = sampleH(g);
    float y = max(h, uSeaLevel) * uHeightScale + ${SURFACE_LIFT.toFixed(2)} + 0.14;
    vEdge = rNorm;
    vOnWater = step(h, uSeaLevel);
    vAngle = aPolar.x;
    vRadiusNorm = rNorm;
    vKind = kind;
    gl_Position = uVP * vec4((g.x - 32.0) * ${WORLD_SCALE.toFixed(2)}, y, (g.y - 32.0) * ${WORLD_SCALE.toFixed(2)}, 1.0);
    return;
  }

  // kind 0.0: terrain-hugging radial AoE fill disc
  float r = rScale * rNorm * pulse;
  vec2 g = uCenterGrid + vec2(cos(ang), sin(ang)) * r;
  float h = sampleH(g);
  // Subtle height offset prevents z-fighting on convex hilltops
  float y = max(h, uSeaLevel) * uHeightScale + ${SURFACE_LIFT.toFixed(2)};
  vEdge = rNorm;
  vOnWater = step(h, uSeaLevel);
  vAngle = aPolar.x;
  vRadiusNorm = rNorm;
  vKind = kind;
  gl_Position = uVP * vec4((g.x - 32.0) * ${WORLD_SCALE.toFixed(2)}, y, (g.y - 32.0) * ${WORLD_SCALE.toFixed(2)}, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in float vAngle;
in float vRadiusNorm;
in float vKind;
in float vEdge;
in float vOnWater;

uniform vec3 uColor;
uniform float uTime;

out vec4 fragColor;

const float TAU = 6.283185307179586;

void main() {
  vec3 baseCol = max(uColor, vec3(0.0));
  vec3 brightCol = mix(baseCol, vec3(1.0), 0.48);
  vec3 hotCore = mix(baseCol, vec3(1.0), 0.78);
  float pulse = 0.86 + 0.14 * sin(uTime * 5.0);

  if (vKind > 0.5 && vKind < 1.5) {
    // Outer rotating segmented ring (12 crisp glowing dashes)
    float segCount = 12.0;
    float phase = fract((vAngle - uTime * 0.075) * segCount);
    float dash = smoothstep(0.05, 0.12, phase) * (1.0 - smoothstep(0.68, 0.75, phase));

    // Radial profile: dark subtle halo on edges, bright crisp core in center
    float radial = 1.0 - abs(vEdge * 2.0 - 1.0);
    float core = smoothstep(0.32, 0.88, radial);
    float halo = smoothstep(0.0, 0.55, radial);

    float alpha = (dash * halo * 0.88 + core * dash * 0.12) * pulse;
    if (alpha < 0.01) discard;

    vec3 col = mix(baseCol * 1.08, hotCore, core * 0.78);
    // Slightly boost contrast over bright terrain or water
    col = mix(col, col * 1.08, vOnWater);
    fragColor = vec4(col, alpha);
    return;
  }

  if (vKind > 1.5 && vKind < 2.5) {
    // Inner counter-rotating fine dashed ring + 4 cardinal ticks
    float segCount = 4.0;
    float phase = fract((vAngle + uTime * 0.04) * segCount);
    float arc = smoothstep(0.02, 0.05, phase) * (1.0 - smoothstep(0.30, 0.34, phase));
    float radial = 1.0 - abs(vEdge * 2.0 - 1.0);
    float line = smoothstep(0.15, 0.80, radial);

    float alpha = arc * line * 0.62 * pulse;
    if (alpha < 0.01) discard;

    vec3 col = mix(brightCol, hotCore, line * 0.5);
    fragColor = vec4(col, alpha);
    return;
  }

  if (vKind > 2.5) {
    // Crisp glowing center target dot
    float r = vEdge;
    float core = 1.0 - smoothstep(0.28, 0.58, r);
    float ring = smoothstep(0.62, 0.76, r) * (1.0 - smoothstep(0.84, 1.0, r));
    float alpha = clamp(core * 0.92 + ring * 0.78, 0.0, 1.0) * pulse;
    if (alpha < 0.01) discard;

    vec3 col = mix(baseCol, vec3(1.0), core * 0.65 + ring * 0.3);
    fragColor = vec4(col, alpha);
    return;
  }

  // kind 0.0: translucent terrain-hugging fill with expanding sonar wave
  float r = vRadiusNorm;
  float rimGlow = smoothstep(0.66, 0.98, r) * (1.0 - smoothstep(0.985, 1.0, r));
  float baseFill = mix(0.08, 0.22, r * r);

  // Subtle outward ripple pulse
  float wavePos = fract(uTime * 0.65);
  float waveDist = abs(r - wavePos);
  float wave = exp(-(waveDist * waveDist) / 0.0045) * (1.0 - wavePos) * 0.34;

  // Cardinal crosshair hairlines baked smoothly into the fill disc
  float angRad = vAngle * TAU;
  float cx = abs(cos(angRad)) * r;
  float cy = abs(sin(angRad)) * r;
  float onCross = max(
    (1.0 - smoothstep(0.012, 0.032, cx)) * step(0.18, cy) * (1.0 - step(0.40, cy)),
    (1.0 - smoothstep(0.012, 0.032, cy)) * step(0.18, cx) * (1.0 - step(0.40, cx))
  );

  float alpha = clamp(baseFill + rimGlow * 0.30 + wave + onCross * 0.42, 0.0, 0.72) * pulse;
  vec3 col = mix(baseCol, brightCol, rimGlow * 0.5 + wave * 1.4 + onCross * 0.65);
  fragColor = vec4(col, alpha);
}
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(`TargetReticle shader compile failed: ${log}`);
  }
  return shader;
}

function createProgram(gl, vertSrc, fragSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    throw new Error('TargetReticle failed to allocate shaders');
  }
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'Unknown program link error';
    gl.deleteProgram(prog);
    throw new Error(`TargetReticle program link failed: ${log}`);
  }
  return prog;
}

function pushTri(out, a0, r0, a1, r1, a2, r2, kind) {
  out.push(a0, r0, kind, a1, r1, kind, a2, r2, kind);
}

function buildReticleGeometry() {
  const verts = [];

  // 1. Filled terrain-hugging disc (kind = 0.0)
  for (let ri = 0; ri < DISC_RADIAL_RINGS; ri++) {
    const r0 = ri / DISC_RADIAL_RINGS;
    const r1 = (ri + 1) / DISC_RADIAL_RINGS;
    for (let ai = 0; ai < DISC_ANGULAR_SEGS; ai++) {
      const a0 = ai / DISC_ANGULAR_SEGS;
      const a1 = (ai + 1) / DISC_ANGULAR_SEGS;
      if (ri === 0) {
        pushTri(verts, a0, 0.0, a0, r1, a1, r1, 0.0);
      } else {
        pushTri(verts, a0, r0, a0, r1, a1, r1, 0.0);
        pushTri(verts, a0, r0, a1, r1, a1, r0, 0.0);
      }
    }
  }

  // 2. Outer segmented glowing ring ribbon (kind = 1.0)
  for (let i = 0; i < RING_SEGMENTS; i++) {
    const a0 = i / RING_SEGMENTS;
    const a1 = (i + 1) / RING_SEGMENTS;
    pushTri(verts, a0, 0.0, a0, 1.0, a1, 1.0, 1.0);
    pushTri(verts, a0, 0.0, a1, 1.0, a1, 0.0, 1.0);
  }

  // 3. Inner counter-rotating accent ring ribbon (kind = 2.0)
  for (let i = 0; i < RING_SEGMENTS; i++) {
    const a0 = i / RING_SEGMENTS;
    const a1 = (i + 1) / RING_SEGMENTS;
    pushTri(verts, a0, 0.0, a0, 1.0, a1, 1.0, 2.0);
    pushTri(verts, a0, 0.0, a1, 1.0, a1, 0.0, 2.0);
  }

  // 4. Center glowing dot (kind = 3.0)
  const dotSegs = 24;
  for (let i = 0; i < dotSegs; i++) {
    const a0 = i / dotSegs;
    const a1 = (i + 1) / dotSegs;
    pushTri(verts, a0, 0.0, a0, 1.0, a1, 1.0, 3.0);
  }

  return new Float32Array(verts);
}

/**
 * Creates a WebGL2 terrain-hugging targeting reticle renderer.
 *
 * @param {WebGL2RenderingContext} gl
 * @returns {{
 *   render: (vp: Float32Array|number[], heightTex: WebGLTexture, gx: number, gy: number, radiusGrid: number, colorRgb: Float32Array|number[], timeSec: number, visible: boolean) => void,
 *   dispose: () => void,
 * }}
 */
export function createTargetReticle(gl, volcanoTex = null) {
  if (!gl) {
    return {
      render() {},
      dispose() {},
    };
  }

  const program = createProgram(gl, VERT_SRC, FRAG_SRC);
  const uniforms = {
    uVP: gl.getUniformLocation(program, 'uVP'),
    uHeightTex: gl.getUniformLocation(program, 'uHeightTex'),
    uVolcano: gl.getUniformLocation(program, 'uVolcano'),
    uCenterGrid: gl.getUniformLocation(program, 'uCenterGrid'),
    uRadiusGrid: gl.getUniformLocation(program, 'uRadiusGrid'),
    uTime: gl.getUniformLocation(program, 'uTime'),
    uHeightScale: gl.getUniformLocation(program, 'uHeightScale'),
    uSeaLevel: gl.getUniformLocation(program, 'uSeaLevel'),
    uColor: gl.getUniformLocation(program, 'uColor'),
  };

  const data = buildReticleGeometry();
  const vertexCount = data.length / 3;

  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  let disposed = false;

  function render(vp, heightTex, gx, gy, radiusGrid, colorRgb, timeSec, visible) {
    if (disposed || !visible || !vp || !heightTex) return;
    const cx = Number(gx);
    const cy = Number(gy);
    const r = Number(radiusGrid);
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0.05) {
      return;
    }

    const t = Number.isFinite(timeSec) ? timeSec : 0;
    const cr = colorRgb && Number.isFinite(colorRgb[0]) ? Math.max(0, Math.min(1, colorRgb[0])) : 0.98;
    const cg = colorRgb && Number.isFinite(colorRgb[1]) ? Math.max(0, Math.min(1, colorRgb[1])) : 0.72;
    const cb = colorRgb && Number.isFinite(colorRgb[2]) ? Math.max(0, Math.min(1, colorRgb[2])) : 0.18;

    const prevProg = gl.getParameter(gl.CURRENT_PROGRAM);
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const prevActiveTex = gl.getParameter(gl.ACTIVE_TEXTURE);
    const prevBlend = gl.isEnabled(gl.BLEND);
    const prevDepthTest = gl.isEnabled(gl.DEPTH_TEST);
    const prevCull = gl.isEnabled(gl.CULL_FACE);
    const prevDepthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
    const prevDepthFunc = gl.getParameter(gl.DEPTH_FUNC);
    const prevBlendSrcRgb = gl.getParameter(gl.BLEND_SRC_RGB);
    const prevBlendDstRgb = gl.getParameter(gl.BLEND_DST_RGB);
    const prevBlendSrcA = gl.getParameter(gl.BLEND_SRC_ALPHA);
    const prevBlendDstA = gl.getParameter(gl.BLEND_DST_ALPHA);

    gl.useProgram(program);
    gl.bindVertexArray(vao);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, volcanoTex);
    gl.uniform1i(uniforms.uVolcano, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, heightTex);
    gl.uniform1i(uniforms.uHeightTex, 0);

    gl.uniformMatrix4fv(uniforms.uVP, false, vp);
    gl.uniform2f(uniforms.uCenterGrid, cx, cy);
    gl.uniform1f(uniforms.uRadiusGrid, r);
    gl.uniform1f(uniforms.uTime, t);
    gl.uniform1f(uniforms.uHeightScale, HEIGHT_SCALE);
    gl.uniform1f(uniforms.uSeaLevel, SEA_LEVEL);
    gl.uniform3f(uniforms.uColor, cr, cg, cb);

    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);

    gl.drawArrays(gl.TRIANGLES, 0, vertexCount);

    // Restore caller WebGL state cleanly
    gl.depthMask(prevDepthMask);
    gl.depthFunc(prevDepthFunc);
    if (!prevDepthTest) gl.disable(gl.DEPTH_TEST);
    if (prevCull) gl.enable(gl.CULL_FACE);
    gl.blendFuncSeparate(prevBlendSrcRgb, prevBlendDstRgb, prevBlendSrcA, prevBlendDstA);
    if (!prevBlend) gl.disable(gl.BLEND);
    gl.activeTexture(prevActiveTex);
    gl.bindVertexArray(prevVao);
    gl.useProgram(prevProg);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    gl.deleteBuffer(vbo);
    gl.deleteVertexArray(vao);
    gl.deleteProgram(program);
  }

  return { render, dispose };
}

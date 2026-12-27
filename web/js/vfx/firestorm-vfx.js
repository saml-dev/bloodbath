// Volumetric 3D Firestorm VFX: flickering billboard flame tongues, rising embers,
// and drifting dark smoke puffs above burning terrain cells.
// Pure WebGL2, zero external dependencies, zero per-frame heap allocations.

const GRID_SIZE = 64;
const GRID_LEN = GRID_SIZE * GRID_SIZE;
const HALF_GRID = 32.0;
const WORLD_SCALE = 1.5;
const HEIGHT_SCALE = 16.5;
const SEA_LEVEL = 0.28;
const FIRE_THRESHOLD = 0.12;
const CRATER_BLDG = 7;

const MAX_PARTICLES = 6144;
// Per-instance layout:
//   0..2: world center (x, y, z)
//   3..6: (width, height, age01, type)  type: 0=flame, 1=ember, 2=smoke
//   7..9: (seed, heat, sway)
const FLOATS_PER_PARTICLE = 10;
const STRIDE_BYTES = FLOATS_PER_PARTICLE * 4;

// Unit quad (2 triangles, 6 vertices) in [-0.5, 0.5] x [0, 1]
// Base sits at y = 0 so flame tongues stay anchored to terrain and stretch upward.
const QUAD_VERTS = new Float32Array([
  -0.5, 0.0,
   0.5, 0.0,
   0.5, 1.0,
  -0.5, 0.0,
   0.5, 1.0,
  -0.5, 1.0,
]);

const VERT_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuad;
layout(location = 1) in vec3 aPos;
layout(location = 2) in vec4 aSizeAge;   // x: width, y: height, z: age01, w: type (0 flame, 1 ember, 2 smoke)
layout(location = 3) in vec3 aSeedHeat;  // x: seed, y: heat, z: sway

uniform mat4 uVP;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uTime;

out vec2 vUv;
out float vAge;
out float vType;
out float vSeed;
out float vHeat;

void main() {
  float width = aSizeAge.x;
  float height = aSizeAge.y;
  float age = aSizeAge.z;
  float pType = aSizeAge.w;
  float seed = aSeedHeat.x;
  float heat = aSeedHeat.y;
  float sway = aSeedHeat.z;

  vUv = vec2(aQuad.x + 0.5, aQuad.y);
  vAge = age;
  vType = pType;
  vSeed = seed;
  vHeat = heat;

  vec3 localRight = uCamRight;
  vec3 localUp = uCamUp;

  // Offset vertically depending on particle kind.
  float qx = aQuad.x;
  float qy = aQuad.y;

  if (pType < 0.5) {
    // Flame tongue: anchored at base, top sways and flickers horizontally.
    float bend = sway * 0.28 + sin(uTime * 11.0 + seed * 43.0 + qy * 3.8) * 0.16;
    qx += bend * qy * qy;
  } else if (pType < 1.5) {
    // Rising ember / spark: centered quad rotated slightly toward travel sway.
    qy -= 0.5;
    float ang = sway * 0.55;
    float ca = cos(ang);
    float sa = sin(ang);
    vec3 r = uCamRight * ca + uCamUp * sa;
    vec3 u = -uCamRight * sa + uCamUp * ca;
    localRight = r;
    localUp = u;
  } else {
    // Smoke puff: centered quad with slow tumbling rotation.
    qy -= 0.5;
    float ang = seed * 6.283185 + age * sway * 2.2;
    float ca = cos(ang);
    float sa = sin(ang);
    vec3 r = uCamRight * ca + uCamUp * sa;
    vec3 u = -uCamRight * sa + uCamUp * ca;
    localRight = r;
    localUp = u;
  }

  vec3 worldPos = aPos + localRight * (qx * width) + localUp * (qy * height);
  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
in float vAge;
in float vType;
in float vSeed;
in float vHeat;

uniform float uTime;

out vec4 fragColor;

// Compact deterministic hash for stylized flame lick modulation.
float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

void main() {
  if (vType < 0.5) {
    // === Flame tongue (additive) ===
    float y = vUv.y;
    float x = (vUv.x - 0.5) * 2.0;

    // Animated upward lick waves so each tongue visibly dances.
    float phase = uTime * 9.5 + vSeed * 37.0;
    float wave = sin(y * 7.5 - phase) * 0.14 * y
               + sin(y * 14.0 - phase * 1.45 + vSeed * 11.0) * 0.08 * y;
    float dx = abs(x - wave);

    // Tapered teardrop width profile: plump near bottom, sharp flickering tip.
    float widthProfile = sin(clamp(y, 0.0, 1.0) * 3.14159265);
    widthProfile = pow(max(widthProfile, 0.0), 0.62) * (1.05 - 0.42 * y);
    // Keep base slightly grounded.
    if (y < 0.25) {
      widthProfile = max(widthProfile, 0.52 * (1.0 - y * 0.6));
    }

    float edge = widthProfile - dx;
    float shape = smoothstep(-0.08, 0.22, edge);
    // Soft vertical fade near top tip.
    float tipFade = 1.0 - smoothstep(0.62, 1.0, y);
    float lifeAlpha = sin(clamp(vAge, 0.0, 1.0) * 3.14159265);
    lifeAlpha = pow(max(lifeAlpha, 0.0), 0.55);

    float intensity = shape * (0.45 + 0.55 * tipFade) * (0.55 + 0.45 * lifeAlpha);
    if (intensity < 0.015) discard;

    // Hot white-yellow core -> golden orange -> deep crimson outer lick.
    float core = smoothstep(0.18, 0.72, edge * (1.15 - 0.55 * y));
    vec3 outerCol = vec3(0.92, 0.18, 0.04);
    vec3 midCol = vec3(1.0, 0.56, 0.09);
    vec3 coreCol = vec3(1.0, 0.95, 0.68);

    vec3 col = mix(outerCol, midCol, smoothstep(0.0, 0.55, shape * (1.0 - y * 0.45)));
    col = mix(col, coreCol, core * (1.0 - y * 0.55));

    float flicker = 0.85 + 0.25 * sin(uTime * 19.0 + vSeed * 53.0);
    float alpha = intensity * (0.62 + 0.35 * vHeat) * flicker;
    fragColor = vec4(col * (1.1 + 0.35 * vHeat), clamp(alpha, 0.0, 1.0));
  } else if (vType < 1.5) {
    // === Rising glowing ember / spark (additive) ===
    vec2 p = (vUv - 0.5) * 2.0;
    // Slight vertical elongation for fast-rising spark streak feel.
    p.x *= 1.45;
    float d2 = dot(p, p);
    if (d2 > 1.0) discard;

    float core = exp(-d2 * 6.5);
    float halo = exp(-d2 * 2.2) * 0.55;
    float pulse = 0.75 + 0.25 * sin(uTime * 22.0 + vSeed * 71.0);
    float fade = (1.0 - smoothstep(0.55, 1.0, vAge)) * smoothstep(0.0, 0.12, vAge);

    vec3 col = mix(vec3(1.0, 0.35, 0.04), vec3(1.0, 0.92, 0.48), core);
    float alpha = (core + halo) * fade * pulse * (0.75 + 0.25 * vHeat);
    fragColor = vec4(col * 1.45, clamp(alpha, 0.0, 1.0));
  } else {
    // === Drifting dark stylized smoke puff (normal alpha blend) ===
    vec2 p = (vUv - 0.5) * 2.0;

    // Three overlapping radial lobes for a chunky low-poly / Supercell puff silhouette.
    float l0 = 1.0 - length(p - vec2(0.0, 0.04)) * 1.28;
    float l1 = 1.0 - length(p - vec2(-0.32, -0.14)) * 1.52;
    float l2 = 1.0 - length(p - vec2(0.30, -0.10)) * 1.48;
    float lobe = max(l0, max(l1, l2));
    float mask = smoothstep(0.0, 0.36, lobe);
    if (mask < 0.02) discard;

    // Slight vertical shading so puffs feel volumetric and sunlit.
    float topShade = clamp(vUv.y * 0.85 + 0.15, 0.0, 1.0);
    vec3 darkCol = vec3(0.11, 0.10, 0.12);
    vec3 midCol = vec3(0.24, 0.22, 0.25);
    vec3 col = mix(darkCol, midCol, topShade);

    // Subtle warm under-glow from fire below while smoke is young and low.
    float emberBounce = (1.0 - smoothstep(0.05, 0.42, vAge)) * (1.0 - smoothstep(0.0, 0.62, vUv.y));
    col += vec3(0.65, 0.20, 0.04) * emberBounce * (0.45 + 0.45 * vHeat);

    float lifeFade = smoothstep(0.0, 0.18, vAge) * (1.0 - smoothstep(0.45, 1.0, vAge));
    float alpha = mask * lifeFade * (0.42 + 0.18 * vHeat) * (0.85 + 0.15 * hash11(vSeed * 91.0));
    fragColor = vec4(col, clamp(alpha, 0.0, 0.72));
  }
}
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || "Shader compile error";
    gl.deleteShader(shader);
    throw new Error(`FirestormVfx: ${info}`);
  }
  return shader;
}

function createProgram(gl, vertSrc, fragSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) || "Program link error";
    gl.deleteProgram(program);
    throw new Error(`FirestormVfx: ${info}`);
  }
  return program;
}

// Fast deterministic integer hash -> [0, 1)
function hashFloat(n) {
  let x = (n | 0) * 374761393;
  x = (x ^ (x >>> 13)) | 0;
  x = Math.imul(x, 1274126177);
  x = x ^ (x >>> 16);
  return (x >>> 0) * 2.3283064365386963e-10;
}

function fract(v) {
  return v - Math.floor(v);
}

/**
 * Create a volumetric 3D Firestorm VFX renderer (flames, embers, smoke).
 * @param {WebGL2RenderingContext} gl
 * @returns {{ render: (vp: Float32Array|number[], camRight: Float32Array|number[], camUp: Float32Array|number[], gridFloat: Float32Array, timeSec: number) => void, dispose: () => void }}
 */
export function createFirestormVfx(gl, volcanoSurface = null) {
  const volcanoHeightAt = volcanoSurface?.heightAt || null;
  if (!gl) {
    throw new Error("createFirestormVfx requires a WebGL2RenderingContext");
  }

  const program = createProgram(gl, VERT_SRC, FRAG_SRC);
  const uVP = gl.getUniformLocation(program, "uVP");
  const uCamRight = gl.getUniformLocation(program, "uCamRight");
  const uCamUp = gl.getUniformLocation(program, "uCamUp");
  const uTime = gl.getUniformLocation(program, "uTime");

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  // Static unit quad buffer
  const quadVbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
  gl.bufferData(gl.ARRAY_BUFFER, QUAD_VERTS, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  // Dynamic instanced particle buffers (preallocated, zero per-frame allocations).
  // Kept split by pass so smoke (alpha blend) and flames/embers (additive blend)
  // upload once each without sorting objects on the heap.
  const smokeData = new Float32Array(MAX_PARTICLES * FLOATS_PER_PARTICLE);
  const fireData = new Float32Array(MAX_PARTICLES * FLOATS_PER_PARTICLE);

  const instanceVbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, instanceVbo);
  gl.bufferData(gl.ARRAY_BUFFER, MAX_PARTICLES * STRIDE_BYTES, gl.DYNAMIC_DRAW);

  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, STRIDE_BYTES, 0);
  gl.vertexAttribDivisor(1, 1);

  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, STRIDE_BYTES, 3 * 4);
  gl.vertexAttribDivisor(2, 1);

  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 3, gl.FLOAT, false, STRIDE_BYTES, 7 * 4);
  gl.vertexAttribDivisor(3, 1);

  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  function writeParticle(buf, idx, px, py, pz, w, h, age, type, seed, heat, sway) {
    const o = idx * FLOATS_PER_PARTICLE;
    buf[o] = px;
    buf[o + 1] = py;
    buf[o + 2] = pz;
    buf[o + 3] = w;
    buf[o + 4] = h;
    buf[o + 5] = age;
    buf[o + 6] = type;
    buf[o + 7] = seed;
    buf[o + 8] = heat;
    buf[o + 9] = sway;
  }

  function render(vp, camRight, camUp, gridFloat, timeSec) {
    if (!vp || !camRight || !camUp || !gridFloat || gridFloat.length < GRID_LEN * 4) {
      return;
    }

    const t = Number.isFinite(timeSec) ? timeSec : 0.0;

    // Pass 1: count burning tiles to adapt per-tile density within MAX_PARTICLES.
    let burningCount = 0;
    for (let i = 0; i < GRID_LEN; i++) {
      if (gridFloat[i * 4 + 2] > FIRE_THRESHOLD) {
        burningCount++;
      }
    }
    if (burningCount === 0) {
      return;
    }

    // Determine lush per-tile counts when fire is localized, tapering gracefully
    // if hundreds of tiles burn at once so every cell stays visible under 2048 total.
    let flamesPerTile = 3;
    let embersPerTile = 3;
    let smokePerTile = 2;

    if (burningCount > 1024) {
      flamesPerTile = 1;
      embersPerTile = 0;
      smokePerTile = 0;
    } else if (burningCount > 680) {
      flamesPerTile = 1;
      embersPerTile = 1;
      smokePerTile = 1;
    } else if (burningCount > 400) {
      flamesPerTile = 2;
      embersPerTile = 1;
      smokePerTile = 1;
    } else if (burningCount > 256) {
      flamesPerTile = 2;
      embersPerTile = 2;
      smokePerTile = 1;
    }

    const maxSmokeBudget = MAX_PARTICLES >> 1;
    const maxFireBudget = MAX_PARTICLES;

    // Subtle global breeze direction (slowly shifting XZ drift).
    const windX = 0.55 + 0.18 * Math.sin(t * 0.43);
    const windZ = -0.25 + 0.15 * Math.cos(t * 0.37);

    let smokeCount = 0;
    let fireCount = 0;

    // Pass 2: emit deterministic animated particles for every burning cell.
    for (let i = 0; i < GRID_LEN; i++) {
      const base = i * 4;
      const fx = gridFloat[base + 2];
      if (fx <= FIRE_THRESHOLD) continue;

      const gx = i & 63;
      const gy = i >> 6;
      const height = gridFloat[base];
      const bldg = gridFloat[base + 3];
      const isCrater = Math.abs(bldg - CRATER_BLDG) < 0.25;

      // Normalized fire heat in [0, 1], extra boost for craters.
      const heatRaw = Math.min(1.0, Math.max(0.0, (fx - FIRE_THRESHOLD) / (1.0 - FIRE_THRESHOLD)));
      const heat = isCrater ? Math.min(1.0, heatRaw * 1.25 + 0.2) : heatRaw;

      const cellX = (gx - HALF_GRID) * WORLD_SCALE;
      const cellZ = (gy - HALF_GRID) * WORLD_SCALE;
      const terrainY = Math.max(height, SEA_LEVEL) * HEIGHT_SCALE;
      const baseY = volcanoHeightAt ? Math.max(terrainY, volcanoHeightAt(cellX, cellZ)) : terrainY;

      const tileSeed = hashFloat(i * 17 + 3);

      // --- Drifting dark smoke puffs ---
      for (let s = 0; s < smokePerTile && smokeCount < maxSmokeBudget; s++) {
        const seed = hashFloat(i * 97 + s * 31 + 11);
        const speed = 0.26 + seed * 0.16;
        const age = fract(t * speed + seed + tileSeed);

        const riseH = (2.8 + heat * 2.6 + (isCrater ? 1.1 : 0.0)) * age;
        const swirl = Math.sin(t * 1.7 + seed * 29.0 + age * 4.5) * 0.35 * age;
        const ox = (hashFloat(i * 53 + s * 19 + 5) - 0.5) * 0.55;
        const oz = (hashFloat(i * 71 + s * 23 + 7) - 0.5) * 0.55;

        const px = cellX + ox + windX * riseH * 0.58 + swirl;
        const py = baseY + 0.75 + riseH;
        const pz = cellZ + oz + windZ * riseH * 0.58 + swirl * 0.6;

        const puffScale = (0.72 + age * 1.35) * (0.65 + 0.55 * heat);
        const sway = (seed - 0.5) * 2.0;

        writeParticle(smokeData, smokeCount++, px, py, pz, puffScale, puffScale * 0.92, age, 2.0, seed, heat, sway);
      }

      // --- Flickering 3D billboard flame tongues ---
      for (let f = 0; f < flamesPerTile && fireCount < maxFireBudget; f++) {
        const seed = hashFloat(i * 131 + f * 41 + 17);
        const speed = 0.95 + seed * 0.65;
        const age = fract(t * speed + seed * 1.7 + tileSeed);

        const spread = isCrater ? 0.68 : 0.52;
        const ox = (hashFloat(i * 37 + f * 13 + 2) - 0.5) * spread;
        const oz = (hashFloat(i * 59 + f * 29 + 9) - 0.5) * spread;

        // Slight vertical bobbing as each flame tongue pulses.
        const py = baseY - 0.08 + age * 0.28 * (0.5 + heat);
        const px = cellX + ox + windX * 0.08;
        const pz = cellZ + oz + windZ * 0.08;

        const pulse = 0.84 + 0.26 * Math.sin(t * (10.0 + seed * 7.0) + seed * 31.0);
        const w = (0.68 + 0.42 * heat + (isCrater ? 0.18 : 0.0)) * (0.85 + 0.35 * seed) * pulse;
        const h = (1.15 + 1.15 * heat + (isCrater ? 0.55 : 0.0)) * (0.78 + 0.45 * seed) * pulse;
        const sway = (seed - 0.5) * 2.0 + windX * 0.5;

        writeParticle(fireData, fireCount++, px, py, pz, w, h, age, 0.0, seed, heat, sway);
      }

      // --- Rising glowing orange embers & sparks ---
      for (let e = 0; e < embersPerTile && fireCount < maxFireBudget; e++) {
        const seed = hashFloat(i * 193 + e * 61 + 23);
        const speed = 0.48 + seed * 0.46;
        const age = fract(t * speed + seed * 2.3 + tileSeed);

        const ox = (hashFloat(i * 43 + e * 17 + 1) - 0.5) * 0.65;
        const oz = (hashFloat(i * 83 + e * 37 + 4) - 0.5) * 0.65;
        const travelY = (2.6 + heat * 2.8) * age;
        const spiralR = 0.25 + 0.55 * age;
        const spiralA = t * (3.2 + seed * 2.5) + seed * 37.0 + age * 6.0;

        const px = cellX + ox + Math.cos(spiralA) * spiralR + windX * travelY * 0.32;
        const py = baseY + 0.35 + travelY;
        const pz = cellZ + oz + Math.sin(spiralA) * spiralR + windZ * travelY * 0.32;

        const sparkSize = (0.14 + 0.16 * heat) * (1.0 - 0.45 * age);
        const sway = Math.cos(spiralA) * 0.65;

        writeParticle(fireData, fireCount++, px, py, pz, sparkSize, sparkSize * 1.45, age, 1.0, seed, heat, sway);
      }
    }

    if (smokeCount === 0 && fireCount === 0) {
      return;
    }

    // Save minimal GL state we modify.
    const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM);
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const prevBlend = gl.isEnabled(gl.BLEND);
    const prevDepthTest = gl.isEnabled(gl.DEPTH_TEST);
    const prevDepthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
    const prevCull = gl.isEnabled(gl.CULL_FACE);
    const prevBlendSrcRGB = gl.getParameter(gl.BLEND_SRC_RGB);
    const prevBlendDstRGB = gl.getParameter(gl.BLEND_DST_RGB);
    const prevBlendSrcA = gl.getParameter(gl.BLEND_SRC_ALPHA);
    const prevBlendDstA = gl.getParameter(gl.BLEND_DST_ALPHA);

    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceVbo);

    gl.uniformMatrix4fv(uVP, false, vp);
    gl.uniform3f(uCamRight, camRight[0], camRight[1], camRight[2]);
    gl.uniform3f(uCamUp, camUp[0], camUp[1], camUp[2]);
    gl.uniform1f(uTime, t);

    gl.enable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);

    // Draw 1: Dark drifting smoke puffs (standard alpha blend).
    if (smokeCount > 0) {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, smokeData, 0, smokeCount * FLOATS_PER_PARTICLE);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, smokeCount);
    }

    // Draw 2: Luminous flame tongues + rising embers (additive glow blend).
    if (fireCount > 0) {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, fireData, 0, fireCount * FLOATS_PER_PARTICLE);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, fireCount);
    }

    // Restore prior GL state cleanly.
    gl.depthMask(prevDepthMask);
    if (!prevBlend) gl.disable(gl.BLEND);
    if (!prevDepthTest) gl.disable(gl.DEPTH_TEST);
    if (prevCull) gl.enable(gl.CULL_FACE);
    gl.blendFuncSeparate(prevBlendSrcRGB, prevBlendDstRGB, prevBlendSrcA, prevBlendDstA);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindVertexArray(prevVao);
    gl.useProgram(prevProgram);
  }

  function dispose() {
    gl.deleteBuffer(quadVbo);
    gl.deleteBuffer(instanceVbo);
    gl.deleteVertexArray(vao);
    gl.deleteProgram(program);
  }

  return { render, dispose };
}

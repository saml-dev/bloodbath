// Volumetric 3D Firestorm VFX: GPU-animated flickering billboard flame tongues,
// rising embers, and drifting dark smoke puffs above burning terrain cells.
// Static per-cell particle seeds upload ONLY on syncFromGrid() (when sim steps),
// eliminating 100% of 120fps CPU grid scanning & 245KB/frame GPU buffer uploads!

const GRID_SIZE = 64;
const GRID_LEN = GRID_SIZE * GRID_SIZE;
const HALF_GRID = 32.0;
const WORLD_SCALE = 1.5;
const HEIGHT_SCALE = 16.5;
const SEA_LEVEL = 0.28;
const FIRE_THRESHOLD = 0.12;
const CRATER_BLDG = 7;

const MAX_SMOKE = 3072;
const MAX_FIRE = 6144;
// Per-instance static seed layout (10 floats = 40 bytes):
//   loc 1 (vec4): basePos.xyz, speed
//   loc 2 (vec4): baseW, baseH, phase, type (0=flame, 1=ember, 2=smoke)
//   loc 3 (vec2): seed, packedHeatCrater (heat + isCrater*2.0)
const FLOATS_PER_PARTICLE = 10;
const STRIDE_BYTES = FLOATS_PER_PARTICLE * 4;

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
layout(location = 1) in vec4 aBaseSpeed; // xyz = anchored cell pos, w = cycle speed
layout(location = 2) in vec4 aSizeType;  // x = baseW, y = baseH, z = phase, w = type (0/1/2)
layout(location = 3) in vec2 aSeedHeat;  // x = seed, y = heat (+2.0 if crater)

uniform mat4 uVP;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec4 uFocus; // xy = focus world xz, z = active (0/1), w = unused
uniform float uTime;

out vec2 vUv;
out float vAge;
out float vType;
out float vSeed;
out float vHeat;

void main() {
  vec3 basePos = aBaseSpeed.xyz;
  float speed = aBaseSpeed.w;
  float baseW = aSizeType.x;
  float baseH = aSizeType.y;
  float phase = aSizeType.z;
  float pType = aSizeType.w;
  float seed = aSeedHeat.x;
  float isCrater = step(1.5, aSeedHeat.y);
  float heat = aSeedHeat.y - isCrater * 2.0;

  float age = fract(uTime * speed + phase);
  float windX = 0.55 + 0.18 * sin(uTime * 0.43);
  float windZ = -0.25 + 0.15 * cos(uTime * 0.37);

  // Keep the foreground clear during the last-islander close-up.
  float clearance = uFocus.z > 0.5
    ? min(1.0, 0.12 + length(basePos.xz - uFocus.xy) * 0.095)
    : 1.0;

  vec3 pos = basePos;
  float width = baseW;
  float height = baseH;
  float sway = (seed - 0.5) * 2.0;

  vec3 localRight = uCamRight;
  vec3 localUp = uCamUp;
  float qx = aQuad.x;
  float qy = aQuad.y;

  if (pType < 0.5) {
    // Flame tongue anchored at terrain, pulsing & swaying with wide per-flame bend variance
    float bendFreq = 7.5 + fract(seed * 29.17) * 9.5;
    float waveLen = 2.6 + fract(seed * 13.73) * 3.1;
    float bendBias = (fract(seed * 17.31) - 0.5) * 2.0;
    float pulse = 0.80 + 0.32 * sin(uTime * (8.5 + seed * 9.5) + seed * 47.0);
    pos.x += windX * 0.09;
    pos.y += -0.10 + age * 0.32 * (0.45 + heat);
    pos.z += windZ * 0.09;
    width *= pulse * clearance;
    height *= (0.78 + 0.44 * fract(seed * 41.9)) * pulse * clearance;
    float bend = (sway * 0.65 + windX * 0.45) * 0.42
               + sin(uTime * bendFreq + seed * 63.0 + qy * waveLen) * (0.20 + 0.18 * abs(bendBias));
    qx += bend * qy * qy;
  } else if (pType < 1.5) {
    // Rising glowing ember spiraling upward
    float travelY = (2.6 + heat * 2.8) * age;
    float spiralR = 0.25 + 0.55 * age;
    float spiralA = uTime * (3.2 + seed * 2.5) + seed * 37.0 + age * 6.0;
    pos.x += cos(spiralA) * spiralR + windX * travelY * 0.32;
    pos.y += 0.35 + travelY;
    pos.z += sin(spiralA) * spiralR + windZ * travelY * 0.32;
    float s = (1.0 - 0.45 * age);
    width *= s;
    height *= s;
    qy -= 0.5;
    float ang = cos(spiralA) * 0.3575;
    float ca = cos(ang), sa = sin(ang);
    localRight = uCamRight * ca + uCamUp * sa;
    localUp = -uCamRight * sa + uCamUp * ca;
  } else {
    // Drifting dark smoke puff expanding as it rises
    float riseH = (2.8 + heat * 2.6 + isCrater * 1.1) * age;
    float swirl = sin(uTime * 1.7 + seed * 29.0 + age * 4.5) * 0.35 * age;
    pos.x += windX * riseH * 0.58 + swirl;
    pos.y += 0.75 + riseH;
    pos.z += windZ * riseH * 0.58 + swirl * 0.6;
    float puffScale = (0.72 + age * 1.35) * clearance;
    width *= puffScale;
    height *= puffScale;
    qy -= 0.5;
    float ang = seed * 6.283185 + age * sway * 2.2;
    float ca = cos(ang), sa = sin(ang);
    localRight = uCamRight * ca + uCamUp * sa;
    localUp = -uCamRight * sa + uCamUp * ca;
  }

  vUv = vec2(aQuad.x + 0.5, aQuad.y);
  vAge = age;
  vType = pType;
  vSeed = seed;
  vHeat = heat;

  vec3 worldPos = pos + localRight * (qx * width) + localUp * (qy * height);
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

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

void main() {
  if (vType < 0.5) {
    float y = vUv.y;
    float x = (vUv.x - 0.5) * 2.0;

    float hueShift = fract(vSeed * 19.37);
    float speedVar = 7.5 + fract(vSeed * 31.13) * 6.5;
    float phase = uTime * speedVar + vSeed * 53.0;
    float wave = sin(y * (6.0 + hueShift * 4.0) - phase) * 0.17 * y
               + sin(y * 14.0 - phase * 1.45 + vSeed * 11.0) * 0.09 * y;
    float dx = abs(x - wave);

    float widthProfile = sin(clamp(y, 0.0, 1.0) * 3.14159265);
    widthProfile = pow(max(widthProfile, 0.0), 0.62) * (1.05 - 0.44 * y);
    if (y < 0.25) {
      widthProfile = max(widthProfile, 0.50 * (1.0 - y * 0.6));
    }

    float edge = widthProfile - dx;
    float shape = smoothstep(-0.08, 0.22, edge);
    float tipFade = 1.0 - smoothstep(0.60, 1.0, y);
    float lifeAlpha = sin(clamp(vAge, 0.0, 1.0) * 3.14159265);
    lifeAlpha = pow(max(lifeAlpha, 0.0), 0.55);

    float intensity = shape * (0.42 + 0.58 * tipFade) * (0.50 + 0.50 * lifeAlpha);
    if (intensity < 0.015) discard;

    float core = smoothstep(0.28, 0.84, edge * (1.04 - 0.62 * y));
    vec3 outerCol = mix(vec3(0.78, 0.07, 0.015), vec3(0.95, 0.17, 0.025), hueShift);
    vec3 midCol = vec3(1.0, 0.34 + 0.18 * hueShift, 0.03);
    vec3 coreCol = vec3(1.0, 0.78 + 0.14 * hueShift, 0.26 + 0.16 * hueShift);

    vec3 col = mix(outerCol, midCol, smoothstep(0.0, 0.62, shape * (1.0 - y * 0.48)));
    col = mix(col, coreCol, core * (1.0 - y * 0.58));

    float flicker = 0.82 + 0.28 * sin(uTime * (15.0 + hueShift * 10.0) + vSeed * 53.0);
    float alpha = intensity * (0.34 + 0.20 * vHeat) * flicker;
    fragColor = vec4(col * (0.86 + 0.20 * vHeat), clamp(alpha, 0.0, 0.60));
  } else if (vType < 1.5) {
    vec2 p = (vUv - 0.5) * 2.0;
    p.x *= 1.45;
    float d2 = dot(p, p);
    if (d2 > 1.0) discard;

    float core = exp(-d2 * 6.5);
    float halo = exp(-d2 * 2.2) * 0.50;
    float pulse = 0.75 + 0.25 * sin(uTime * 22.0 + vSeed * 71.0);
    float fade = (1.0 - smoothstep(0.55, 1.0, vAge)) * smoothstep(0.0, 0.12, vAge);

    vec3 col = mix(vec3(1.0, 0.30, 0.03), vec3(1.0, 0.84, 0.34), core);
    float alpha = (core + halo) * fade * pulse * (0.58 + 0.22 * vHeat);
    fragColor = vec4(col * 1.15, clamp(alpha, 0.0, 0.75));
  } else {
    vec2 p = (vUv - 0.5) * 2.0;
    float l0 = 1.0 - length(p - vec2(0.0, 0.04)) * 1.28;
    float l1 = 1.0 - length(p - vec2(-0.32, -0.14)) * 1.52;
    float l2 = 1.0 - length(p - vec2(0.30, -0.10)) * 1.48;
    float lobe = max(l0, max(l1, l2));
    float mask = smoothstep(0.0, 0.36, lobe);
    if (mask < 0.02) discard;

    float topShade = clamp(vUv.y * 0.85 + 0.15, 0.0, 1.0);
    vec3 darkCol = vec3(0.11, 0.10, 0.12);
    vec3 midCol = vec3(0.24, 0.22, 0.25);
    vec3 col = mix(darkCol, midCol, topShade);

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
    const info = gl.getShaderInfoLog(shader) || 'Shader compile error';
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
    const info = gl.getProgramInfoLog(program) || 'Program link error';
    gl.deleteProgram(program);
    throw new Error(`FirestormVfx: ${info}`);
  }
  return program;
}

function hashFloat(n) {
  let x = (n | 0) * 374761393;
  x = (x ^ (x >>> 13)) | 0;
  x = Math.imul(x, 1274126177);
  x = x ^ (x >>> 16);
  return (x >>> 0) * 2.3283064365386963e-10;
}

export function createFirestormVfx(gl, volcanoSurface = null) {
  const volcanoHeightAt = volcanoSurface?.heightAt || null;
  if (!gl) {
    throw new Error('createFirestormVfx requires a WebGL2RenderingContext');
  }

  const program = createProgram(gl, VERT_SRC, FRAG_SRC);
  const uVP = gl.getUniformLocation(program, 'uVP');
  const uCamRight = gl.getUniformLocation(program, 'uCamRight');
  const uCamUp = gl.getUniformLocation(program, 'uCamUp');
  const uFocus = gl.getUniformLocation(program, 'uFocus');
  const uTime = gl.getUniformLocation(program, 'uTime');

  const quadVbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
  gl.bufferData(gl.ARRAY_BUFFER, QUAD_VERTS, gl.STATIC_DRAW);

  function makeLayerVao(maxCount) {
    const data = new Float32Array(maxCount * FLOATS_PER_PARTICLE);
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, STRIDE_BYTES, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, STRIDE_BYTES, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, STRIDE_BYTES, 32);
    gl.vertexAttribDivisor(3, 1);

    gl.bindVertexArray(null);
    return { vao, vbo, data, count: 0 };
  }

  const smokeLayer = makeLayerVao(MAX_SMOKE);
  const fireLayer = makeLayerVao(MAX_FIRE);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  function writeSeed(buf, idx, px, py, pz, speed, w, h, phase, type, seed, packedHeat) {
    const o = idx * FLOATS_PER_PARTICLE;
    buf[o] = px;
    buf[o + 1] = py;
    buf[o + 2] = pz;
    buf[o + 3] = speed;
    buf[o + 4] = w;
    buf[o + 5] = h;
    buf[o + 6] = phase;
    buf[o + 7] = type;
    buf[o + 8] = seed;
    buf[o + 9] = packedHeat;
  }

  // Called ONLY when simulation ticks & burning cells exist (<=30Hz instead of 120Hz!)
  function syncFromGrid(gridFloat) {
    if (!gridFloat || gridFloat.length < GRID_LEN * 4) {
      smokeLayer.count = 0;
      fireLayer.count = 0;
      return;
    }

    let burningCount = 0;
    for (let i = 0; i < GRID_LEN; i++) {
      if (gridFloat[(i << 2) + 2] > FIRE_THRESHOLD) burningCount++;
    }
    if (burningCount === 0) {
      smokeLayer.count = 0;
      fireLayer.count = 0;
      return;
    }

    let flamesPerTile = 3;
    let embersPerTile = 3;
    let smokePerTile = 2;
    if (burningCount > 1024) {
      flamesPerTile = 1; embersPerTile = 0; smokePerTile = 0;
    } else if (burningCount > 680) {
      flamesPerTile = 1; embersPerTile = 1; smokePerTile = 1;
    } else if (burningCount > 400) {
      flamesPerTile = 2; embersPerTile = 1; smokePerTile = 1;
    } else if (burningCount > 256) {
      flamesPerTile = 2; embersPerTile = 2; smokePerTile = 1;
    }

    let sCount = 0;
    let fCount = 0;
    const sData = smokeLayer.data;
    const fData = fireLayer.data;

    for (let i = 0; i < GRID_LEN; i++) {
      const base = i << 2;
      const fx = gridFloat[base + 2];
      if (fx <= FIRE_THRESHOLD) continue;

      const gx = i & 63;
      const gy = i >> 6;
      const height = gridFloat[base];
      const bldg = gridFloat[base + 3];
      const isCrater = Math.abs(bldg - CRATER_BLDG) < 0.25 ? 1 : 0;

      const heatRaw = Math.min(1.0, Math.max(0.0, (fx - FIRE_THRESHOLD) / (1.0 - FIRE_THRESHOLD)));
      const heat = isCrater ? Math.min(1.0, heatRaw * 1.25 + 0.2) : heatRaw;
      const packedHeat = heat + isCrater * 2.0;

      const cellX = (gx - HALF_GRID) * WORLD_SCALE;
      const cellZ = (gy - HALF_GRID) * WORLD_SCALE;
      const terrainY = Math.max(height, SEA_LEVEL) * HEIGHT_SCALE;
      const volcY = volcanoHeightAt ? volcanoHeightAt(cellX, cellZ) : -1e9;
      // Suppress wildfire billboards on steep volcano cone slopes so candles don't crawl up the rock walls.
      if (volcanoHeightAt && volcY > terrainY + 1.5) continue;
      const baseY = Math.max(terrainY, volcY);
      const tileSeed = hashFloat(i * 17 + 3);

      for (let s = 0; s < smokePerTile && sCount < MAX_SMOKE; s++) {
        const seed = hashFloat(i * 97 + s * 31 + 11);
        const ox = (hashFloat(i * 53 + s * 19 + 5) - 0.5) * 1.44;
        const oz = (hashFloat(i * 71 + s * 23 + 7) - 0.5) * 1.44;
        const scaleBase = 0.65 + 0.55 * heat;
        writeSeed(
          sData, sCount++,
          cellX + ox, baseY, cellZ + oz,
          0.26 + seed * 0.16,
          scaleBase, scaleBase * 0.92,
          seed + tileSeed, 2.0, seed, packedHeat
        );
      }

      const spread = 1.44; // +-0.72 across the full 1.5-unit cell
      for (let f = 0; f < flamesPerTile && fCount < MAX_FIRE; f++) {
        const seed = hashFloat(i * 131 + f * 41 + 17);
        const sizeRand = hashFloat(i * 151 + f * 59 + 29);
        const speedRand = hashFloat(i * 167 + f * 47 + 31);
        const phaseRand = hashFloat(i * 179 + f * 73 + 37);
        const ox = (hashFloat(i * 37 + f * 13 + 2) - 0.5) * spread;
        const oz = (hashFloat(i * 59 + f * 29 + 9) - 0.5) * spread;
        const w = (0.66 + 0.42 * heat + (isCrater ? 0.16 : 0.0)) * (0.68 + 0.62 * sizeRand);
        const h = (1.10 + 1.15 * heat + (isCrater ? 0.52 : 0.0)) * (0.58 + 0.96 * seed);
        writeSeed(
          fData, fCount++,
          cellX + ox, baseY, cellZ + oz,
          0.70 + speedRand * 0.95,
          w, h,
          phaseRand + tileSeed, 0.0, seed, packedHeat
        );
      }

      for (let e = 0; e < embersPerTile && fCount < MAX_FIRE; e++) {
        const seed = hashFloat(i * 193 + e * 61 + 23);
        const ox = (hashFloat(i * 43 + e * 17 + 1) - 0.5) * 1.44;
        const oz = (hashFloat(i * 83 + e * 37 + 4) - 0.5) * 1.44;
        const sparkSize = 0.14 + 0.16 * heat;
        writeSeed(
          fData, fCount++,
          cellX + ox, baseY, cellZ + oz,
          0.48 + seed * 0.46,
          sparkSize, sparkSize * 1.45,
          seed * 2.3 + tileSeed, 1.0, seed, packedHeat
        );
      }
    }

    smokeLayer.count = sCount;
    fireLayer.count = fCount;

    if (sCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, smokeLayer.vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, sData, 0, sCount * FLOATS_PER_PARTICLE);
    }
    if (fCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, fireLayer.vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, fData, 0, fCount * FLOATS_PER_PARTICLE);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  function render(vp, camRight, camUp, timeSec, focus = null) {
    if (!vp || !camRight || !camUp) return;
    if (smokeLayer.count === 0 && fireLayer.count === 0) return;

    const t = Number.isFinite(timeSec) ? timeSec : 0.0;

    gl.useProgram(program);
    gl.uniformMatrix4fv(uVP, false, vp);
    gl.uniform3f(uCamRight, camRight[0], camRight[1], camRight[2]);
    gl.uniform3f(uCamUp, camUp[0], camUp[1], camUp[2]);
    if (focus) gl.uniform4f(uFocus, focus.wx, focus.wz, 1.0, 0.0);
    else gl.uniform4f(uFocus, 0.0, 0.0, 0.0, 0.0);
    gl.uniform1f(uTime, t);

    gl.enable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);

    if (smokeLayer.count > 0) {
      gl.bindVertexArray(smokeLayer.vao);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, smokeLayer.count);
    }

    if (fireLayer.count > 0) {
      gl.bindVertexArray(fireLayer.vao);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, fireLayer.count);
    }

    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  function warm(vp, camRight, camUp) {
    if (!vp) return;
    gl.useProgram(program);
    gl.uniformMatrix4fv(uVP, false, vp);
    gl.uniform3f(uCamRight, camRight[0], camRight[1], camRight[2]);
    gl.uniform3f(uCamUp, camUp[0], camUp[1], camUp[2]);
    gl.uniform4f(uFocus, 0, 0, 0, 0);
    gl.uniform1f(uTime, 0);
    gl.enable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(smokeLayer.vao);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 1);
    gl.bindVertexArray(fireLayer.vao);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 1);
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  function dispose() {
    gl.deleteBuffer(quadVbo);
    gl.deleteBuffer(smokeLayer.vbo);
    gl.deleteBuffer(fireLayer.vbo);
    gl.deleteVertexArray(smokeLayer.vao);
    gl.deleteVertexArray(fireLayer.vao);
    gl.deleteProgram(program);
  }

  return { syncFromGrid, render, warm, dispose };
}

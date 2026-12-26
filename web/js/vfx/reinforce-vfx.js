/**
 * Reinforce 3D VFX — Heroic Sky-Beam, Shockwave Rings, Radial Dust Puffs,
 * and Planted Fluttering War Banner.
 *
 * Pure WebGL2, zero external dependencies.
 * Matches CONTRACT_3D.md lighting, kingdom palette, and partId conventions.
 */

const KINGDOM_COLORS = [
  [0.95, 0.24, 0.26], // 0 Crimson
  [0.20, 0.52, 0.98], // 1 Azure
  [0.98, 0.69, 0.08], // 2 Gold
  [0.08, 0.78, 0.50], // 3 Emerald
];

const MAX_EFFECTS = 64;
const BEAM_HEIGHT = 38.0;
const IMPACT_TIME = 0.30;      // Seconds until beam/banner slam into hillside
const BEAM_FADE_END = 1.65;    // Beam finishes narrowing & fading
const PLANT_DURATION = 8.0;    // Firmly planted duration after impact
const SINK_DURATION = 0.85;    // Smooth sink into hillside
const TOTAL_DURATION = IMPACT_TIME + PLANT_DURATION + SINK_DURATION;
const PUFFS_PER_EFFECT = 14;
const BANNER_BASE_SCALE = 1.28;

// ---------------------------------------------------------------------------
// Shader compilation helpers
// ---------------------------------------------------------------------------
function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`reinforce-vfx shader compile failed: ${info}`);
  }
  return shader;
}

function createProgram(gl, vsSource, fsSource) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`reinforce-vfx program link failed: ${info}`);
  }
  return prog;
}

// ---------------------------------------------------------------------------
// Shaders: Planted War Banner (solid, lit, partId=6 cloth ripple)
// ---------------------------------------------------------------------------
const BANNER_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aColor;
layout(location = 3) in float aPartId;

uniform mat4 uVP;
uniform vec3 uOrigin;
uniform vec3 uKingdomColor;
uniform float uTime;
uniform float uScaleY;
uniform float uScaleXZ;
uniform float uYaw;
uniform float uTilt;
uniform float uPhase;

out vec3 vNormal;
out vec3 vColor;
out vec3 vWorldPos;
out float vPartId;

void main() {
  vec3 p = aPos;
  vec3 n = aNormal;

  // Waving swallowtail cloth (partId == 6), pinned along pole edge (x <= 0.05)
  if (aPartId > 5.5 && aPartId < 6.5) {
    float pin = clamp((p.x - 0.05) / 1.45, 0.0, 1.0);
    float pinPow = pin * pin;
    float w1 = sin(p.x * 4.2 - uTime * 8.5 + uPhase);
    float w2 = sin(p.x * 8.0 - uTime * 13.0 + p.y * 2.1 + uPhase * 1.7) * 0.35;
    float flutter = (w1 + w2) * 0.24 * pinPow;
    p.z += flutter;
    p.y += sin(p.x * 3.4 - uTime * 6.2 + uPhase * 0.8) * 0.065 * pinPow;
    // Slight normal tilt so light catches ripples cleanly
    float dWave = cos(p.x * 4.2 - uTime * 8.5 + uPhase) * 0.9 * pin;
    n = normalize(n + vec3(-dWave * 0.35, 0.0, dWave * 0.20));
  }

  // Non-uniform squash/stretch for heavy landing thud
  p.x *= uScaleXZ;
  p.z *= uScaleXZ;
  p.y *= uScaleY;

  // Subtle landing wobble tilt around Z axis
  float ct = cos(uTilt);
  float st = sin(uTilt);
  vec3 pt = vec3(p.x * ct - p.y * st, p.x * st + p.y * ct, p.z);
  vec3 nt = vec3(n.x * ct - n.y * st, n.x * st + n.y * ct, n.z);

  // Rotate around Y by yaw so banners face naturally into the breeze
  float cy = cos(uYaw);
  float sy = sin(uYaw);
  vec3 pr = vec3(pt.x * cy + pt.z * sy, pt.y, -pt.x * sy + pt.z * cy);
  vec3 nr = vec3(nt.x * cy + nt.z * sy, nt.y, -nt.x * sy + nt.z * cy);

  vec3 worldPos = uOrigin + pr;
  vWorldPos = worldPos;
  vNormal = normalize(nr);
  vPartId = aPartId;

  // Apply kingdom tint to cloth (partId 6) and primary tint (partId 1)
  if ((aPartId > 0.5 && aPartId < 1.5) || (aPartId > 5.5 && aPartId < 6.5)) {
    vColor = aColor * mix(uKingdomColor, vec3(1.0), 0.08);
  } else {
    vColor = aColor;
  }

  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const BANNER_FS = `#version 300 es
precision highp float;

in vec3 vNormal;
in vec3 vColor;
in vec3 vWorldPos;
in float vPartId;

out vec4 outColor;

void main() {
  vec3 N = normalize(vNormal);
  // Flip normal for double-sided cloth facets facing away
  if (!gl_FrontFacing && vPartId > 5.5 && vPartId < 6.5) {
    N = -N;
  }

  vec3 sunDir = normalize(vec3(0.55, 0.85, 0.42));
  float ndl = max(dot(N, sunDir), 0.0);

  // Warm golden key light + cool sky hemisphere fill + soft rim light
  vec3 sunLight = vec3(1.0, 0.95, 0.84) * (ndl * 0.88);
  float hemi = N.y * 0.5 + 0.5;
  vec3 ambient = mix(vec3(0.28, 0.30, 0.34), vec3(0.52, 0.62, 0.78), hemi) * 0.58;

  // Subtle upward bounce rim
  float rim = pow(clamp(1.0 - max(N.y * 0.5 + 0.5, 0.0), 0.0, 1.0), 2.0) * 0.22;
  vec3 color = vColor * (ambient + sunLight) + vec3(1.0, 0.96, 0.85) * rim * 0.35;

  // Gentle cloth translucency boost so banners read vividly on hillsides
  if (vPartId > 5.5 && vPartId < 6.5) {
    color += vColor * (0.14 + 0.12 * ndl);
  }

  outColor = vec4(color, 1.0);
}
`;

// ---------------------------------------------------------------------------
// Shaders: Sky-Beam Column (additive translucent glowing light shaft)
// ---------------------------------------------------------------------------
const BEAM_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos; // unit cylinder: x,z on radius 1, y in [0..1]

uniform mat4 uVP;
uniform vec3 uBasePos;
uniform float uRadius;
uniform float uHeight;

out vec2 vUv;
out float vHeightFrac;

void main() {
  vec3 local = vec3(aPos.x * uRadius, aPos.y * uHeight, aPos.z * uRadius);
  vec3 worldPos = uBasePos + local;
  vHeightFrac = aPos.y;
  vUv = vec2(atan(aPos.z, aPos.x) / 6.2831853 + 0.5, aPos.y);
  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const BEAM_FS = `#version 300 es
precision highp float;

in vec2 vUv;
in float vHeightFrac;

uniform vec3 uColor;
uniform float uAlpha;
uniform float uTime;
uniform float uPhase;

out vec4 outColor;

void main() {
  // Bright at the base, softly fading toward the sky
  float topFade = pow(clamp(1.0 - vHeightFrac, 0.0, 1.0), 1.35);
  float baseFlare = exp(-vHeightFrac * 9.0) * 0.65;

  // Vertical scrolling light streaks
  float streakA = 0.65 + 0.35 * sin(vUv.x * 37.699 + uPhase * 3.0 - uTime * 2.2);
  float streakB = 0.72 + 0.28 * sin(vUv.x * 18.849 - vHeightFrac * 6.0 + uTime * 7.5 + uPhase);
  float shimmer = 0.85 + 0.15 * sin(vHeightFrac * 22.0 - uTime * 16.0);

  float energy = (topFade * streakA * streakB + baseFlare) * shimmer * uAlpha;
  vec3 col = mix(uColor, vec3(1.0, 0.98, 0.92), clamp(baseFlare * 0.75 + 0.18, 0.0, 1.0));
  outColor = vec4(col * energy, energy);
}
`;

// ---------------------------------------------------------------------------
// Shaders: Ground Shockwave Ring & Base Glow Disc (additive)
// ---------------------------------------------------------------------------
const RING_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aLocal; // x = radial [0..1] or angle unit, y = ring coord

uniform mat4 uVP;
uniform vec3 uCenter;
uniform float uInnerR;
uniform float uOuterR;
uniform float uHeightOffset;

out float vRadial;

void main() {
  float r = mix(uInnerR, uOuterR, aLocal.y);
  float ang = aLocal.x;
  vec3 worldPos = vec3(
    uCenter.x + cos(ang) * r,
    uCenter.y + uHeightOffset + aLocal.y * 0.08,
    uCenter.z + sin(ang) * r
  );
  vRadial = aLocal.y;
  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const RING_FS = `#version 300 es
precision highp float;

in float vRadial;

uniform vec3 uColor;
uniform float uAlpha;

out vec4 outColor;

void main() {
  // Crisp bright outer leading edge, smooth trailing fade
  float edge = smoothstep(0.0, 0.55, vRadial) * (1.0 - smoothstep(0.86, 1.0, vRadial));
  float hot = smoothstep(0.60, 0.88, vRadial) * (1.0 - smoothstep(0.90, 1.0, vRadial));
  vec3 col = mix(uColor, vec3(1.0, 0.98, 0.90), hot * 0.7);
  float a = edge * uAlpha;
  outColor = vec4(col * a, a);
}
`;

// ---------------------------------------------------------------------------
// Shaders: Billboarded Dust Puffs (alpha-blended, sunlit soft cartoon puffs)
// ---------------------------------------------------------------------------
const DUST_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner; // [-1..1] quad

uniform mat4 uVP;
uniform vec3 uCenter;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uSize;

out vec2 vUv;

void main() {
  vec3 worldPos = uCenter + (uCamRight * aCorner.x + uCamUp * aCorner.y) * uSize;
  vUv = aCorner;
  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const DUST_FS = `#version 300 es
precision highp float;

in vec2 vUv;

uniform vec3 uColor;
uniform float uAlpha;

out vec4 outColor;

void main() {
  float d = length(vUv);
  if (d > 1.0) discard;
  // Slightly crisp stylized puff silhouette
  float mask = smoothstep(1.0, 0.62, d);
  // Top-left warm sunlit shading inside the puff
  float lit = clamp(0.68 + 0.34 * (vUv.y * 0.85 + vUv.x * 0.35), 0.55, 1.10);
  vec3 col = uColor * lit;
  outColor = vec4(col, mask * uAlpha);
}
`;

// ---------------------------------------------------------------------------
// Procedural VFX primitive builders
// ---------------------------------------------------------------------------
function buildCylinderData(segments = 16) {
  const verts = [];
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const x0 = Math.cos(a0), z0 = Math.sin(a0);
    const x1 = Math.cos(a1), z1 = Math.sin(a1);

    // Two triangles per quad face (bottom y=0, top y=1)
    verts.push(
      x0, 0, z0,
      x1, 0, z1,
      x1, 1, z1,
      x0, 0, z0,
      x1, 1, z1,
      x0, 1, z0
    );
  }
  return new Float32Array(verts);
}

function buildRingData(segments = 36) {
  const verts = [];
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    // (angle, radialFactor 0=inner, 1=outer)
    verts.push(
      a0, 0,
      a1, 0,
      a1, 1,
      a0, 0,
      a1, 1,
      a0, 1
    );
  }
  return new Float32Array(verts);
}

function buildQuadData() {
  return new Float32Array([
    -1, -1,
     1, -1,
     1,  1,
    -1, -1,
     1,  1,
    -1,  1,
  ]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function easeOutCubic(t) {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

function easeInQuad(t) {
  const c = clamp01(t);
  return c * c;
}

// ---------------------------------------------------------------------------
// Public Factory
// ---------------------------------------------------------------------------
export function createReinforceVfx(gl, bannerGeom) {
  if (!gl) {
    return {
      trigger() {},
      update() {},
      render() {},
    };
  }

  // Compile programs
  const bannerProg = createProgram(gl, BANNER_VS, BANNER_FS);
  const beamProg = createProgram(gl, BEAM_VS, BEAM_FS);
  const ringProg = createProgram(gl, RING_VS, RING_FS);
  const dustProg = createProgram(gl, DUST_VS, DUST_FS);

  // Cache uniform locations
  const uBanner = {
    vp: gl.getUniformLocation(bannerProg, 'uVP'),
    origin: gl.getUniformLocation(bannerProg, 'uOrigin'),
    kingdomColor: gl.getUniformLocation(bannerProg, 'uKingdomColor'),
    time: gl.getUniformLocation(bannerProg, 'uTime'),
    scaleY: gl.getUniformLocation(bannerProg, 'uScaleY'),
    scaleXZ: gl.getUniformLocation(bannerProg, 'uScaleXZ'),
    yaw: gl.getUniformLocation(bannerProg, 'uYaw'),
    tilt: gl.getUniformLocation(bannerProg, 'uTilt'),
    phase: gl.getUniformLocation(bannerProg, 'uPhase'),
  };

  const uBeam = {
    vp: gl.getUniformLocation(beamProg, 'uVP'),
    basePos: gl.getUniformLocation(beamProg, 'uBasePos'),
    radius: gl.getUniformLocation(beamProg, 'uRadius'),
    height: gl.getUniformLocation(beamProg, 'uHeight'),
    color: gl.getUniformLocation(beamProg, 'uColor'),
    alpha: gl.getUniformLocation(beamProg, 'uAlpha'),
    time: gl.getUniformLocation(beamProg, 'uTime'),
    phase: gl.getUniformLocation(beamProg, 'uPhase'),
  };

  const uRing = {
    vp: gl.getUniformLocation(ringProg, 'uVP'),
    center: gl.getUniformLocation(ringProg, 'uCenter'),
    innerR: gl.getUniformLocation(ringProg, 'uInnerR'),
    outerR: gl.getUniformLocation(ringProg, 'uOuterR'),
    heightOffset: gl.getUniformLocation(ringProg, 'uHeightOffset'),
    color: gl.getUniformLocation(ringProg, 'uColor'),
    alpha: gl.getUniformLocation(ringProg, 'uAlpha'),
  };

  const uDust = {
    vp: gl.getUniformLocation(dustProg, 'uVP'),
    center: gl.getUniformLocation(dustProg, 'uCenter'),
    camRight: gl.getUniformLocation(dustProg, 'uCamRight'),
    camUp: gl.getUniformLocation(dustProg, 'uCamUp'),
    size: gl.getUniformLocation(dustProg, 'uSize'),
    color: gl.getUniformLocation(dustProg, 'uColor'),
    alpha: gl.getUniformLocation(dustProg, 'uAlpha'),
  };

  // Upload banner geometry VAO (defensive if bannerGeom missing)
  let bannerVao = null;
  let bannerVertexCount = 0;
  if (
    bannerGeom &&
    bannerGeom.positions &&
    bannerGeom.normals &&
    bannerGeom.colors &&
    bannerGeom.partIds &&
    bannerGeom.vertexCount > 0
  ) {
    bannerVao = gl.createVertexArray();
    bannerVertexCount = bannerGeom.vertexCount;
    gl.bindVertexArray(bannerVao);

    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, bannerGeom.positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    const normBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
    gl.bufferData(gl.ARRAY_BUFFER, bannerGeom.normals, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

    const colBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
    gl.bufferData(gl.ARRAY_BUFFER, bannerGeom.colors, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 0, 0);

    const partBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, partBuf);
    gl.bufferData(gl.ARRAY_BUFFER, bannerGeom.partIds, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);

    gl.bindVertexArray(null);
  }

  // Upload cylinder VAO (beam)
  const cylData = buildCylinderData(18);
  const cylVertexCount = cylData.length / 3;
  const cylVao = gl.createVertexArray();
  gl.bindVertexArray(cylVao);
  const cylBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, cylBuf);
  gl.bufferData(gl.ARRAY_BUFFER, cylData, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  // Upload ring VAO (shockwave)
  const ringData = buildRingData(40);
  const ringVertexCount = ringData.length / 2;
  const ringVao = gl.createVertexArray();
  gl.bindVertexArray(ringVao);
  const ringBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, ringBuf);
  gl.bufferData(gl.ARRAY_BUFFER, ringData, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  // Upload quad VAO (dust puffs)
  const quadData = buildQuadData();
  const quadVao = gl.createVertexArray();
  gl.bindVertexArray(quadVao);
  const quadBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, quadData, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  // Active effect pool
  const effects = [];
  let triggerCounter = 0;

  function createPuffs() {
    const puffs = [];
    for (let i = 0; i < PUFFS_PER_EFFECT; i++) {
      const ang = (i / PUFFS_PER_EFFECT) * Math.PI * 2 + (Math.random() - 0.5) * 0.32;
      const speed = 2.6 + Math.random() * 2.8;
      puffs.push({
        vx: Math.cos(ang) * speed,
        vz: Math.sin(ang) * speed,
        vy: 1.0 + Math.random() * 1.4,
        life: 0.72 + Math.random() * 0.52,
        baseSize: 0.42 + Math.random() * 0.36,
        tintMix: Math.random() * 0.25,
        x: 0,
        y: 0,
        z: 0,
        age: 0,
      });
    }
    return puffs;
  }

  function trigger(wx, wy, wz, kingdomIdx = 0) {
    if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) return;
    const kIdx = Math.max(0, Math.min(3, Math.floor(Number(kingdomIdx) || 0)));

    // Keep pool bounded by recycling oldest effect
    if (effects.length >= MAX_EFFECTS) {
      effects.shift();
    }

    triggerCounter++;
    const yaw = -0.35 + (Math.random() - 0.5) * 0.9;
    effects.push({
      wx,
      wy,
      wz,
      kIdx,
      age: 0,
      yaw,
      phase: triggerCounter * 1.91 + Math.random() * 2.0,
      impacted: false,
      puffs: [],
    });
  }

  function update(dt) {
    const safeDt = Math.max(0, Math.min(0.1, Number(dt) || 0));
    if (safeDt === 0) return;

    for (let i = effects.length - 1; i >= 0; i--) {
      const e = effects[i];
      e.age += safeDt;

      if (!e.impacted && e.age >= IMPACT_TIME) {
        e.impacted = true;
        e.puffs = createPuffs();
      }

      if (e.impacted && e.puffs.length > 0) {
        for (let j = 0; j < e.puffs.length; j++) {
          const p = e.puffs[j];
          p.age += safeDt;
          if (p.age <= p.life) {
            const drag = Math.exp(-safeDt * 2.6);
            p.x += p.vx * safeDt;
            p.z += p.vz * safeDt;
            p.y += p.vy * safeDt;
            p.vx *= drag;
            p.vz *= drag;
            p.vy = (p.vy - 1.8 * safeDt) * Math.exp(-safeDt * 1.1);
            if (p.y < 0.08) p.y = 0.08;
          }
        }
      }

      if (e.age >= TOTAL_DURATION) {
        effects.splice(i, 1);
      }
    }
  }

  function render(vp, camRight, camUp, timeSec = 0) {
    if (!vp || effects.length === 0) return;
    const tNow = Number.isFinite(timeSec) ? timeSec : 0;

    // -----------------------------------------------------------------
    // Pass 1: Planted 3D War Banners (opaque lit pass)
    // -----------------------------------------------------------------
    if (bannerVao && bannerVertexCount > 0) {
      gl.useProgram(bannerProg);
      gl.bindVertexArray(bannerVao);
      gl.uniformMatrix4fv(uBanner.vp, false, vp);
      gl.uniform1f(uBanner.time, tNow);

      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);

      for (let i = 0; i < effects.length; i++) {
        const e = effects[i];
        const kc = KINGDOM_COLORS[e.kIdx] || KINGDOM_COLORS[0];

        let oy = e.wy;
        let scaleY = BANNER_BASE_SCALE;
        let scaleXZ = BANNER_BASE_SCALE;
        let tilt = 0.0;

        if (e.age < IMPACT_TIME) {
          // Banner plummets inside the sky-beam
          const p = easeInQuad(e.age / IMPACT_TIME);
          oy = e.wy + (1.0 - p) * 18.0;
          scaleY = BANNER_BASE_SCALE * (1.0 + (1.0 - p) * 0.25);
          scaleXZ = BANNER_BASE_SCALE * (0.90 + p * 0.10);
        } else if (e.age < IMPACT_TIME + 0.36) {
          // Satisfying impact squash & damped wobble
          const tImp = (e.age - IMPACT_TIME) / 0.36;
          const damp = Math.exp(-tImp * 6.5);
          const osc = Math.sin(tImp * Math.PI * 3.0) * damp;
          scaleY = BANNER_BASE_SCALE * (1.0 - 0.18 * osc);
          scaleXZ = BANNER_BASE_SCALE * (1.0 + 0.14 * osc);
          tilt = Math.sin(tImp * Math.PI * 4.0) * 0.12 * damp;
          oy = e.wy - 0.06 * Math.max(0, osc);
        } else if (e.age > IMPACT_TIME + PLANT_DURATION) {
          // Smoothly sink firmly back down into the hillside
          const tSink = (e.age - (IMPACT_TIME + PLANT_DURATION)) / SINK_DURATION;
          const s = easeInQuad(tSink);
          oy = e.wy - s * 4.35;
          const shrink = 1.0 - Math.max(0, (tSink - 0.55) / 0.45) * 0.25;
          scaleY = BANNER_BASE_SCALE * shrink;
          scaleXZ = BANNER_BASE_SCALE * shrink;
        }

        gl.uniform3f(uBanner.origin, e.wx, oy, e.wz);
        gl.uniform3f(uBanner.kingdomColor, kc[0], kc[1], kc[2]);
        gl.uniform1f(uBanner.scaleY, scaleY);
        gl.uniform1f(uBanner.scaleXZ, scaleXZ);
        gl.uniform1f(uBanner.yaw, e.yaw);
        gl.uniform1f(uBanner.tilt, tilt);
        gl.uniform1f(uBanner.phase, e.phase);

        gl.drawArrays(gl.TRIANGLES, 0, bannerVertexCount);
      }
    }

    // -----------------------------------------------------------------
    // Pass 2: Additive Translucent Sky-Beams & Shockwave Landing Rings
    // -----------------------------------------------------------------
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.disable(gl.CULL_FACE);

    // 2a. Descending Sky-Beams (outer soft sheath + bright inner core)
    gl.useProgram(beamProg);
    gl.bindVertexArray(cylVao);
    gl.uniformMatrix4fv(uBeam.vp, false, vp);
    gl.uniform1f(uBeam.time, tNow);

    for (let i = 0; i < effects.length; i++) {
      const e = effects[i];
      if (e.age > BEAM_FADE_END) continue;

      const kc = KINGDOM_COLORS[e.kIdx] || KINGDOM_COLORS[0];
      let baseY = e.wy;
      let height = BEAM_HEIGHT;
      let radius = 1.35;
      let alpha = 0.0;

      if (e.age < IMPACT_TIME) {
        const p = easeInQuad(e.age / IMPACT_TIME);
        baseY = e.wy + (1.0 - p) * BEAM_HEIGHT;
        height = BEAM_HEIGHT;
        radius = 0.85 + p * 0.45;
        alpha = 0.25 + p * 0.65;
      } else {
        const pFade = clamp01((e.age - IMPACT_TIME) / (BEAM_FADE_END - IMPACT_TIME));
        const flash = Math.exp(-pFade * 5.2);
        baseY = e.wy;
        height = BEAM_HEIGHT;
        radius = (1.30 + flash * 1.15) * (1.0 - pFade * 0.58);
        alpha = (1.0 - easeOutCubic(pFade)) * 0.88 + flash * 0.35;
      }

      if (alpha <= 0.005) continue;

      // Outer colored aura column
      gl.uniform3f(uBeam.basePos, e.wx, baseY, e.wz);
      gl.uniform1f(uBeam.radius, radius);
      gl.uniform1f(uBeam.height, height);
      gl.uniform3f(uBeam.color, kc[0], kc[1], kc[2]);
      gl.uniform1f(uBeam.alpha, alpha * 0.58);
      gl.uniform1f(uBeam.phase, e.phase);
      gl.drawArrays(gl.TRIANGLES, 0, cylVertexCount);

      // Inner blazing core column
      gl.uniform1f(uBeam.radius, radius * 0.42);
      gl.uniform3f(
        uBeam.color,
        kc[0] * 0.45 + 0.55,
        kc[1] * 0.45 + 0.55,
        kc[2] * 0.45 + 0.55
      );
      gl.uniform1f(uBeam.alpha, alpha * 0.72);
      gl.uniform1f(uBeam.phase, e.phase + 2.3);
      gl.drawArrays(gl.TRIANGLES, 0, cylVertexCount);
    }

    // 2b. Expanding 3D Shockwave Landing Rings
    gl.useProgram(ringProg);
    gl.bindVertexArray(ringVao);
    gl.uniformMatrix4fv(uRing.vp, false, vp);

    for (let i = 0; i < effects.length; i++) {
      const e = effects[i];
      if (!e.impacted) continue;

      const kc = KINGDOM_COLORS[e.kIdx] || KINGDOM_COLORS[0];
      const tImp = e.age - IMPACT_TIME;

      // Primary shockwave ring
      if (tImp >= 0 && tImp < 1.15) {
        const p = easeOutCubic(tImp / 1.15);
        const outerR = 0.55 + p * 5.6;
        const width = (0.78 - p * 0.38);
        const innerR = Math.max(0.05, outerR - width);
        const alpha = (1.0 - p) * 0.92;

        gl.uniform3f(uRing.center, e.wx, e.wy, e.wz);
        gl.uniform1f(uRing.innerR, innerR);
        gl.uniform1f(uRing.outerR, outerR);
        gl.uniform1f(uRing.heightOffset, 0.14);
        gl.uniform3f(uRing.color, kc[0], kc[1], kc[2]);
        gl.uniform1f(uRing.alpha, alpha);
        gl.drawArrays(gl.TRIANGLES, 0, ringVertexCount);
      }

      // Secondary trailing echo ring
      const tEcho = tImp - 0.14;
      if (tEcho >= 0 && tEcho < 1.05) {
        const p = easeOutCubic(tEcho / 1.05);
        const outerR = 0.35 + p * 4.3;
        const width = (0.58 - p * 0.30);
        const innerR = Math.max(0.05, outerR - width);
        const alpha = (1.0 - p) * 0.68;

        gl.uniform3f(uRing.center, e.wx, e.wy, e.wz);
        gl.uniform1f(uRing.innerR, innerR);
        gl.uniform1f(uRing.outerR, outerR);
        gl.uniform1f(uRing.heightOffset, 0.18);
        gl.uniform3f(uRing.color, kc[0] * 0.65 + 0.35, kc[1] * 0.65 + 0.35, kc[2] * 0.65 + 0.35);
        gl.uniform1f(uRing.alpha, alpha);
        gl.drawArrays(gl.TRIANGLES, 0, ringVertexCount);
      }

      // Ground impact glow disc
      if (tImp >= 0 && tImp < 1.25) {
        const p = clamp01(tImp / 1.25);
        const alpha = (1.0 - p) * (1.0 - p) * 0.65;
        gl.uniform3f(uRing.center, e.wx, e.wy, e.wz);
        gl.uniform1f(uRing.innerR, 0.0);
        gl.uniform1f(uRing.outerR, 2.2 - p * 0.4);
        gl.uniform1f(uRing.heightOffset, 0.10);
        gl.uniform3f(uRing.color, kc[0] * 0.6 + 0.4, kc[1] * 0.6 + 0.4, kc[2] * 0.6 + 0.4);
        gl.uniform1f(uRing.alpha, alpha);
        gl.drawArrays(gl.TRIANGLES, 0, ringVertexCount);
      }
    }

    // -----------------------------------------------------------------
    // Pass 3: Radial Landing Dust Puffs (alpha-blended billboards)
    // -----------------------------------------------------------------
    if (camRight && camUp) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(dustProg);
      gl.bindVertexArray(quadVao);
      gl.uniformMatrix4fv(uDust.vp, false, vp);
      gl.uniform3f(uDust.camRight, camRight[0], camRight[1], camRight[2]);
      gl.uniform3f(uDust.camUp, camUp[0], camUp[1], camUp[2]);

      for (let i = 0; i < effects.length; i++) {
        const e = effects[i];
        if (!e.impacted || e.puffs.length === 0) continue;

        const kc = KINGDOM_COLORS[e.kIdx] || KINGDOM_COLORS[0];
        for (let j = 0; j < e.puffs.length; j++) {
          const p = e.puffs[j];
          if (p.age >= p.life) continue;
          const frac = p.age / p.life;
          const popIn = clamp01(frac / 0.18);
          const fadeOut = 1.0 - easeInQuad(Math.max(0, (frac - 0.25) / 0.75));
          const size = p.baseSize * (0.65 + easeOutCubic(frac) * 1.15) * (1.0 - frac * 0.2);
          const alpha = popIn * fadeOut * 0.72;
          if (alpha <= 0.01) continue;

          // Warm sunlit dust subtly tinted with kingdom glow at impact
          const tCol = p.tintMix * (1.0 - frac);
          const cr = 0.90 * (1.0 - tCol) + kc[0] * tCol;
          const cg = 0.86 * (1.0 - tCol) + kc[1] * tCol;
          const cb = 0.76 * (1.0 - tCol) + kc[2] * tCol;

          gl.uniform3f(uDust.center, e.wx + p.x, e.wy + 0.18 + p.y, e.wz + p.z);
          gl.uniform1f(uDust.size, size);
          gl.uniform3f(uDust.color, cr, cg, cb);
          gl.uniform1f(uDust.alpha, alpha);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
        }
      }
    }

    // Restore clean WebGL2 state
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
  }

  return {
    trigger,
    update,
    render,
  };
}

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
const IMPACT_TIME = 0.24;      // Seconds until tropical pillar lands
const BEAM_FADE_END = 2.6;     // Pillar fades smoothly after warm bonfire pulse
const PLANT_DURATION = 5.0;    // Festive spark & bonfire ring duration
const SINK_DURATION = 0.85;    // Smooth fade-out tail
const TOTAL_DURATION = IMPACT_TIME + PLANT_DURATION + SINK_DURATION;
const SPARKS_PER_EFFECT = 20;
const OVERLAP_MIN_DIST_SQ = 10.24; // ~3.2 world units min spacing for overlapping bursts
const OVERLAP_COOLDOWN = 0.55;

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
  vec3 col = mix(uColor, vec3(1.0, 0.92, 0.68), clamp(baseFlare * 0.38 + 0.08, 0.0, 0.45));
  outColor = vec4(col, clamp(energy, 0.0, 0.52));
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
  vec3 col = mix(uColor, vec3(1.0, 0.86, 0.55), hot * 0.45);
  float a = edge * clamp(uAlpha, 0.0, 0.72);
  outColor = vec4(col, a);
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
  // Soft glowing golden/neon tropical spark mote with crisp core
  float core = exp(-d * d * 5.2);
  float halo = exp(-d * d * 1.9) * 0.42;
  vec3 col = mix(uColor, vec3(1.0, 0.94, 0.72), core * 0.55);
  outColor = vec4(col, clamp((core + halo) * uAlpha, 0.0, 0.68));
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
export function createReinforceVfx(gl, _bannerGeom) {
  if (!gl) {
    return {
      trigger() {},
      update() {},
      render() {},
    };
  }

  // Compile programs (war banner mesh retired; signature kept for caller compatibility)
  const beamProg = createProgram(gl, BEAM_VS, BEAM_FS);
  const ringProg = createProgram(gl, RING_VS, RING_FS);
  const dustProg = createProgram(gl, DUST_VS, DUST_FS);

  // Cache uniform locations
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

  // Banner geometry deliberately skipped (replaced with tropical pillar + bonfire shockwave + sparks)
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

  const SPARK_PALETTE = [
    [1.00, 0.78, 0.22], // warm golden spark
    [1.00, 0.42, 0.16], // bonfire coral-amber
    [0.18, 0.94, 0.88], // neon turquoise
    [1.00, 0.28, 0.76], // electric tiki magenta
    [0.72, 0.98, 0.26], // tropical lime glint
  ];

  function createSparks(kIdx) {
    const sparks = [];
    for (let i = 0; i < SPARKS_PER_EFFECT; i++) {
      const ang = (i / SPARKS_PER_EFFECT) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const radialSpeed = 0.8 + Math.random() * 2.1;
      const col = i % 3 === 0 ? (KINGDOM_COLORS[kIdx] || SPARK_PALETTE[0]) : SPARK_PALETTE[i % SPARK_PALETTE.length];
      sparks.push({
        vx: Math.cos(ang) * radialSpeed,
        vz: Math.sin(ang) * radialSpeed,
        vy: 3.4 + Math.random() * 4.2,
        swirl: (Math.random() - 0.5) * 3.8,
        life: 1.05 + Math.random() * 0.95,
        delay: (i / SPARKS_PER_EFFECT) * 1.4,
        baseSize: 0.22 + Math.random() * 0.26,
        col,
        x: Math.cos(ang) * (0.35 + Math.random() * 0.45),
        y: 0.2 + Math.random() * 0.4,
        z: Math.sin(ang) * (0.35 + Math.random() * 0.45),
        age: 0,
      });
    }
    return sparks;
  }

  function trigger(wx, wy, wz, kingdomIdx = 0) {
    if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) return;
    const kIdx = Math.max(0, Math.min(3, Math.floor(Number(kingdomIdx) || 0)));

    // Prevent overlapping bursts at the same spot from stacking into solid whiteout!
    let nearbyCount = 0;
    for (let i = 0; i < effects.length; i++) {
      const existing = effects[i];
      const dx = existing.wx - wx;
      const dz = existing.wz - wz;
      if (dx * dx + dz * dz < OVERLAP_MIN_DIST_SQ) {
        if (existing.age < OVERLAP_COOLDOWN) return;
        nearbyCount++;
        if (nearbyCount >= 2) return;
      }
    }

    // Keep pool bounded by recycling oldest effect
    if (effects.length >= MAX_EFFECTS) {
      effects.shift();
    }

    triggerCounter++;
    effects.push({
      wx,
      wy,
      wz,
      kIdx,
      age: 0,
      phase: triggerCounter * 1.91 + Math.random() * 2.0,
      impacted: false,
      sparks: [],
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
        e.sparks = createSparks(e.kIdx);
      }

      if (e.impacted && e.sparks.length > 0) {
        for (let j = 0; j < e.sparks.length; j++) {
          const p = e.sparks[j];
          if (e.age - IMPACT_TIME < p.delay) continue;
          p.age += safeDt;
          if (p.age <= p.life) {
            const drag = Math.exp(-safeDt * 0.9);
            const swirlCos = Math.cos(p.swirl * safeDt);
            const swirlSin = Math.sin(p.swirl * safeDt);
            const nvx = p.vx * swirlCos - p.vz * swirlSin;
            const nvz = p.vx * swirlSin + p.vz * swirlCos;
            p.vx = nvx * drag;
            p.vz = nvz * drag;
            p.x += p.vx * safeDt;
            p.z += p.vz * safeDt;
            p.y += p.vy * safeDt;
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
    // Festive Tropical Light Pillars, Bonfire Shockwaves & Rising Sparks
    // (War banner mesh intentionally omitted; alpha capped to prevent whiteout)
    // -----------------------------------------------------------------
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.disable(gl.CULL_FACE);

    // 1. Tropical Light Pillars (outer soft aura + controlled inner core)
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
      let radius = 1.25;
      let alpha = 0.0;

      if (e.age < IMPACT_TIME) {
        const p = easeInQuad(e.age / IMPACT_TIME);
        baseY = e.wy + (1.0 - p) * (BEAM_HEIGHT * 0.65);
        height = BEAM_HEIGHT;
        radius = 0.85 + p * 0.42;
        alpha = 0.22 + p * 0.56;
      } else {
        const pFade = clamp01((e.age - IMPACT_TIME) / (BEAM_FADE_END - IMPACT_TIME));
        const flash = Math.exp(-pFade * 6.0);
        baseY = e.wy;
        height = BEAM_HEIGHT;
        radius = (1.22 + flash * 0.85) * (1.0 - pFade * 0.45);
        alpha = clamp01((1.0 - easeOutCubic(pFade)) * 0.78 + flash * 0.22);
      }

      if (alpha <= 0.005) continue;

      // Blend kingdom color toward warm tropical amber-gold
      const pr = kc[0] * 0.62 + 0.38;
      const pg = kc[1] * 0.62 + 0.28;
      const pb = kc[2] * 0.62 + 0.14;

      // Outer colored aura column (capped at alpha * 0.38)
      gl.uniform3f(uBeam.basePos, e.wx, baseY, e.wz);
      gl.uniform1f(uBeam.radius, radius);
      gl.uniform1f(uBeam.height, height);
      gl.uniform3f(uBeam.color, pr, pg, pb);
      gl.uniform1f(uBeam.alpha, alpha * 0.38);
      gl.uniform1f(uBeam.phase, e.phase);
      gl.drawArrays(gl.TRIANGLES, 0, cylVertexCount);

      // Inner warm glowing core column (capped at alpha * 0.45)
      gl.uniform1f(uBeam.radius, radius * 0.42);
      gl.uniform3f(
        uBeam.color,
        Math.min(1.0, pr * 0.72 + 0.28),
        Math.min(1.0, pg * 0.72 + 0.22),
        Math.min(1.0, pb * 0.72 + 0.12)
      );
      gl.uniform1f(uBeam.alpha, alpha * 0.45);
      gl.uniform1f(uBeam.phase, e.phase + 2.3);
      gl.drawArrays(gl.TRIANGLES, 0, cylVertexCount);
    }

    // 2. Pulsing Warm Bonfire Ground Shockwave Rings
    gl.useProgram(ringProg);
    gl.bindVertexArray(ringVao);
    gl.uniformMatrix4fv(uRing.vp, false, vp);

    for (let i = 0; i < effects.length; i++) {
      const e = effects[i];
      if (!e.impacted) continue;

      const kc = KINGDOM_COLORS[e.kIdx] || KINGDOM_COLORS[0];
      const tImp = e.age - IMPACT_TIME;

      // Primary warm shockwave ring
      if (tImp >= 0 && tImp < 1.15) {
        const p = easeOutCubic(tImp / 1.15);
        const outerR = 0.55 + p * 5.2;
        const width = (0.72 - p * 0.34);
        const innerR = Math.max(0.05, outerR - width);
        const alpha = (1.0 - p) * 0.58;

        gl.uniform3f(uRing.center, e.wx, e.wy, e.wz);
        gl.uniform1f(uRing.innerR, innerR);
        gl.uniform1f(uRing.outerR, outerR);
        gl.uniform1f(uRing.heightOffset, 0.14);
        gl.uniform3f(uRing.color, Math.min(1.0, kc[0] * 0.55 + 0.45), kc[1] * 0.55 + 0.30, kc[2] * 0.55 + 0.08);
        gl.uniform1f(uRing.alpha, alpha);
        gl.drawArrays(gl.TRIANGLES, 0, ringVertexCount);
      }

      // Rhythmic pulsing warm bonfire ring during the tropical party
      if (tImp >= 0 && tImp < PLANT_DURATION) {
        const lifeFade = 1.0 - smoothstep01(PLANT_DURATION - 1.2, PLANT_DURATION, tImp);
        const pulsePhase = (tImp * 1.15 + e.phase) % 1.0;
        const outerR = 1.0 + pulsePhase * 3.1;
        const innerR = Math.max(0.15, outerR - (0.55 - pulsePhase * 0.28));
        const pulseAlpha = Math.sin(pulsePhase * Math.PI) * 0.36 * lifeFade;

        gl.uniform3f(uRing.center, e.wx, e.wy, e.wz);
        gl.uniform1f(uRing.innerR, innerR);
        gl.uniform1f(uRing.outerR, outerR);
        gl.uniform1f(uRing.heightOffset, 0.12);
        gl.uniform3f(uRing.color, 1.0, 0.56, 0.14);
        gl.uniform1f(uRing.alpha, pulseAlpha);
        gl.drawArrays(gl.TRIANGLES, 0, ringVertexCount);
      }

      // Subtle warm ground bonfire glow disc
      if (tImp >= 0 && tImp < 2.2) {
        const p = clamp01(tImp / 2.2);
        const alpha = (1.0 - p) * (1.0 - p) * 0.32;
        gl.uniform3f(uRing.center, e.wx, e.wy, e.wz);
        gl.uniform1f(uRing.innerR, 0.0);
        gl.uniform1f(uRing.outerR, 2.0 - p * 0.35);
        gl.uniform1f(uRing.heightOffset, 0.10);
        gl.uniform3f(uRing.color, 1.0, 0.52, 0.12);
        gl.uniform1f(uRing.alpha, alpha);
        gl.drawArrays(gl.TRIANGLES, 0, ringVertexCount);
      }
    }

    // 3. Rising Golden & Neon Tropical Sparks (additive billboards, capped alpha)
    if (camRight && camUp) {
      gl.useProgram(dustProg);
      gl.bindVertexArray(quadVao);
      gl.uniformMatrix4fv(uDust.vp, false, vp);
      gl.uniform3f(uDust.camRight, camRight[0], camRight[1], camRight[2]);
      gl.uniform3f(uDust.camUp, camUp[0], camUp[1], camUp[2]);

      for (let i = 0; i < effects.length; i++) {
        const e = effects[i];
        if (!e.impacted || e.sparks.length === 0) continue;

        for (let j = 0; j < e.sparks.length; j++) {
          const p = e.sparks[j];
          if (p.age <= 0 || p.age >= p.life) continue;
          const frac = p.age / p.life;
          const popIn = clamp01(frac / 0.15);
          const fadeOut = 1.0 - easeInQuad(Math.max(0, (frac - 0.35) / 0.65));
          const size = p.baseSize * (0.7 + 0.55 * (1.0 - frac * 0.45));
          const alpha = popIn * fadeOut * 0.55;
          if (alpha <= 0.01) continue;

          gl.uniform3f(uDust.center, e.wx + p.x, e.wy + p.y, e.wz + p.z);
          gl.uniform1f(uDust.size, size);
          gl.uniform3f(uDust.color, p.col[0], p.col[1], p.col[2]);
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

  function smoothstep01(e0, e1, x) {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  }

  return {
    trigger,
    update,
    render,
  };
}

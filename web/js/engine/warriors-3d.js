import { VOLCANO_GLSL } from '../models/volcano-model.js?v=64';

/**
 * POLIS 3D Studio — 10,000-Instance 3D Articulated Sword-and-Shield Warrior Renderer
 *
 * Pure WebGL2, zero external dependencies.
 * Exports createWarriors3D(gl, warriorGeom) returning:
 *   { render(vp, eye, heightTex, agentsFloat, numAgents, timeSec), dispose() }
 *
 * World & ABI contract (CONTRACT_3D.md):
 *   - Grid 64x64 -> World X = gx - 32.0, Z = gy - 32.0, Y = height * 12.5
 *   - agentsFloat stride 8:
 *       0: A_X (0..64), 1: A_Y (0..64), 2: A_VX, 3: A_VY,
 *       4: A_KINGDOM (0..3), 5: A_STATE (0..5), 6: A_ALIVE (1/0), 7: A_TAG (0..1)
 *   - partIds:
 *       0 = static neutral, 1 = kingdom primary tint (tunic & crest),
 *       2 = left leg, 3 = right leg, 4 = right arm + sword,
 *       5 = left arm + shield (kingdom-tinted shield + bob),
 *       6 = banner cloth, 7 = sway, 8 = emissive glow
 */

const STRIDE_FLOATS = 8;
const STRIDE_BYTES = STRIDE_FLOATS * 4;
const INITIAL_CAPACITY = 10000;
const WORLD_SCALE = 1.5;
const HEIGHT_SCALE_VAL = 16.5;
const TARGET_WARRIOR_HEIGHT = 0.88;
const LOD_SWITCH_DIST = 88.0;

/**
 * Ultra-lean 50-triangle stylized LOD1 Pocket God islander for wide island overviews:
 * cute boots/feet (partId 2/3), festive tropical outfit (1), warm chibi head + island hair (0),
 * flower crown (1), and two cute waving arms (4/5)!
 */
function buildLodWarriorGeometry() {
  const pos = [];
  const nrm = [];
  const col = [];
  const pid = [];
  function pushBox(cx, cy, cz, hx, hy, hz, c, p) {
    const faces = [
      [[cx-hx,cy-hy,cz+hz],[cx+hx,cy-hy,cz+hz],[cx+hx,cy+hy,cz+hz],[cx-hx,cy+hy,cz+hz],[0,0,1]],
      [[cx+hx,cy-hy,cz-hz],[cx-hx,cy-hy,cz-hz],[cx-hx,cy+hy,cz-hz],[cx+hx,cy+hy,cz-hz],[0,0,-1]],
      [[cx+hx,cy-hy,cz+hz],[cx+hx,cy-hy,cz-hz],[cx+hx,cy+hy,cz-hz],[cx+hx,cy+hy,cz+hz],[1,0,0]],
      [[cx-hx,cy-hy,cz-hz],[cx-hx,cy-hy,cz+hz],[cx-hx,cy+hy,cz+hz],[cx-hx,cy+hy,cz-hz],[-1,0,0]],
      [[cx-hx,cy+hy,cz+hz],[cx+hx,cy+hy,cz+hz],[cx+hx,cy+hy,cz-hz],[cx-hx,cy+hy,cz-hz],[0,1,0]],
    ];
    for (let f = 0; f < faces.length; f++) {
      const [a, b, d, e, n] = faces[f];
      const tris = [a, b, d, a, d, e];
      for (let i = 0; i < 6; i++) {
        pos.push(tris[i][0], tris[i][1], tris[i][2]);
        nrm.push(n[0], n[1], n[2]);
        col.push(c[0], c[1], c[2]);
        pid.push(p);
      }
    }
  }
  // Crisp 50-triangle chibi islander LOD1 for wide island overviews (camDist > 88):
  // matched to LOD0 height (0..1.0), warm hair cap, colorful flower headband, crown tuft, and tunic
  // so zooming across the LOD boundary has zero color or vibe shift!
  pushBox( 0.00,  0.34,  0.00,  0.17,  0.17,  0.15,  [0.94, 0.94, 0.93], 1); // tropical skirt/tunic
  pushBox( 0.00,  0.64,  0.005, 0.18,  0.14,  0.165, [0.89, 0.67, 0.49], 0); // warm chibi head
  pushBox( 0.00,  0.80, -0.004, 0.185, 0.04,  0.17,  [0.95, 0.95, 0.94], 1); // tropical flower headband
  pushBox( 0.00,  0.865,-0.008, 0.145, 0.035, 0.135, [0.35, 0.23, 0.14], 0); // warm hair crown
  pushBox( 0.00,  0.94,  0.005, 0.075, 0.055, 0.055, [0.97, 0.97, 0.96], 1); // flower/feather crown tuft
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(nrm),
    colors: new Float32Array(col),
    partIds: new Float32Array(pid),
    vertexCount: pid.length,
  };
}

// 6 cheerful tropical islander outfit colors (no warring teams — pure island variety!)
const KINGDOM_COLORS_GLSL = /* glsl */ `
const vec3 K_COLORS[6] = vec3[6](
  vec3(0.98, 0.36, 0.32), // 0 Hibiscus Coral
  vec3(0.12, 0.78, 0.88), // 1 Lagoon Turquoise
  vec3(0.99, 0.76, 0.14), // 2 Sunny Mango
  vec3(0.96, 0.34, 0.66), // 3 Tropical Orchid
  vec3(0.26, 0.84, 0.44), // 4 Palm Leaf
  vec3(0.68, 0.42, 0.98)  // 5 Sunset Berry
);
`;

// -----------------------------------------------------------------------------
// Ground Contact Shadow Shaders (soft radial quad, terrain-slope aligned)
// -----------------------------------------------------------------------------
const SHADOW_VS = /* glsl */ `#version 300 es
precision highp float;

// Per-vertex quad corner in [-1, 1] on XZ plane
layout(location = 0) in vec2 aCorner;

// Per-instance agent stream (stride 8 floats)
layout(location = 1) in vec4 aPosVel; // (gx, gy, vx, vy)
layout(location = 2) in vec4 aInfo;   // (kingdom, state, alive, tag)

uniform mat4 uVP;
uniform sampler2D uHeightTex;
uniform sampler2D uSurfaceTex;
${VOLCANO_GLSL}
uniform float uTime;
uniform float uSubTick;

out vec2 vLocal;
out float vAlpha;
out float vState;

const float WORLD_SCALE = ${WORLD_SCALE.toFixed(2)};
const float HEIGHT_SCALE = ${HEIGHT_SCALE_VAL.toFixed(2)};
const float TEX_STEP = 1.0 / 64.0;

void main() {
  if (aInfo.z <= 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vLocal = vec2(2.0);
    vAlpha = 0.0;
    vState = 0.0;
    return;
  }

  float state = floor(aInfo.y + 0.5);
  float sub = (state == 3.0) ? 0.0 : uSubTick;
  float gx = clamp(aPosVel.x + aPosVel.z * sub, 1.0, 63.0);
  float gy = clamp(aPosVel.y + aPosVel.w * sub, 1.0, 63.0);
  float speed = length(aPosVel.zw);
  float phase = aInfo.w * 6.28318530718;

  vec2 uv = clamp(vec2(gx, gy) * TEX_STEP, vec2(0.002), vec2(0.998));
  vec2 xz = (vec2(gx, gy) - 32.0) * WORLD_SCALE;
  // 1 height tap + 1 precomputed surface normal tap (was 5 height + 5 volcano taps!)
  float hC = max(texture(uHeightTex, uv).r * HEIGHT_SCALE, volcanoHeight(xz));
  vec2 nXZ = texture(uSurfaceTex, uv).rg * 2.0 - 1.0;
  vec3 tNorm = vec3(nXZ.x, sqrt(max(0.04, 1.0 - dot(nXZ, nXZ))), nXZ.y);
  vec3 tangentX = normalize(vec3(tNorm.y, -tNorm.x, 0.0));
  vec3 tangentZ = cross(tangentX, tNorm);

  float radius = 0.42;
  float alpha = 0.44;

  float shadowShift = 0.0;
  if (state == 2.0) {
    radius = 0.50;
    alpha = 0.49;
  } else if (state == 3.0) {
    radius = 0.44;
    alpha = 0.40;
  } else if (state == 4.0) {
    float simZ = max(0.0, aInfo.z - 1.0);
    float estVz = (speed - 0.40) * 4.4;
    float airLift = max(0.0, simZ + estVz * uSubTick);
    radius = clamp(0.46 - airLift * 0.011, 0.22, 0.46);
    alpha = clamp(0.42 - airLift * 0.015, 0.08, 0.42);
    shadowShift = min(airLift, 20.0);
  } else if (speed > 0.05 && state == 0.0) {
    float hop = abs(sin(uTime * (6.5 + min(speed * 4.0, 7.5)) + phase));
    radius *= mix(1.03, 0.93, hop);
    alpha *= mix(1.04, 0.88, hop);
  }

  vec3 center = vec3((gx - 32.0) * WORLD_SCALE, max(hC, 0.28 * HEIGHT_SCALE) + 0.042, (gy - 32.0) * WORLD_SCALE);
  // Offset shadow opposite sun dir (0.55, 0.85, 0.42), growing with altitude for clear sky depth!
  center.xz -= vec2(0.075, 0.058) + vec2(0.22, 0.17) * shadowShift;

  vec3 worldPos = center + (tangentX * aCorner.x + tangentZ * aCorner.y) * radius;
  // Extra lift along slope normal so steep hills don't clip the shadow edge
  worldPos += tNorm * 0.025;

  vLocal = aCorner;
  vAlpha = alpha;
  vState = state;
  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const SHADOW_FS = /* glsl */ `#version 300 es
precision highp float;

in vec2 vLocal;
in float vAlpha;
in float vState;

out vec4 fragColor;

void main() {
  float d = length(vLocal);
  if (d >= 1.0 || vAlpha <= 0.005) discard;

  // Soft penumbra with a crisp darker contact core right under the boots
  float core = smoothstep(0.62, 0.0, d);
  float soft = smoothstep(1.0, 0.18, d);
  float a = (soft * 0.65 + core * 0.35) * vAlpha;

  // Cool sunlit ambient-occlusion slate tint (slightly icier for frozen units)
  vec3 tint = (vState == 3.0)
    ? vec3(0.08, 0.20, 0.34)
    : vec3(0.07, 0.10, 0.17);

  fragColor = vec4(tint, a);
}
`;

// -----------------------------------------------------------------------------
// Instanced 3D Articulated Warrior Shaders
// -----------------------------------------------------------------------------
const WARRIOR_VS = /* glsl */ `#version 300 es
precision highp float;

// Per-vertex warrior model attributes
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aColor;
layout(location = 3) in float aPartId;

// Per-instance agent stream (stride 8 floats)
layout(location = 4) in vec4 aPosVel; // (gx, gy, vx, vy)
layout(location = 5) in vec4 aInfo;   // (kingdom, state, alive, tag)

uniform mat4 uVP;
uniform sampler2D uHeightTex;
${VOLCANO_GLSL}
uniform float uTime;
uniform float uSubTick;
uniform float uBaseScale;
uniform float uRave;
uniform float uLastFew;
uniform vec3 uHipPivotL;
uniform vec3 uHipPivotR;
uniform vec3 uShoulderR;
uniform vec3 uShoulderL;
uniform vec3 uBodyCenter;

out vec3 vNormal;
out vec3 vWorldPos;
out vec3 vBaseColor;
flat out float vPartId;
flat out int vKingdom;
flat out int vState;
out float vPhase;
out float vSpeed;

const float WORLD_SCALE = ${WORLD_SCALE.toFixed(2)};
const float HEIGHT_SCALE = ${HEIGHT_SCALE_VAL.toFixed(2)};
const float TEX_STEP = 1.0 / 64.0;

mat3 rotX(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat3(
    1.0, 0.0, 0.0,
    0.0,   c,   s,
    0.0,  -s,   c
  );
}

mat3 rotY(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat3(
      c, 0.0,  -s,
    0.0, 1.0, 0.0,
      s, 0.0,   c
  );
}

mat3 rotZ(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat3(
      c,   s, 0.0,
     -s,   c, 0.0,
    0.0, 0.0, 1.0
  );
}

void main() {
  // Discard dead warriors outside the clip volume (zero fragment cost)
  if (aInfo.z <= 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vNormal = vec3(0.0, 1.0, 0.0);
    vWorldPos = vec3(0.0);
    vBaseColor = vec3(0.0);
    vPartId = 0.0;
    vKingdom = 0;
    vState = 0;
    vPhase = 0.0;
    vSpeed = 0.0;
    return;
  }

  int kingdom = clamp(int(aInfo.x + 0.5), 0, 5);
  int state = int(aInfo.y + 0.5);
  float sub = (state == 3) ? 0.0 : uSubTick;
  float vx = aPosVel.z;
  float vy = aPosVel.w;
  float gx = clamp(aPosVel.x + vx * sub, 1.0, 63.0);
  float gy = clamp(aPosVel.y + vy * sub, 1.0, 63.0);
  float speed = length(vec2(vx, vy));
  float phase = aInfo.w * 6.28318530718;

  float part = floor(aPartId + 0.5);

  vec3 pos = aPos;
  vec3 norm = aNormal;

  // Pocket God Islander States:
  // 0=chill, 1=dance, 2=panic, 3=frozen, 4=airborne, 5=popped, 6=on_fire, 7=swim
  bool isDancing = (state == 1);
  bool isPanicking = (state == 2);
  bool isFrozen = (state == 3);
  bool isAirborne = (state == 4);
  bool isOnFire = (state == 6);
  bool isSwimming = (state == 7);
  bool isFrantic = isPanicking || isOnFire;

  float animTime = isFrozen ? 0.0 : uTime;
  float speedFactor = clamp(speed * 3.0, 0.0, 1.0);
  float walkFreq = mix(5.5, 14.0, clamp(speed * 2.2, 0.0, 1.0));
  if (isFrantic) walkFreq = 18.5;
  if (isDancing) walkFreq = 9.5;
  float walkCycle = animTime * walkFreq + phase;

  // Charming organic villager height variation (subtle spotlight scale boost on final <=25 survivors!)
  float scale = uBaseScale * (0.92 + 0.16 * aInfo.w) * (1.0 + uLastFew * 0.42);

  float bounceY = 0.0;
  float torsoLean = 0.0;

  if (isFrozen) {
    float fPose = sin(phase * 1.7);
    if (part == 2.0) {
      vec3 rel = pos - uHipPivotL;
      mat3 m = rotX(-fPose * 0.35);
      pos = uHipPivotL + m * rel;
      norm = m * norm;
    } else if (part == 3.0) {
      vec3 rel = pos - uHipPivotR;
      mat3 m = rotX(fPose * 0.35);
      pos = uHipPivotR + m * rel;
      norm = m * norm;
    } else if (part == 4.0) {
      vec3 rel = pos - uShoulderR;
      mat3 m = rotX(-0.9) * rotZ(-0.35);
      pos = uShoulderR + m * rel;
      norm = m * norm;
    } else if (part == 5.0) {
      vec3 rel = pos - uShoulderL;
      mat3 m = rotX(-0.9) * rotZ(0.35);
      pos = uShoulderL + m * rel;
      norm = m * norm;
    }
  } else if (isAirborne) {
    float flail = uTime * 16.0 + phase * 1.3;
    if (part == 2.0) {
      vec3 rel = pos - uHipPivotL;
      mat3 m = rotX(sin(flail) * 0.9);
      pos = uHipPivotL + m * rel;
      norm = m * norm;
    } else if (part == 3.0) {
      vec3 rel = pos - uHipPivotR;
      mat3 m = rotX(-sin(flail * 1.07) * 0.9);
      pos = uHipPivotR + m * rel;
      norm = m * norm;
    } else if (part == 4.0) {
      vec3 rel = pos - uShoulderR;
      mat3 m = rotZ(-2.2 + sin(flail * 1.3) * 0.6);
      pos = uShoulderR + m * rel;
      norm = m * norm;
    } else if (part == 5.0) {
      vec3 rel = pos - uShoulderL;
      mat3 m = rotZ(2.2 + cos(flail * 1.2) * 0.6);
      pos = uShoulderL + m * rel;
      norm = m * norm;
    }
  } else if (isSwimming) {
    // Bobbing & paddling happily in the turquoise lagoon!
    float pad = sin(animTime * 8.0 + phase);
    bounceY = -0.30 + sin(animTime * 3.5 + phase) * 0.08;
    torsoLean = 0.25;
    if (part == 4.0) {
      vec3 rel = pos - uShoulderR;
      mat3 m = rotX(-0.8 + pad * 0.7) * rotZ(-0.35);
      pos = uShoulderR + m * rel;
      norm = m * norm;
    } else if (part == 5.0) {
      vec3 rel = pos - uShoulderL;
      mat3 m = rotX(-0.8 - pad * 0.7) * rotZ(0.35);
      pos = uShoulderL + m * rel;
      norm = m * norm;
    }
  } else {
    float legAmp = mix(0.06, 0.80, speedFactor);
    if (isFrantic) legAmp = 0.95;
    if (isDancing) legAmp = 0.45;
    float legSwing = sin(walkCycle) * legAmp;

    // Joyful dance hops & hyper-energetic Electric Tiki Rave jumps!
    bounceY = abs(sin(walkCycle)) * mix(0.015, 0.12, speedFactor);
    if (isDancing) {
      float raveMul = 1.0 + uRave * 1.45;
      float danceRate = mix(7.8, 13.5, uRave);
      bounceY = abs(sin(animTime * danceRate + phase)) * 0.22 * raveMul;
    }
    if (isFrantic) bounceY = abs(sin(animTime * 15.0 + phase)) * 0.19;

    torsoLean = mix(0.0, 0.12, speedFactor) + (isFrantic ? 0.14 : 0.0);

    if (part == 2.0) {
      vec3 rel = pos - uHipPivotL;
      mat3 m = rotX(-legSwing);
      pos = uHipPivotL + m * rel;
      norm = m * norm;
    } else if (part == 3.0) {
      vec3 rel = pos - uHipPivotR;
      mat3 m = rotX(legSwing);
      pos = uHipPivotR + m * rel;
      norm = m * norm;
    } else if (part == 4.0) {
      // Right arm: wave wildly overhead when panicking/on-fire, cheer up when dancing!
      vec3 rel = pos - uShoulderR;
      mat3 m;
      if (isFrantic) {
        float w = sin(animTime * 22.0 + phase * 1.7);
        m = rotZ(-2.35 + w * 0.45) * rotX(-0.25 + w * 0.35);
      } else if (isDancing) {
        float w = sin(animTime * 8.5 + phase * 1.5);
        m = rotZ(-1.85 + w * 0.45) * rotX(-0.35);
      } else {
        m = rotX(legSwing * 0.65) * rotZ(-0.12);
      }
      pos = uShoulderR + m * rel;
      norm = m * norm;
    } else if (part == 5.0) {
      // Left arm: mirror overhead panic wave / cheerful dance wave!
      vec3 rel = pos - uShoulderL;
      mat3 m;
      if (isFrantic) {
        float w = cos(animTime * 22.0 + phase * 1.7);
        m = rotZ(2.35 + w * 0.45) * rotX(-0.25 - w * 0.35);
      } else if (isDancing) {
        float w = sin(animTime * 8.5 + phase * 1.5 + 1.2);
        m = rotZ(1.85 + w * 0.45) * rotX(-0.35);
      } else {
        m = rotX(-legSwing * 0.65) * rotZ(0.12);
      }
      pos = uShoulderL + m * rel;
      norm = m * norm;
    } else if (part == 6.0) {
      pos.x += sin(animTime * 7.5 + pos.y * 8.0 + phase) * 0.045;
    }

    if (torsoLean > 0.001) {
      mat3 lean = rotX(torsoLean);
      pos = lean * pos;
      norm = lean * norm;
    }
    if (isDancing) {
      // Fun playful hip wiggle while dancing!
      mat3 wig = rotZ(sin(animTime * 7.8 + phase) * 0.14);
      pos = wig * pos;
      norm = wig * norm;
    }
    pos.y += bounceY;
  }

  // Model yaw to face velocity (vx, vy) -> world (+vx, 0, +vy); model faces +Z
  float yaw = (speed > 0.025) ? atan(vx, vy) : (phase - 3.14159265);
  mat3 mYaw = rotY(yaw);

  // Airborne head-over-heels 3D parabolic flight & tumbling spin!
  float airLift = 0.0;
  if (isAirborne) {
    float simZ = max(0.0, aInfo.z - 1.0);
    float estVz = (speed - 0.40) * 4.4;
    airLift = max(0.0, simZ + estVz * uSubTick);
    float spinDir = (aInfo.w > 0.5) ? 1.0 : -1.0;
    float tumblePitch = (uTime * (10.5 + speed * 3.5) + phase * 2.0) * spinDir;
    float tumbleRoll  = (uTime * (7.8 + speed * 2.4) + phase * 1.4) * (-spinDir);
    mat3 mTumble = rotZ(tumbleRoll) * rotX(tumblePitch);
    pos = uBodyCenter + mTumble * (pos - uBodyCenter);
    norm = mTumble * norm;
  }

  // Scale into world space & rotate to face heading
  pos = mYaw * (pos * scale);
  norm = normalize(mYaw * norm);

  // Exact 3D terrain height from simulation heightmap texture
  vec2 uv = clamp(vec2(gx, gy) * TEX_STEP, vec2(0.002), vec2(0.998));
  float rawH = texture(uHeightTex, uv).r;
  // Keep all islanders cleanly above the turquoise sea surface (0.28 * HEIGHT_SCALE) so coastal
  // walkers never dip vertically into underwater terrain near the beach edge!
  float groundY = max(rawH, 0.28) * HEIGHT_SCALE;

  vec2 xz = (vec2(gx, gy) - 32.0) * WORLD_SCALE;
  groundY = max(groundY, volcanoHeight(xz));
  vec3 worldPos = vec3(xz.x, groundY + airLift, xz.y) + pos;

  vNormal = norm;
  vWorldPos = worldPos;
  vBaseColor = aColor;
  vPartId = part;
  vKingdom = kingdom;
  vState = state;
  vPhase = phase;
  vSpeed = speed;

  gl_Position = uVP * vec4(worldPos, 1.0);
}
`;

const WARRIOR_FS = /* glsl */ `#version 300 es
precision highp float;

in vec3 vNormal;
in vec3 vWorldPos;
in vec3 vBaseColor;
flat in float vPartId;
flat in int vKingdom;
flat in int vState;
in float vPhase;
in float vSpeed;

uniform vec3 uEye;
uniform float uTime;
uniform float uRave;
uniform float uLastFew;

out vec4 fragColor;

${KINGDOM_COLORS_GLSL}

const vec3 SUN_DIR = normalize(vec3(0.55, 0.85, 0.42));
const vec3 SUN_COLOR = vec3(1.06, 0.98, 0.84);
const vec3 SKY_FILL = vec3(0.46, 0.64, 0.90);
const vec3 GROUND_FILL = vec3(0.30, 0.26, 0.20);

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uEye - vWorldPos);
  vec3 kColor = K_COLORS[clamp(vKingdom, 0, 5)];

  // Base albedo: vibrant festive island outfit on partId 1 & 6, warm natural skin/hair on 0/2/3/4/5
  vec3 albedo = vBaseColor;
  float maxC = max(albedo.r, max(albedo.g, albedo.b));
  float minC = min(albedo.r, min(albedo.g, albedo.b));
  float sat = maxC - minC;

  if (vPartId == 1.0 || vPartId == 6.0) {
    float shade = clamp(0.35 + 0.72 * maxC, 0.42, 1.06);
    albedo = kColor * shade;
  }

  // Cheerful sunlit tropical Pocket God shading
  float ndl = dot(N, SUN_DIR);
  float diff = clamp((ndl + 0.18) / 1.18, 0.0, 1.0);
  float lit = mix(diff, smoothstep(0.05, 0.92, diff), 0.35);

  float hemi = 0.5 + 0.5 * N.y;
  vec3 ambient = mix(GROUND_FILL, SKY_FILL, hemi);

  vec3 color = albedo * (ambient * 0.62 + SUN_COLOR * lit * 0.84);

  vec3 H = normalize(SUN_DIR + V);
  float ndh = max(dot(N, H), 1e-4);
  float ndv = max(dot(N, V), 0.0);
  float rimBase = max(1.0 - ndv, 1e-4);
  color += SUN_COLOR * pow(ndh, 24.0) * 0.07;

  float fresnel = pow(rimBase, 2.8);
  color += mix(vec3(0.86, 0.94, 1.0), kColor * 1.1, 0.35) * fresnel * 0.14;

  if (vPartId == 8.0) {
    color = max(color, albedo * 1.35);
  }

  // Special Pocket God Visual States!
  if (vState == 6) {
    // ON FIRE! Flickering hot orange-yellow flame glow as they sprint for the ocean!
    float flick = 0.5 + 0.5 * sin(uTime * 26.0 + vPhase * 5.0 + vWorldPos.y * 8.0);
    vec3 flameCol = mix(vec3(1.0, 0.32, 0.04), vec3(1.0, 0.92, 0.25), flick);
    color = mix(color, flameCol, 0.55 + 0.25 * flick);
    color += flameCol * pow(rimBase, 1.5) * 1.15;
  } else if (vState == 3) {
    // FROZEN: frosty glacier-cyan ice pop!
    vec3 iceTint = vec3(0.42, 0.86, 1.0);
    vec3 iceCore = vec3(0.68, 0.94, 1.0);
    float iceRim = pow(rimBase, 1.85);
    float iceSpec = pow(ndh, 52.0);
    color = mix(color, iceTint * (0.58 + 0.62 * hemi), 0.68);
    color += iceCore * iceRim * 0.78;
    color += vec3(0.92, 0.98, 1.0) * iceSpec * 0.65;
  } else if (vState == 4) {
    // AIRBORNE: bright sky lift while tumbling through the air!
    color += vec3(0.20, 0.26, 0.36) * fresnel;
  } else if (vState == 1) {
    // DANCING: sunlit sparkle — or full NEON RAINBOW DISCO WAVE during Electric Tiki Rave!
    float hopGlow = 0.5 + 0.5 * sin(uTime * 8.0 + vPhase);
    color += vec3(1.0, 0.90, 0.55) * fresnel * (0.14 + 0.16 * hopGlow);
    if (uRave > 0.01) {
      float wave = uTime * 7.5 + (vWorldPos.x + vWorldPos.z) * 0.18 + vPhase * 0.6;
      vec3 neon = 0.55 + 0.45 * cos(wave + vec3(0.0, 2.094, 4.188));
      float beat = 0.5 + 0.5 * sin(uTime * 13.5 + vPhase);
      color = mix(color, neon * 1.18, uRave * (0.48 + 0.26 * beat));
      color += neon * fresnel * uRave * 1.35;
    }
  }

  // Final-survivor golden-red beacon shimmer when <= 25 islanders remain so speedruns finish cleanly!
  if (uLastFew > 0.01) {
    float beacon = 0.5 + 0.5 * sin(uTime * 10.0 + vPhase);
    color += vec3(1.0, 0.85, 0.18) * (0.28 + 0.72 * fresnel) * (0.55 + 0.45 * beacon) * uLastFew;
  }

  // Gentle aerial perspective far away so distant armies sit nicely in the sunlit world
  float dist = length(uEye - vWorldPos);
  float fog = smoothstep(55.0, 155.0, dist) * 0.24;
  color = mix(color, vec3(0.70, 0.84, 0.96), fog);

  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;

// -----------------------------------------------------------------------------
// Shader compilation helpers
// -----------------------------------------------------------------------------
function compileShader(gl, type, source, label) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    console.error(`[warriors-3d] ${label} compile error:\n${info}`);
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl, vsSrc, fsSrc, label) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc, `${label} VS`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc, `${label} FS`);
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
    const info = gl.getProgramInfoLog(prog) || 'Unknown program link error';
    console.error(`[warriors-3d] ${label} link error:\n${info}`);
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

/**
 * Inspect warriorGeom once at initialization to derive accurate joint pivots
 * (left/right hips, left/right shoulders, body center) and height scale so GPU
 * articulation stays cleanly attached regardless of exact model proportions.
 */
function analyzeWarriorRig(geom) {
  const pos = geom.positions;
  const partIds = geom.partIds;
  const vCount = geom.vertexCount | 0;

  let minY = Infinity;
  let maxY = -Infinity;

  // Per-part accumulators for hip/shoulder detection
  let legLMinX = Infinity, legLMaxX = -Infinity, legLMaxY = -Infinity, legLZ = 0, legLC = 0;
  let legRMinX = Infinity, legRMaxX = -Infinity, legRMaxY = -Infinity, legRZ = 0, legRC = 0;

  for (let i = 0; i < vCount; i++) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    const p = partIds ? Math.round(partIds[i]) : 0;

    if (y < minY) minY = y;
    if (y > maxY) maxY = y;

    if (p === 2) {
      if (x < legLMinX) legLMinX = x;
      if (x > legLMaxX) legLMaxX = x;
      if (y > legLMaxY) legLMaxY = y;
      legLZ += z;
      legLC++;
    } else if (p === 3) {
      if (x < legRMinX) legRMinX = x;
      if (x > legRMaxX) legRMaxX = x;
      if (y > legRMaxY) legRMaxY = y;
      legRZ += z;
      legRC++;
    }
  }

  if (!Number.isFinite(minY) || !Number.isFinite(maxY) || maxY - minY < 0.05) {
    minY = 0;
    maxY = 1.0;
  }

  const modelHeight = maxY - minY;
  const baseScale = TARGET_WARRIOR_HEIGHT / modelHeight;

  const hipDefaultY = minY + modelHeight * 0.28;
  const hipPivotL = legLC > 0
    ? [0.5 * (legLMinX + legLMaxX), Math.max(minY + 0.1, legLMaxY - modelHeight * 0.03), legLZ / legLC]
    : [-0.10, hipDefaultY, 0.0];
  const hipPivotR = legRC > 0
    ? [0.5 * (legRMinX + legRMaxX), Math.max(minY + 0.1, legRMaxY - modelHeight * 0.03), legRZ / legRC]
    : [0.10, hipDefaultY, 0.0];

  // Shoulder band avoids being skewed upward by a tall sword blade or shield edge
  const bandLo = minY + modelHeight * 0.42;
  const bandHi = minY + modelHeight * 0.66;
  let shRMinAbsX = Infinity, shRY = 0, shRZ = 0, shRC = 0, shRSignX = 1;
  let shLMinAbsX = Infinity, shLY = 0, shLZ = 0, shLC = 0, shLSignX = -1;

  for (let i = 0; i < vCount; i++) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    const p = partIds ? Math.round(partIds[i]) : 0;

    if (y >= bandLo && y <= bandHi) {
      if (p === 4) {
        if (Math.abs(x) < shRMinAbsX) shRMinAbsX = Math.abs(x);
        shRSignX = x >= 0 ? 1 : -1;
        shRY += y;
        shRZ += z;
        shRC++;
      } else if (p === 5) {
        if (Math.abs(x) < shLMinAbsX) shLMinAbsX = Math.abs(x);
        shLSignX = x <= 0 ? -1 : 1;
        shLY += y;
        shLZ += z;
        shLC++;
      }
    }
  }

  const defaultShY = minY + modelHeight * 0.54;
  const shoulderR = shRC > 0
    ? [shRSignX * Math.max(0.14, shRMinAbsX + 0.02), Math.min(bandHi, Math.max(bandLo, shRY / shRC + modelHeight * 0.03)), (shRZ / shRC) * 0.25]
    : [0.22, defaultShY, 0.0];
  const shoulderL = shLC > 0
    ? [shLSignX * Math.max(0.14, shLMinAbsX + 0.02), Math.min(bandHi, Math.max(bandLo, shLY / shLC + modelHeight * 0.03)), (shLZ / shLC) * 0.25]
    : [-0.22, defaultShY, 0.0];

  const bodyCenter = [0.0, minY + modelHeight * 0.48, 0.0];

  return { baseScale, hipPivotL, hipPivotR, shoulderR, shoulderL, bodyCenter };
}

/**
 * Create the 10,000-instance 3D articulated warrior renderer.
 * @param {WebGL2RenderingContext} gl
 * @param {{ positions: Float32Array, normals: Float32Array, colors: Float32Array, partIds: Float32Array, vertexCount: number }} warriorGeom
 */
export function createWarriors3D(gl, warriorGeom, volcanoTex = null) {
  const noop = { render() {}, dispose() {} };
  if (!gl || !warriorGeom || !warriorGeom.positions) {
    console.warn('[warriors-3d] Missing gl context or warriorGeom; returning no-op renderer.');
    return noop;
  }

  const rawVerts = warriorGeom.vertexCount | 0;
  const maxVertsFromPos = (warriorGeom.positions.length / 3) | 0;
  const vertexCount = rawVerts > 0 ? Math.min(rawVerts, maxVertsFromPos) : maxVertsFromPos;
  if (vertexCount <= 0) {
    console.warn('[warriors-3d] Empty warrior geometry; returning no-op renderer.');
    return noop;
  }

  const positions = warriorGeom.positions;
  const normals = warriorGeom.normals && warriorGeom.normals.length >= vertexCount * 3
    ? warriorGeom.normals
    : (() => {
        const out = new Float32Array(vertexCount * 3);
        for (let i = 1; i < out.length; i += 3) out[i] = 1.0;
        return out;
      })();
  const colors = warriorGeom.colors && warriorGeom.colors.length >= vertexCount * 3
    ? warriorGeom.colors
    : (() => {
        const out = new Float32Array(vertexCount * 3);
        out.fill(0.9);
        return out;
      })();
  const partIds = warriorGeom.partIds && warriorGeom.partIds.length >= vertexCount
    ? warriorGeom.partIds
    : new Float32Array(vertexCount);

  const rig = analyzeWarriorRig({ positions, partIds, vertexCount });

  const warriorProgram = createProgram(gl, WARRIOR_VS, WARRIOR_FS, 'Warrior');
  const shadowProgram = createProgram(gl, SHADOW_VS, SHADOW_FS, 'WarriorShadow');
  if (!warriorProgram || !shadowProgram) {
    if (warriorProgram) gl.deleteProgram(warriorProgram);
    if (shadowProgram) gl.deleteProgram(shadowProgram);
    return noop;
  }

  // Uniform locations
  const wLoc = {
    uVP: gl.getUniformLocation(warriorProgram, 'uVP'),
    uHeightTex: gl.getUniformLocation(warriorProgram, 'uHeightTex'),
    uTime: gl.getUniformLocation(warriorProgram, 'uTime'),
    uSubTick: gl.getUniformLocation(warriorProgram, 'uSubTick'),
    uEye: gl.getUniformLocation(warriorProgram, 'uEye'),
    uRave: gl.getUniformLocation(warriorProgram, 'uRave'),
    uLastFew: gl.getUniformLocation(warriorProgram, 'uLastFew'),
    uBaseScale: gl.getUniformLocation(warriorProgram, 'uBaseScale'),
    uHipPivotL: gl.getUniformLocation(warriorProgram, 'uHipPivotL'),
    uHipPivotR: gl.getUniformLocation(warriorProgram, 'uHipPivotR'),
    uShoulderR: gl.getUniformLocation(warriorProgram, 'uShoulderR'),
    uShoulderL: gl.getUniformLocation(warriorProgram, 'uShoulderL'),
    uBodyCenter: gl.getUniformLocation(warriorProgram, 'uBodyCenter'),
  };

  const sLoc = {
    uVP: gl.getUniformLocation(shadowProgram, 'uVP'),
    uHeightTex: gl.getUniformLocation(shadowProgram, 'uHeightTex'),
    uSurfaceTex: gl.getUniformLocation(shadowProgram, 'uSurfaceTex'),
    uTime: gl.getUniformLocation(shadowProgram, 'uTime'),
    uSubTick: gl.getUniformLocation(shadowProgram, 'uSubTick'),
  };

  // Upload static constant rig uniforms once
  gl.useProgram(warriorProgram);
  gl.uniform1i(wLoc.uHeightTex, 0);
  gl.uniform1i(gl.getUniformLocation(warriorProgram, 'uVolcano'), 1);
  gl.uniform1f(wLoc.uBaseScale, rig.baseScale);
  gl.uniform3fv(wLoc.uHipPivotL, rig.hipPivotL);
  gl.uniform3fv(wLoc.uHipPivotR, rig.hipPivotR);
  gl.uniform3fv(wLoc.uShoulderR, rig.shoulderR);
  gl.uniform3fv(wLoc.uShoulderL, rig.shoulderL);
  gl.uniform3fv(wLoc.uBodyCenter, rig.bodyCenter);

  gl.useProgram(shadowProgram);
  gl.uniform1i(sLoc.uHeightTex, 0);
  gl.uniform1i(gl.getUniformLocation(shadowProgram, 'uVolcano'), 1);
  gl.uniform1i(sLoc.uSurfaceTex, 2);

  // Shared streaming instance buffer + pre-allocated alive-only compaction & visual smoothing buffers (ZERO GC!)
  let capacity = INITIAL_CAPACITY;
  let aliveStaging = new Float32Array(capacity * STRIDE_FLOATS);
  let visX = new Float32Array(capacity);
  let visY = new Float32Array(capacity);
  let visInit = new Uint8Array(capacity);
  let aliveCount = 0;
  const instanceBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuf);
  gl.bufferData(gl.ARRAY_BUFFER, capacity * STRIDE_BYTES, gl.STREAM_DRAW);

  function buildWarriorVAO(geomPositions, geomNormals, geomColors, geomPartIds, vCount) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const pb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.bufferData(gl.ARRAY_BUFFER, geomPositions.subarray(0, vCount * 3), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    const nb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, nb);
    gl.bufferData(gl.ARRAY_BUFFER, geomNormals.subarray(0, vCount * 3), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

    const cb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cb);
    gl.bufferData(gl.ARRAY_BUFFER, geomColors.subarray(0, vCount * 3), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 0, 0);

    const ptb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ptb);
    gl.bufferData(gl.ARRAY_BUFFER, geomPartIds.subarray(0, vCount), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuf);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, STRIDE_BYTES, 0);
    gl.vertexAttribDivisor(4, 1);

    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, STRIDE_BYTES, 16);
    gl.vertexAttribDivisor(5, 1);

    gl.bindVertexArray(null);
    return { vao, bufs: [pb, nb, cb, ptb], vCount };
  }

  // LOD0: Full handcrafted 240-tri warrior (close-up & mid zoom)
  const lod0 = buildWarriorVAO(positions, normals, colors, partIds, vertexCount);
  // LOD1: Ultra-lean 60-tri warrior (wide island overview — 4x faster GPU vertex rate!)
  const lod1Geom = buildLodWarriorGeometry();
  const lod1 = buildWarriorVAO(lod1Geom.positions, lod1Geom.normals, lod1Geom.colors, lod1Geom.partIds, lod1Geom.vertexCount);

  // ---------------------------------------------------------------------------
  // Shadow Disc Quad VAO (2 triangles, feathered in fragment shader)
  // ---------------------------------------------------------------------------
  const shadowVAO = gl.createVertexArray();
  gl.bindVertexArray(shadowVAO);

  const quadVerts = new Float32Array([
    -1, -1,
    -1,  1,
     1,  1,
    -1, -1,
     1,  1,
     1, -1,
  ]);
  const shadowQuadBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, shadowQuadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuf);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, STRIDE_BYTES, 0);
  gl.vertexAttribDivisor(1, 1);

  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, STRIDE_BYTES, 16);
  gl.vertexAttribDivisor(2, 1);

  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  let disposed = false;

  /**
   * Compact alive warriors & upload ONLY when simulation actually stepped (30Hz, not 120Hz!).
   * Grounded islanders use smoothed previous-to-current visual interpolation so shoreline
   * boundary reversals never cause 30Hz sawtooth jitter or overshoot into the ocean.
   */
  function syncAgents(agentsFloat, numAgents, snapAll = false) {
    if (disposed || !agentsFloat) return 0;
    const maxFromBuf = (agentsFloat.length / STRIDE_FLOATS) | 0;
    const count = Math.min(numAgents | 0, maxFromBuf);
    if (count > capacity) {
      capacity = count;
      aliveStaging = new Float32Array(capacity * STRIDE_FLOATS);
      visX = new Float32Array(capacity);
      visY = new Float32Array(capacity);
      visInit = new Uint8Array(capacity);
      gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuf);
      gl.bufferData(gl.ARRAY_BUFFER, capacity * STRIDE_BYTES, gl.STREAM_DRAW);
    }

    const forceSnap = snapAll || count === 1;
    let out = 0;
    for (let i = 0; i < count; i++) {
      const src = i * 8;
      const alive = agentsFloat[src + 6];
      if (alive > 0.5) {
        const x = agentsFloat[src];
        const y = agentsFloat[src + 1];
        const vx = agentsFloat[src + 2];
        const vy = agentsFloat[src + 3];
        const state = Math.round(agentsFloat[src + 5]);

        if (state === 4) {
          // Airborne: keep exact sim position & velocity for crisp parabolic flight + airLift,
          // and record end-of-tick extrapolated landing point so touchdown continues seamlessly.
          visX[i] = forceSnap ? x : Math.max(1.0, Math.min(63.0, x + vx));
          visY[i] = forceSnap ? y : Math.max(1.0, Math.min(63.0, y + vy));
          visInit[i] = 1;
          aliveStaging[out]     = x;
          aliveStaging[out + 1] = y;
          aliveStaging[out + 2] = vx;
          aliveStaging[out + 3] = vy;
        } else if (state === 3 || forceSnap || !visInit[i]) {
          // Frozen, newly spawned, or explicit reset/slow-mo single victim: snap cleanly.
          visX[i] = x;
          visY[i] = y;
          visInit[i] = 1;
          aliveStaging[out]     = x;
          aliveStaging[out + 1] = y;
          aliveStaging[out + 2] = 0;
          aliveStaging[out + 3] = 0;
        } else {
          const dx = x - visX[i];
          const dy = y - visY[i];
          if (dx * dx + dy * dy > 2.25) {
            // Teleport / world reset without snap flag
            visX[i] = x;
            visY[i] = y;
            aliveStaging[out]     = x;
            aliveStaging[out + 1] = y;
            aliveStaging[out + 2] = 0;
            aliveStaging[out + 3] = 0;
          } else {
            const px = visX[i];
            const py = visY[i];
            // Gentle low-pass damping eliminates 15Hz shoreline bounce while keeping sprinting responsive.
            const alpha = (state === 2 || state === 6) ? 0.55 : 0.25;
            const nx = px + dx * alpha;
            const ny = py + dy * alpha;
            visX[i] = nx;
            visY[i] = ny;
            aliveStaging[out]     = px;
            aliveStaging[out + 1] = py;
            aliveStaging[out + 2] = nx - px;
            aliveStaging[out + 3] = ny - py;
          }
        }
        aliveStaging[out + 4] = agentsFloat[src + 4];
        aliveStaging[out + 5] = agentsFloat[src + 5];
        aliveStaging[out + 6] = alive;
        aliveStaging[out + 7] = agentsFloat[src + 7];
        out += 8;
      } else {
        visInit[i] = 0;
      }
    }
    aliveCount = out >>> 3;
    if (aliveCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, aliveStaging, 0, out);
    }
    return aliveCount;
  }

  /**
   * Render all compacted living instanced 3D warriors with buttery 120Hz sub-tick interpolation
   * and automatic distance LOD!
   */
  function render(vp, eye, heightTex, surfaceTex, agentsFloat, numAgents, timeSec, subTick = 0, camDist = 60, raveAmt = 0, lastFewAmt = 0) {
    if (disposed || !vp) return;
    if (aliveCount <= 0 && agentsFloat) {
      syncAgents(agentsFloat, numAgents);
    }
    if (aliveCount <= 0) return;

    const t = Number.isFinite(timeSec) ? timeSec : 0.0;
    const sub = Number.isFinite(subTick) ? Math.max(0, Math.min(1.0, subTick)) : 0.0;
    const rave = Number.isFinite(raveAmt) ? Math.max(0, Math.min(1.0, raveAmt)) : 0.0;
    const lastFew = Number.isFinite(lastFewAmt) ? Math.max(0, Math.min(1.0, lastFewAmt)) : 0.0;
    const eyeX = eye && Number.isFinite(eye[0]) ? eye[0] : 0.0;
    const eyeY = eye && Number.isFinite(eye[1]) ? eye[1] : 45.0;
    const eyeZ = eye && Number.isFinite(eye[2]) ? eye[2] : 45.0;

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, surfaceTex || heightTex || null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, volcanoTex);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, heightTex || null);

    // Pass 1: Soft dark contact shadows grounded on sunlit hills
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);

    gl.useProgram(shadowProgram);
    gl.uniformMatrix4fv(sLoc.uVP, false, vp);
    gl.uniform1f(sLoc.uTime, t);
    gl.uniform1f(sLoc.uSubTick, sub);

    gl.bindVertexArray(shadowVAO);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, aliveCount);

    // Pass 2: Adaptive LOD — full 162-tri chibi mesh when zoomed in or <= 1,500 remain,
    // lean 80-tri matching chibi mesh at wide overview (> 72 dist, ~6px tall on screen)
    // saving ~820,000 triangles every single frame!
    gl.disable(gl.BLEND);
    gl.depthMask(true);

    gl.useProgram(warriorProgram);
    gl.uniformMatrix4fv(wLoc.uVP, false, vp);
    gl.uniform1f(wLoc.uTime, t);
    gl.uniform1f(wLoc.uSubTick, sub);
    gl.uniform3f(wLoc.uEye, eyeX, eyeY, eyeZ);
    gl.uniform1f(wLoc.uRave, rave);
    gl.uniform1f(wLoc.uLastFew, lastFew);

    const mesh = (camDist > LOD_SWITCH_DIST && aliveCount > 1500) ? lod1 : lod0;
    gl.bindVertexArray(mesh.vao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, mesh.vCount, aliveCount);

    gl.bindVertexArray(null);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const b of lod0.bufs) gl.deleteBuffer(b);
    for (const b of lod1.bufs) gl.deleteBuffer(b);
    gl.deleteBuffer(shadowQuadBuf);
    gl.deleteBuffer(instanceBuf);
    gl.deleteVertexArray(lod0.vao);
    gl.deleteVertexArray(lod1.vao);
    gl.deleteVertexArray(shadowVAO);
    gl.deleteProgram(warriorProgram);
    gl.deleteProgram(shadowProgram);
  }

  return { syncAgents, render, dispose };
}

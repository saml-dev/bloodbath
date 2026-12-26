/**
 * Procedural low-poly 3D Ice Spire Cluster model.
 * Zero external dependencies. Returns flat non-indexed triangle buffers
 * matching CONTRACT_3D.md.
 */

const PART_EMISSIVE = 8;

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function add3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub3(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function normalize3(v) {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-8) return [0, 1, 0];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function lerpColor(c0, c1, t) {
  const k = clamp01(t);
  return [
    c0[0] + (c1[0] - c0[0]) * k,
    c0[1] + (c1[1] - c0[1]) * k,
    c0[2] + (c1[2] - c0[2]) * k,
  ];
}

/**
 * Computes a gradient ice color from deep glacier-cyan (t=0) to frost-white (t=1).
 */
function iceColor(t, jitter = 0) {
  const deepCyan = [0.14, 0.56, 0.85];
  const midCyan = [0.32, 0.80, 0.97];
  const brightIce = [0.66, 0.93, 1.0];
  const frostWhite = [0.94, 0.985, 1.0];

  let c;
  if (t < 0.35) {
    c = lerpColor(deepCyan, midCyan, t / 0.35);
  } else if (t < 0.72) {
    c = lerpColor(midCyan, brightIce, (t - 0.35) / 0.37);
  } else {
    c = lerpColor(brightIce, frostWhite, (t - 0.72) / 0.28);
  }

  return [
    clamp01(c[0] + jitter * 0.75),
    clamp01(c[1] + jitter * 0.85),
    clamp01(c[2] + jitter * 0.45),
  ];
}

/**
 * Builds an orthonormal basis (right, up, forward) around a normalized axis.
 */
function makeBasis(axis) {
  const up = normalize3(axis);
  const ref = Math.abs(up[0]) < 0.85 ? [1, 0, 0] : [0, 0, 1];
  const forward = normalize3(cross3(ref, up));
  const right = normalize3(cross3(up, forward));
  return { right, up, forward };
}

/**
 * Appends a single flat-shaded triangle whose winding is guaranteed
 * to face along `expectedOutward`.
 */
function pushTri(positions, normals, colors, partIds, a, b, c, colorA, colorB, colorC, expectedOutward, partId) {
  const e1 = sub3(b, a);
  const e2 = sub3(c, a);
  let n = cross3(e1, e2);
  const len = Math.hypot(n[0], n[1], n[2]);
  if (len < 1e-8) return;
  n = [n[0] / len, n[1] / len, n[2] / len];

  let p1 = b;
  let p2 = c;
  let c1 = colorB;
  let c2 = colorC;

  if (dot3(n, expectedOutward) < 0) {
    n = [-n[0], -n[1], -n[2]];
    p1 = c;
    p2 = b;
    c1 = colorC;
    c2 = colorB;
  }

  positions.push(
    a[0], a[1], a[2],
    p1[0], p1[1], p1[2],
    p2[0], p2[1], p2[2]
  );
  normals.push(
    n[0], n[1], n[2],
    n[0], n[1], n[2],
    n[0], n[1], n[2]
  );
  colors.push(
    colorA[0], colorA[1], colorA[2],
    c1[0], c1[1], c1[2],
    c2[0], c2[1], c2[2]
  );
  partIds.push(partId, partId, partId);
}

/**
 * Builds one jagged hexagonal crystal spire rooted flush at y=0.
 */
function addHexSpire(buffers, spec) {
  const {
    baseX,
    baseZ,
    tiltX,
    tiltZ,
    height,
    baseRadius,
    shoulderRadius,
    shoulderFrac,
    rotation,
    midFrac = null,
    midRadius = null,
    apexOffsetX = 0,
    apexOffsetZ = 0,
    radiusJitter = [],
    colorSeed = 0,
  } = spec;

  const sides = 6;
  const { positions, normals, colors, partIds } = buffers;

  const axis = normalize3([tiltX, 1.0, tiltZ]);
  const basis = makeBasis(axis);
  const baseCenter = [baseX, 0, baseZ];

  const makeGroundRing = () => {
    const ring = [];
    for (let i = 0; i < sides; i++) {
      const a = rotation + (i / sides) * Math.PI * 2;
      const jr = radiusJitter[i] ?? 1.0;
      const r = baseRadius * jr;
      // Project base ring onto y=0 plane with slight oval stretch along tilt
      const px = baseX + Math.cos(a) * r;
      const pz = baseZ - Math.sin(a) * r;
      ring.push([px, 0, pz]);
    }
    return ring;
  };

  const makeAxisRing = (frac, radius, irregularScale = 1.0) => {
    const dist = height * frac;
    const center = [
      baseCenter[0] + axis[0] * dist,
      baseCenter[1] + axis[1] * dist,
      baseCenter[2] + axis[2] * dist,
    ];
    const ring = [];
    for (let i = 0; i < sides; i++) {
      const a = rotation + (i / sides) * Math.PI * 2;
      const jr = 1 + ((radiusJitter[i] ?? 1.0) - 1) * irregularScale;
      const r = radius * jr;
      const ca = Math.cos(a);
      const sa = -Math.sin(a);
      const p = [
        center[0] + (basis.right[0] * ca + basis.forward[0] * sa) * r,
        Math.max(0.01, center[1] + (basis.right[1] * ca + basis.forward[1] * sa) * r),
        center[2] + (basis.right[2] * ca + basis.forward[2] * sa) * r,
      ];
      ring.push(p);
    }
    return { ring, center };
  };

  const rings = [{ ring: makeGroundRing(), center: baseCenter, t: 0.0 }];
  if (midFrac !== null && midRadius !== null) {
    const mid = makeAxisRing(midFrac, midRadius, 1.05);
    rings.push({ ring: mid.ring, center: mid.center, t: midFrac * 0.85 });
  }
  const shoulder = makeAxisRing(shoulderFrac, shoulderRadius, 0.9);
  rings.push({ ring: shoulder.ring, center: shoulder.center, t: shoulderFrac });

  // Build shaft tiers between rings
  for (let rIdx = 0; rIdx < rings.length - 1; rIdx++) {
    const lower = rings[rIdx];
    const upper = rings[rIdx + 1];

    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      const b0 = lower.ring[i];
      const b1 = lower.ring[next];
      const t1 = upper.ring[next];
      const t0 = upper.ring[i];

      const quadCenter = [
        (b0[0] + b1[0] + t1[0] + t0[0]) * 0.25,
        (b0[1] + b1[1] + t1[1] + t0[1]) * 0.25,
        (b0[2] + b1[2] + t1[2] + t0[2]) * 0.25,
      ];
      const midAxis = [
        (lower.center[0] + upper.center[0]) * 0.5,
        (lower.center[1] + upper.center[1]) * 0.5,
        (lower.center[2] + upper.center[2]) * 0.5,
      ];
      const outward = sub3(quadCenter, midAxis);

      // Alternating crisp facet brightness so hexagonal planes pop
      const facetWave = ((i + colorSeed + rIdx) % 2 === 0 ? 0.055 : -0.05);
      const cBottom = iceColor(lower.t, facetWave);
      const cTop = iceColor(upper.t, facetWave * 0.9);

      pushTri(positions, normals, colors, partIds, b0, b1, t1, cBottom, cBottom, cTop, outward, PART_EMISSIVE);
      pushTri(positions, normals, colors, partIds, b0, t1, t0, cBottom, cTop, cTop, outward, PART_EMISSIVE);
    }
  }

  // Build spear apex slightly offset from the top ring center for natural cleavage
  const apex = [
    baseCenter[0] + axis[0] * height + basis.right[0] * apexOffsetX + basis.forward[0] * apexOffsetZ,
    baseCenter[1] + axis[1] * height + basis.right[1] * apexOffsetX + basis.forward[1] * apexOffsetZ,
    baseCenter[2] + axis[2] * height + basis.right[2] * apexOffsetX + basis.forward[2] * apexOffsetZ,
  ];

  // Clamp exact apex height only if needed; ensure strictly above shoulder
  if (apex[1] < shoulder.center[1] + 0.1) {
    apex[1] = shoulder.center[1] + 0.1;
  }

  const tipCenter = add3(shoulder.center, [0, 0, 0]);
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    const s0 = shoulder.ring[i];
    const s1 = shoulder.ring[next];

    const faceCenter = [
      (s0[0] + s1[0] + apex[0]) / 3,
      (s0[1] + s1[1] + apex[1]) / 3,
      (s0[2] + s1[2] + apex[2]) / 3,
    ];
    const outward = sub3(faceCenter, tipCenter);

    const facetWave = ((i + colorSeed) % 2 === 0 ? 0.06 : -0.045);
    const cShoulder = iceColor(shoulderFrac + 0.06, facetWave);
    const cApex = iceColor(1.0, facetWave * 0.4);

    pushTri(positions, normals, colors, partIds, s0, s1, apex, cShoulder, cShoulder, cApex, outward, PART_EMISSIVE);
  }
}

/**
 * Builds a dramatic jagged hexagonal Ice Spire Cluster (base y=0, height ~2.5).
 * Includes 1 tall central tilted crystal spear flanked by 4 angled ice shards.
 */
export function buildIceCrystalGeometry() {
  const buffers = {
    positions: [],
    normals: [],
    colors: [],
    partIds: [],
  };

  // 1 tall central tilted hexagonal crystal spear (peak y ~2.50)
  addHexSpire(buffers, {
    baseX: 0.0,
    baseZ: 0.0,
    tiltX: 0.14,
    tiltZ: 0.08,
    height: 2.53,
    baseRadius: 0.36,
    midFrac: 0.34,
    midRadius: 0.34,
    shoulderFrac: 0.67,
    shoulderRadius: 0.27,
    rotation: 0.25,
    apexOffsetX: 0.025,
    apexOffsetZ: -0.015,
    radiusJitter: [1.08, 0.94, 1.05, 0.92, 1.06, 0.95],
    colorSeed: 0,
  });

  // 4 smaller angled flanking ice shards radiating outward
  const shards = [
    // Front-left medium shard
    {
      baseX: -0.32,
      baseZ: 0.24,
      tiltX: -0.44,
      tiltZ: 0.34,
      height: 1.54,
      baseRadius: 0.23,
      shoulderFrac: 0.61,
      shoulderRadius: 0.16,
      rotation: 0.72,
      apexOffsetX: -0.015,
      apexOffsetZ: 0.012,
      radiusJitter: [1.06, 0.92, 1.04, 0.95, 1.02, 0.96],
      colorSeed: 1,
    },
    // Back-right taller flanking shard
    {
      baseX: 0.24,
      baseZ: -0.28,
      tiltX: 0.32,
      tiltZ: -0.40,
      height: 1.76,
      baseRadius: 0.24,
      shoulderFrac: 0.64,
      shoulderRadius: 0.17,
      rotation: 1.15,
      apexOffsetX: 0.018,
      apexOffsetZ: -0.012,
      radiusJitter: [0.95, 1.07, 0.93, 1.05, 0.96, 1.04],
      colorSeed: 0,
    },
    // Front-right sharp low shard
    {
      baseX: 0.34,
      baseZ: 0.16,
      tiltX: 0.56,
      tiltZ: 0.24,
      height: 1.18,
      baseRadius: 0.19,
      shoulderFrac: 0.57,
      shoulderRadius: 0.13,
      rotation: 0.4,
      apexOffsetX: 0.012,
      apexOffsetZ: 0.01,
      radiusJitter: [1.05, 0.93, 1.06, 0.94, 1.02, 0.95],
      colorSeed: 1,
    },
    // Back-left jutting shard
    {
      baseX: -0.28,
      baseZ: -0.24,
      tiltX: -0.60,
      tiltZ: -0.36,
      height: 0.96,
      baseRadius: 0.17,
      shoulderFrac: 0.55,
      shoulderRadius: 0.115,
      rotation: 1.55,
      apexOffsetX: -0.012,
      apexOffsetZ: -0.01,
      radiusJitter: [0.94, 1.06, 0.96, 1.04, 0.93, 1.05],
      colorSeed: 0,
    },
  ];

  for (let i = 0; i < shards.length; i++) {
    addHexSpire(buffers, shards[i]);
  }

  const positions = new Float32Array(buffers.positions);
  const normals = new Float32Array(buffers.normals);
  const colors = new Float32Array(buffers.colors);
  const partIds = new Float32Array(buffers.partIds);
  const vertexCount = buffers.partIds.length;

  return {
    positions,
    normals,
    colors,
    partIds,
    vertexCount,
  };
}

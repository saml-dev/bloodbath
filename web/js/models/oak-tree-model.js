// Stylized low-poly Broadleaf Oak Tree (base y=0, height ~1.95).
// Pure browser ES module with zero external dependencies.

const GOLDEN_RATIO = (1 + Math.sqrt(5)) * 0.5;

const ICO_BASE_VERTS = [
  [-1, GOLDEN_RATIO, 0],
  [1, GOLDEN_RATIO, 0],
  [-1, -GOLDEN_RATIO, 0],
  [1, -GOLDEN_RATIO, 0],
  [0, -1, GOLDEN_RATIO],
  [0, 1, GOLDEN_RATIO],
  [0, -1, -GOLDEN_RATIO],
  [0, 1, -GOLDEN_RATIO],
  [GOLDEN_RATIO, 0, -1],
  [GOLDEN_RATIO, 0, 1],
  [-GOLDEN_RATIO, 0, -1],
  [-GOLDEN_RATIO, 0, 1],
].map((v) => normalize(v));

const ICO_FACES = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];

const SUN_DIR = normalize([0.55, 0.85, 0.42]);

function clamp01(value) {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function add(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scale(v, s) {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize(v) {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-8) return [0, 1, 0];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function mixColor(c0, c1, t) {
  const k = clamp01(t);
  return [
    lerp(c0[0], c1[0], k),
    lerp(c0[1], c1[1], k),
    lerp(c0[2], c1[2], k),
  ];
}

function rotateXYZ(v, rx, ry, rz) {
  let [x, y, z] = v;

  if (rx !== 0) {
    const c = Math.cos(rx);
    const s = Math.sin(rx);
    const ny = y * c - z * s;
    const nz = y * s + z * c;
    y = ny;
    z = nz;
  }

  if (ry !== 0) {
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    const nx = x * c + z * s;
    const nz = -x * s + z * c;
    x = nx;
    z = nz;
  }

  if (rz !== 0) {
    const c = Math.cos(rz);
    const s = Math.sin(rz);
    const nx = x * c - y * s;
    const ny = x * s + y * c;
    x = nx;
    y = ny;
  }

  return [x, y, z];
}

function makeBasis(dir) {
  const up = normalize(dir);
  const ref = Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const right = normalize(cross(ref, up));
  const forward = normalize(cross(up, right));
  return { right, up, forward };
}

function pushTri(out, a, b, c, color, partId, outwardHint) {
  let v0 = a;
  let v1 = b;
  let v2 = c;
  let n = cross(sub(v1, v0), sub(v2, v0));

  if (outwardHint && dot(n, outwardHint) < 0) {
    const tmp = v1;
    v1 = v2;
    v2 = tmp;
    n = scale(n, -1);
  }

  const unitN = normalize(n);
  const r = clamp01(color[0]);
  const g = clamp01(color[1]);
  const bl = clamp01(color[2]);

  out.positions.push(
    v0[0], v0[1], v0[2],
    v1[0], v1[1], v1[2],
    v2[0], v2[1], v2[2],
  );
  out.normals.push(
    unitN[0], unitN[1], unitN[2],
    unitN[0], unitN[1], unitN[2],
    unitN[0], unitN[1], unitN[2],
  );
  out.colors.push(
    r, g, bl,
    r, g, bl,
    r, g, bl,
  );
  out.partIds.push(partId, partId, partId);
}

function addTaperedTube(out, rings, sides, partId, opts = {}) {
  const {
    darkColor = [0.33, 0.20, 0.12],
    lightColor = [0.51, 0.33, 0.19],
    twist = 0,
    capStart = false,
    capEnd = false,
  } = opts;

  if (!rings || rings.length < 2 || sides < 3) return;

  const builtRings = [];
  for (let ri = 0; ri < rings.length; ri++) {
    const ring = rings[ri];
    const prev = rings[Math.max(0, ri - 1)].center;
    const next = rings[Math.min(rings.length - 1, ri + 1)].center;
    const tangent = ri === 0 && opts.flatBase
      ? [0, 1, 0]
      : normalize(sub(next, prev));
    const { right, forward } = makeBasis(tangent);
    const pts = [];
    for (let si = 0; si < sides; si++) {
      const ang = (si / sides) * Math.PI * 2 + twist * ri;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const rx = scale(right, ca * ring.radius);
      const rz = scale(forward, sa * ring.radius);
      pts.push(add(ring.center, add(rx, rz)));
    }
    builtRings.push({ center: ring.center, pts, tangent });
  }

  const maxRi = builtRings.length - 1;
  for (let ri = 0; ri < maxRi; ri++) {
    const r0 = builtRings[ri];
    const r1 = builtRings[ri + 1];
    const midCenter = scale(add(r0.center, r1.center), 0.5);
    const heightT = (ri + 0.5) / maxRi;

    for (let si = 0; si < sides; si++) {
      const nextSi = (si + 1) % sides;
      const a = r0.pts[si];
      const b = r0.pts[nextSi];
      const c = r1.pts[nextSi];
      const d = r1.pts[si];

      const quadCenter = scale(add(add(a, b), add(c, d)), 0.25);
      const outward = sub(quadCenter, midCenter);
      const n = normalize(outward);
      const sunAmt = clamp01(dot(n, SUN_DIR) * 0.5 + 0.5);
      const shadeT = clamp01(heightT * 0.55 + sunAmt * 0.45);
      const faceJitter = ((si * 3 + ri * 7) % 5 - 2) * 0.012;
      const col = mixColor(darkColor, lightColor, shadeT + faceJitter);

      pushTri(out, a, b, c, col, partId, outward);
      pushTri(out, a, c, d, col, partId, outward);
    }
  }

  if (capStart) {
    const r0 = builtRings[0];
    const outward = scale(r0.tangent, -1);
    for (let si = 0; si < sides; si++) {
      const nextSi = (si + 1) % sides;
      pushTri(out, r0.center, r0.pts[nextSi], r0.pts[si], darkColor, partId, outward);
    }
  }

  if (capEnd) {
    const rLast = builtRings[maxRi];
    const outward = rLast.tangent;
    const endColor = mixColor(darkColor, lightColor, 0.85);
    for (let si = 0; si < sides; si++) {
      const nextSi = (si + 1) % sides;
      pushTri(out, rLast.center, rLast.pts[si], rLast.pts[nextSi], endColor, partId, outward);
    }
  }
}

function addLeafPuff(out, puff) {
  const {
    center,
    radii,
    rotation,
    shadowColor,
    midColor,
    sunColor,
    jitterSeed = 0,
  } = puff;

  const verts = ICO_BASE_VERTS.map((base, idx) => {
    const wobble = 1.0 + Math.sin(idx * 2.17 + jitterSeed * 3.7) * 0.065;
    const scaled = [
      base[0] * radii[0] * wobble,
      base[1] * radii[1] * wobble,
      base[2] * radii[2] * wobble,
    ];
    return add(center, rotateXYZ(scaled, rotation[0], rotation[1], rotation[2]));
  });

  for (let fi = 0; fi < ICO_FACES.length; fi++) {
    const [ia, ib, ic] = ICO_FACES[fi];
    const a = verts[ia];
    const b = verts[ib];
    const c = verts[ic];
    const centroid = scale(add(add(a, b), c), 1 / 3);
    const outward = sub(centroid, center);
    const n = normalize(outward);

    const sunDot = dot(n, SUN_DIR) * 0.5 + 0.5;
    const upBias = n[1] * 0.5 + 0.5;
    const light = clamp01(sunDot * 0.62 + upBias * 0.38);
    const facetJitter = Math.sin(fi * 4.13 + jitterSeed * 5.9) * 0.04;
    const t = clamp01(light + facetJitter);

    const col = t < 0.5
      ? mixColor(shadowColor, midColor, t * 2)
      : mixColor(midColor, sunColor, (t - 0.5) * 2);

    pushTri(out, a, b, c, col, 7, outward);
  }
}

export function buildOakTreeGeometry() {
  const out = {
    positions: [],
    normals: [],
    colors: [],
    partIds: [],
  };

  // Gently tapered warm brown trunk with flared root base seated at y=0 (partId = 0).
  addTaperedTube(
    out,
    [
      { center: [0.0, 0.0, 0.0], radius: 0.165 },
      { center: [0.01, 0.18, 0.0], radius: 0.118 },
      { center: [-0.015, 0.52, 0.012], radius: 0.095 },
      { center: [0.01, 0.88, -0.01], radius: 0.076 },
      { center: [0.0, 1.18, 0.0], radius: 0.058 },
    ],
    7,
    0,
    {
      darkColor: [0.31, 0.18, 0.10],
      lightColor: [0.52, 0.33, 0.19],
      twist: 0.18,
      flatBase: true,
      capStart: true,
      capEnd: true,
    },
  );

  // Branch stub 1 (left-front angling up into the left leaf puff).
  addTaperedTube(
    out,
    [
      { center: [-0.02, 0.58, 0.015], radius: 0.068 },
      { center: [-0.19, 0.78, 0.07], radius: 0.050 },
      { center: [-0.34, 0.99, 0.12], radius: 0.034 },
    ],
    5,
    0,
    {
      darkColor: [0.33, 0.19, 0.11],
      lightColor: [0.50, 0.31, 0.18],
      twist: 0.12,
      capEnd: true,
    },
  );

  // Branch stub 2 (right-back angling up into the right leaf puff).
  addTaperedTube(
    out,
    [
      { center: [0.015, 0.68, -0.015], radius: 0.064 },
      { center: [0.20, 0.88, -0.08], radius: 0.046 },
      { center: [0.37, 1.07, -0.14], radius: 0.032 },
    ],
    5,
    0,
    {
      darkColor: [0.33, 0.19, 0.11],
      lightColor: [0.50, 0.31, 0.18],
      twist: -0.12,
      capEnd: true,
    },
  );

  // Four overlapping faceted icosahedral leaf puffs (partId = 7 for wind sway)
  // in warm sunlit olive / lime / emerald tones.
  const puffs = [
    // Main central canopy volume.
    {
      center: [0.0, 1.38, 0.0],
      radii: [0.56, 0.52, 0.54],
      rotation: [0.22, 0.48, -0.14],
      shadowColor: [0.16, 0.39, 0.17],
      midColor: [0.29, 0.60, 0.21],
      sunColor: [0.53, 0.77, 0.25],
      jitterSeed: 1.1,
    },
    // Sunlit upper crown tuft pushing total height to ~1.95.
    {
      center: [-0.14, 1.62, 0.09],
      radii: [0.36, 0.36, 0.35],
      rotation: [-0.35, 1.15, 0.28],
      shadowColor: [0.21, 0.45, 0.17],
      midColor: [0.39, 0.69, 0.22],
      sunColor: [0.64, 0.84, 0.28],
      jitterSeed: 2.3,
    },
    // Right canopy puff resting over the right branch stub.
    {
      center: [0.40, 1.19, -0.13],
      radii: [0.37, 0.32, 0.35],
      rotation: [0.41, -0.78, 0.19],
      shadowColor: [0.17, 0.41, 0.18],
      midColor: [0.32, 0.64, 0.23],
      sunColor: [0.55, 0.78, 0.27],
      jitterSeed: 3.7,
    },
    // Left canopy puff resting over the left branch stub.
    {
      center: [-0.38, 1.13, 0.13],
      radii: [0.36, 0.31, 0.34],
      rotation: [-0.28, 2.04, -0.32],
      shadowColor: [0.13, 0.36, 0.17],
      midColor: [0.23, 0.55, 0.23],
      sunColor: [0.45, 0.72, 0.26],
      jitterSeed: 5.2,
    },
  ];

  for (const puff of puffs) {
    addLeafPuff(out, puff);
  }

  const positions = new Float32Array(out.positions);
  const normals = new Float32Array(out.normals);
  const colors = new Float32Array(out.colors);
  const partIds = new Float32Array(out.partIds);
  const vertexCount = positions.length / 3;

  return { positions, normals, colors, partIds, vertexCount };
}

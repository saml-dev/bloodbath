/**
 * Procedural low-poly 3D Tropical Islander villager model
 * (Pocket-God / Animal-Crossing / Clash-Mini style).
 * Pure zero-dependency ES module exporting `buildIslanderGeometry()`.
 *
 * Orientation & scale:
 *   - Ground base at y = 0.0, tropical crown apex at y = 1.0
 *   - Faces +Z forward, +Y up, right-handed WebGL2 coordinates
 *   - Non-indexed flat-shaded triangle buffers with verified outward unit normals
 *
 * partIds:
 *   0 = static neutral (sun-kissed skin head, big dark eyes + shine dots,
 *       warm blush cheeks, dark-brown tufted hair cap, woven tan sash/belt)
 *   1 = festive island outfit tint (near-white neutral 0.85..1.0 for GPU tinting:
 *       flared tropical skirt/tunic + top flower/feather crown accent)
 *   2 = left leg & sandal foot (-X)
 *   3 = right leg & sandal foot (+X)
 *   4 = right arm (+X, resting/outstretched for wave/clap/paddle animation)
 *   5 = left arm (-X, resting/outstretched for wave/clap/paddle animation)
 */

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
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

function centroid(a, b, c) {
  return [
    (a[0] + b[0] + c[0]) / 3,
    (a[1] + b[1] + c[1]) / 3,
    (a[2] + b[2] + c[2]) / 3,
  ];
}

function createMeshBuilder() {
  const pos = [];
  const norm = [];
  const col = [];
  const pid = [];

  function pushVert(p, n, c, partId) {
    pos.push(p[0], p[1], p[2]);
    norm.push(n[0], n[1], n[2]);
    col.push(c[0], c[1], c[2]);
    pid.push(partId);
  }

  /**
   * Append a flat-shaded CCW triangle oriented so its normal aligns with `refOutward`.
   */
  function addTri(a, b, c, color, partId, refOutward) {
    let v1 = b;
    let v2 = c;
    let n = cross(sub(v1, a), sub(v2, a));
    const len = Math.hypot(n[0], n[1], n[2]);
    if (len < 1e-8) return;
    if (refOutward && dot(n, refOutward) < 0) {
      v1 = c;
      v2 = b;
      n = [-n[0], -n[1], -n[2]];
    }
    const unitN = [n[0] / len, n[1] / len, n[2] / len];
    pushVert(a, unitN, color, partId);
    pushVert(v1, unitN, color, partId);
    pushVert(v2, unitN, color, partId);
  }

  /**
   * Append a flat-shaded CCW quad (a, b, c, d in perimeter order).
   */
  function addQuad(a, b, c, d, color, partId, refOutward) {
    addTri(a, b, c, color, partId, refOutward);
    addTri(a, c, d, color, partId, refOutward);
  }

  /**
   * Connect two equal-length rings into a closed band of flat quads oriented
   * away from `center`. Optionally pass per-face color function `colorFn(i)`.
   */
  function addRingBand(lower, upper, colorFn, partId, center) {
    const n = lower.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = lower[i];
      const b = lower[j];
      const c = upper[j];
      const d = upper[i];
      const mid = [
        (a[0] + b[0] + c[0] + d[0]) * 0.25,
        (a[1] + b[1] + c[1] + d[1]) * 0.25,
        (a[2] + b[2] + c[2] + d[2]) * 0.25,
      ];
      const color = typeof colorFn === "function" ? colorFn(i) : colorFn;
      addQuad(a, b, c, d, color, partId, sub(mid, center));
    }
  }

  /**
   * Fan-cap a planar ring oriented along `outward`.
   */
  function addRingCap(ring, color, partId, outward) {
    const n = ring.length;
    for (let i = 1; i < n - 1; i++) {
      addTri(ring[0], ring[i], ring[i + 1], color, partId, outward);
    }
  }

  /**
   * Create a 6-sided elliptical ring whose edge 0->1 is perpendicular to +Z
   * (giving a clean flat front face on +Z for eyes/features).
   */
  function hexRing(y, rx, rz, zOffset = 0, yFn = null) {
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const ang = (Math.PI / 6) + (i * Math.PI) / 3; // 30, 90, 150, 210, 270, 330 deg
      const px = Math.sin(ang) * rx;
      const pz = Math.cos(ang) * rz + zOffset;
      const py = yFn ? yFn(i, px, pz) : y;
      pts.push([px, py, pz]);
    }
    return pts;
  }

  /**
   * Create a 4-sided rectangular ring centered at (cx, y, cz).
   */
  function rectRing(cx, y, cz, hx, hz) {
    return [
      [cx - hx, y, cz + hz],
      [cx + hx, y, cz + hz],
      [cx + hx, y, cz - hz],
      [cx - hx, y, cz - hz],
    ];
  }

  /**
   * Append a pointed 4-sided pyramid/feather plume anchored at `baseRing`
   * meeting at `tip`, oriented outward from interior centroid.
   */
  function addPlume(baseRing, tip, colorFn, partId) {
    let bx = 0;
    let by = 0;
    let bz = 0;
    for (const p of baseRing) {
      bx += p[0];
      by += p[1];
      bz += p[2];
    }
    const n = baseRing.length;
    const inner = [
      (bx + tip[0]) / (n + 1),
      (by + tip[1]) / (n + 1),
      (bz + tip[2]) / (n + 1),
    ];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const mid = centroid(baseRing[i], baseRing[j], tip);
      const color = typeof colorFn === "function" ? colorFn(i) : colorFn;
      addTri(baseRing[i], baseRing[j], tip, color, partId, sub(mid, inner));
    }
  }

  return {
    addTri,
    addQuad,
    addRingBand,
    addRingCap,
    hexRing,
    rectRing,
    addPlume,
    build() {
      return {
        positions: new Float32Array(pos),
        normals: new Float32Array(norm),
        colors: new Float32Array(col),
        partIds: new Float32Array(pid),
        vertexCount: pos.length / 3,
      };
    },
  };
}

/**
 * Helper to slightly shift a base RGB color for low-poly facet variation.
 */
function shade(base, factor) {
  return [
    Math.min(1, Math.max(0, base[0] * factor)),
    Math.min(1, Math.max(0, base[1] * factor)),
    Math.min(1, Math.max(0, base[2] * factor)),
  ];
}

export function buildIslanderGeometry() {
  const m = createMeshBuilder();

  // --- Palette ---
  const SKIN = [0.89, 0.67, 0.49];
  const SKIN_SHADE = [0.82, 0.59, 0.42];
  const SKIN_HAND = [0.91, 0.70, 0.52];
  const SANDAL_SOLE = [0.46, 0.31, 0.18];
  const SASH_TAN = [0.76, 0.59, 0.37];
  const HAIR_DARK = [0.30, 0.19, 0.12];
  const HAIR_MID = [0.39, 0.26, 0.16];
  const EYE_DARK = [0.09, 0.07, 0.07];
  const EYE_SHINE = [0.99, 0.99, 0.99];
  const BLUSH = [0.95, 0.56, 0.50];

  // Near-white neutral values (0.85..1.0) so GPU tints outfits vibrantly
  const TINT_HIGH = [0.98, 0.98, 0.97];
  const TINT_MID = [0.92, 0.92, 0.91];
  const TINT_LOW = [0.86, 0.86, 0.85];

  // ---------------------------------------------------------------------------
  // 1. Legs & chunky barefoot sandals (partId = 2 left -X, partId = 3 right +X)
  //    y: 0.00 .. 0.24
  // ---------------------------------------------------------------------------
  for (const side of [-1, 1]) {
    const partId = side < 0 ? 2 : 3;
    const cx = side * 0.072;

    // Sandaled foot base (y: 0.00 .. 0.055), slightly extended toward +Z
    const footBottom = m.rectRing(cx, 0.0, 0.022, 0.048, 0.068);
    const footTop = m.rectRing(cx, 0.055, 0.022, 0.047, 0.066);
    m.addRingBand(
      footBottom,
      footTop,
      (i) => shade(SANDAL_SOLE, i === 0 ? 1.05 : i === 2 ? 0.88 : 0.96),
      partId,
      [cx, 0.027, 0.022],
    );
    m.addRingCap(footBottom, shade(SANDAL_SOLE, 0.82), partId, [0, -1, 0]);
    m.addRingCap(footTop, SKIN, partId, [0, 1, 0]);

    // Bare chunky ankle / calf (y: 0.05 .. 0.24), top tucked cleanly inside skirt
    const legLow = m.rectRing(cx, 0.05, 0.0, 0.039, 0.042);
    const legHigh = m.rectRing(cx, 0.24, 0.0, 0.042, 0.044);
    m.addRingBand(
      legLow,
      legHigh,
      (i) => shade(SKIN, i === 0 ? 1.02 : i === 2 ? 0.90 : 0.95),
      partId,
      [cx, 0.145, 0.0],
    );
  }

  // ---------------------------------------------------------------------------
  // 2. Flared tropical skirt / tunic (partId = 1, near-white for GPU tint)
  //    y: 0.20 .. 0.52
  // ---------------------------------------------------------------------------
  const skirtHem = m.hexRing(0.20, 0.22, 0.19);
  const skirtWaist = m.hexRing(0.34, 0.148, 0.128);
  const chestTop = m.hexRing(0.52, 0.142, 0.124);

  const skirtFacetColors = [TINT_HIGH, TINT_MID, TINT_LOW, TINT_MID, TINT_LOW, TINT_HIGH];
  m.addRingBand(
    skirtHem,
    skirtWaist,
    (i) => skirtFacetColors[i],
    1,
    [0, 0.27, 0],
  );
  m.addRingBand(
    skirtWaist,
    chestTop,
    (i) => (i % 2 === 0 ? TINT_HIGH : TINT_MID),
    1,
    [0, 0.43, 0],
  );
  // Bottom underside of skirt hem
  m.addRingCap(skirtHem, TINT_LOW, 1, [0, -1, 0]);

  // ---------------------------------------------------------------------------
  // 3. Woven tan sash / belt (partId = 0)
  //    y: 0.315 .. 0.38
  // ---------------------------------------------------------------------------
  const sashLow = m.hexRing(0.315, 0.166, 0.144);
  const sashHigh = m.hexRing(0.38, 0.159, 0.138);
  m.addRingBand(
    sashLow,
    sashHigh,
    (i) => shade(SASH_TAN, i % 2 === 0 ? 1.02 : 0.90),
    0,
    [0, 0.347, 0],
  );

  // ---------------------------------------------------------------------------
  // 4. Chunky outstretched/resting arms (partId = 4 right +X, partId = 5 left -X)
  //    y: 0.36 .. 0.50
  // ---------------------------------------------------------------------------
  for (const side of [-1, 1]) {
    const partId = side > 0 ? 4 : 5;
    const s = side;

    // Shoulder base tucked neatly into chest side
    const shoulder = [
      [s * 0.118, 0.50, 0.036],
      [s * 0.118, 0.50, -0.036],
      [s * 0.118, 0.422, -0.034],
      [s * 0.118, 0.422, 0.034],
    ];
    // Plump hand tip angling slightly outward & forward
    const hand = [
      [s * 0.272, 0.428, 0.068],
      [s * 0.272, 0.428, 0.004],
      [s * 0.272, 0.362, 0.006],
      [s * 0.272, 0.362, 0.066],
    ];
    const armCenter = [s * 0.195, 0.428, 0.018];
    m.addRingBand(
      shoulder,
      hand,
      (i) => shade(SKIN, i === 0 ? 1.03 : i === 2 ? 0.89 : 0.96),
      partId,
      armCenter,
    );
    m.addRingCap(hand, SKIN_HAND, partId, [s, -0.2, 0.15]);
  }

  // ---------------------------------------------------------------------------
  // 5. Oversized chibi head (partId = 0)
  //    y: 0.50 .. 0.84
  // ---------------------------------------------------------------------------
  const headJaw = m.hexRing(0.50, 0.145, 0.125);
  const headCheek = m.hexRing(0.65, 0.228, 0.205);
  const headCrown = m.hexRing(0.835, 0.196, 0.176);

  m.addRingBand(
    headJaw,
    headCheek,
    (i) => (i === 0 || i === 5 ? SKIN : SKIN_SHADE),
    0,
    [0, 0.575, 0],
  );
  m.addRingBand(
    headCheek,
    headCrown,
    (i) => shade(SKIN, i === 0 || i === 5 ? 1.02 : 0.93),
    0,
    [0, 0.742, 0],
  );

  // ---------------------------------------------------------------------------
  // 6. Expressive eyes, shine dots & rosy cheeks on flat +Z face (partId = 0)
  // ---------------------------------------------------------------------------
  const COS30 = Math.cos(Math.PI / 6);
  // Exact Z plane of the flat +Z cheek-to-crown face at height y
  function frontFaceZ(y) {
    const t = (y - 0.65) / (0.835 - 0.65);
    return (0.205 * (1 - t) + 0.176 * t) * COS30;
  }

  for (const side of [-1, 1]) {
    const ex = side * 0.056;
    const eyBot = 0.656;
    const eyTop = 0.718;
    const hw = 0.022;
    const zBot = frontFaceZ(eyBot) + 0.006;
    const zTop = frontFaceZ(eyTop) + 0.006;

    // Dark rounded-feel rectangular eye quad (2 tris)
    m.addQuad(
      [ex - hw, eyBot, zBot],
      [ex + hw, eyBot, zBot],
      [ex + hw, eyTop, zTop],
      [ex - hw, eyTop, zTop],
      EYE_DARK,
      0,
      [0, 0.14, 1],
    );

    // Tiny crisp white eye-shine glint triangle in upper-right corner (1 tri)
    const sx = ex + 0.007;
    const syBot = 0.692;
    const syTop = 0.710;
    const szBot = frontFaceZ(syBot) + 0.011;
    const szTop = frontFaceZ(syTop) + 0.011;
    m.addTri(
      [sx - 0.007, syBot, szBot],
      [sx + 0.009, syBot + 0.004, szBot],
      [sx + 0.002, syTop, szTop],
      EYE_SHINE,
      0,
      [0, 0.14, 1],
    );

    // Subtle rosy blush cheek triangle just beneath outer corner of eye (1 tri)
    const cx0 = side * 0.058;
    const cx1 = side * 0.095;
    const cyBot = 0.625;
    const cyTop = 0.648;
    const czBot = frontFaceZ(cyBot) + 0.005;
    const czTop = frontFaceZ(cyTop) + 0.005;
    m.addTri(
      [cx0, cyBot, czBot],
      [cx1, cyBot + 0.005, czBot],
      [(cx0 + cx1) * 0.5, cyTop, czTop],
      BLUSH,
      0,
      [0, 0.14, 1],
    );
  }

  // ---------------------------------------------------------------------------
  // 7. Warm dark-brown tufted island hair cap (partId = 0)
  //    y: 0.64 .. 0.895
  // ---------------------------------------------------------------------------
  // Higher at the forehead (+Z) to show off big eyes, lower at the back (-Z)
  const hairRimY = [0.752, 0.720, 0.645, 0.645, 0.720, 0.752];
  const hairLow = m.hexRing(0.74, 0.214, 0.194, -0.008, (i) => hairRimY[i]);
  const hairPeak = m.hexRing(0.848, 0.142, 0.132, -0.012);
  const hairApex = [0, 0.895, -0.014];

  m.addRingBand(
    hairLow,
    hairPeak,
    (i) => (i % 2 === 0 ? HAIR_DARK : HAIR_MID),
    0,
    [0, 0.76, -0.01],
  );
  m.addPlume(hairPeak, hairApex, (i) => (i % 2 === 0 ? HAIR_MID : HAIR_DARK), 0);

  // ---------------------------------------------------------------------------
  // 8. Tropical flower headband / lei ring + fuller feather crown (partId = 1)
  //    y: 0.765 .. 1.000 — strictly outside head & hair on all faces
  // ---------------------------------------------------------------------------
  const bandLow = m.hexRing(0.765, 0.224, 0.204, -0.002);
  const bandHigh = m.hexRing(0.832, 0.206, 0.186, -0.002);
  const bandTop = m.hexRing(0.846, 0.154, 0.142, -0.009);
  m.addRingBand(
    bandLow,
    bandHigh,
    (i) => (i % 2 === 0 ? TINT_HIGH : TINT_MID),
    1,
    [0, 0.798, -0.002],
  );
  m.addRingBand(
    bandHigh,
    bandTop,
    (i) => (i % 2 === 0 ? TINT_HIGH : TINT_MID),
    1,
    [0, 0.810, -0.005],
  );

  // Center tall plume reaching exact y = 1.000
  const centerBase = [
    [-0.044, 0.848, 0.044],
    [0.044, 0.848, 0.044],
    [0.040, 0.848, -0.024],
    [-0.040, 0.848, -0.024],
  ];
  m.addPlume(
    centerBase,
    [0.0, 1.0, 0.018],
    (i) => (i === 0 ? TINT_HIGH : i === 2 ? TINT_LOW : TINT_MID),
    1,
  );

  // Left & right fanning side petals/feathers
  for (const side of [-1, 1]) {
    const s = side;
    const petalBase = [
      [s * 0.022, 0.845, 0.046],
      [s * 0.092, 0.838, 0.028],
      [s * 0.084, 0.838, -0.026],
      [s * 0.018, 0.845, -0.014],
    ];
    m.addPlume(
      petalBase,
      [s * 0.145, 0.958, 0.010],
      (i) => (i === 0 || i === 1 ? TINT_HIGH : TINT_MID),
      1,
    );
  }

  return m.build();
}

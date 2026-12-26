/**
 * Procedural stylized low-poly 3D Pine Tree model.
 * Conforms to CONTRACT_3D.md:
 *   - Pure browser ES module, zero external dependencies
 *   - Base sits at y = 0, total height ~2.1 units
 *   - Flat non-indexed triangles with faceted outward unit normals
 *   - partId 0 = warm-brown tapered trunk, partId 7 = wind-swaying pine tiers
 */

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function shade(rgb, factor) {
  return [
    clamp01(rgb[0] * factor),
    clamp01(rgb[1] * factor),
    clamp01(rgb[2] * factor),
  ];
}

function mixColor(a, b, t) {
  const k = clamp01(t);
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

function cross(ax, ay, az, bx, by, bz) {
  return [
    ay * bz - az * by,
    az * bx - ax * bz,
    ax * by - ay * bx,
  ];
}

function normalize(x, y, z) {
  const len = Math.hypot(x, y, z);
  if (len < 1e-8) return [0, 1, 0];
  return [x / len, y / len, z / len];
}

function createGeometryBuilder() {
  const positions = [];
  const normals = [];
  const colors = [];
  const partIds = [];

  function pushVertex(p, n, c, partId) {
    positions.push(p[0], p[1], p[2]);
    normals.push(n[0], n[1], n[2]);
    colors.push(c[0], c[1], c[2]);
    partIds.push(partId);
  }

  /**
   * Appends a flat-shaded triangle whose CCW winding is guaranteed to face
   * away from `interiorRef`.
   */
  function addTri(a, b, c, ca, cb, cc, partId, interiorRef) {
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const acx = c[0] - a[0];
    const acy = c[1] - a[1];
    const acz = c[2] - a[2];

    let [nx, ny, nz] = cross(abx, aby, abz, acx, acy, acz);
    if (Math.hypot(nx, ny, nz) < 1e-8) return;

    const cx = (a[0] + b[0] + c[0]) / 3;
    const cy = (a[1] + b[1] + c[1]) / 3;
    const cz = (a[2] + b[2] + c[2]) / 3;

    const dx = cx - interiorRef[0];
    const dy = cy - interiorRef[1];
    const dz = cz - interiorRef[2];

    let p2 = b;
    let p3 = c;
    let c2 = cb;
    let c3 = cc;

    if (nx * dx + ny * dy + nz * dz < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
      p2 = c;
      p3 = b;
      c2 = cc;
      c3 = cb;
    }

    const n = normalize(nx, ny, nz);
    pushVertex(a, n, ca, partId);
    pushVertex(p2, n, c2, partId);
    pushVertex(p3, n, c3, partId);
  }

  function addQuad(a, b, c, d, ca, cb, cc, cd, partId, interiorRef) {
    addTri(a, b, c, ca, cb, cc, partId, interiorRef);
    addTri(a, c, d, ca, cc, cd, partId, interiorRef);
  }

  function build() {
    return {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      colors: new Float32Array(colors),
      partIds: new Float32Array(partIds),
      vertexCount: positions.length / 3,
    };
  }

  return { addTri, addQuad, build };
}

function ringPoint(radius, angle, y) {
  return [Math.cos(angle) * radius, y, Math.sin(angle) * radius];
}

function addTaperedRing(geo, sides, y0, r0, y1, r1, rot, col0, col1, partId, facetJitter) {
  const step = (Math.PI * 2) / sides;
  const ref = [0, (y0 + y1) * 0.5, 0];

  for (let i = 0; i < sides; i++) {
    const a0 = rot + i * step;
    const a1 = rot + (i + 1) * step;

    const p0 = ringPoint(r0, a0, y0);
    const p1 = ringPoint(r0, a1, y0);
    const p2 = ringPoint(r1, a1, y1);
    const p3 = ringPoint(r1, a0, y1);

    // Subtle alternating plank warmth so facets catch the golden sun crisply.
    const f = 1 + ((i % 2 === 0 ? 1 : -1) * facetJitter);
    const c0 = shade(col0, f);
    const c1 = shade(col1, f);

    geo.addQuad(p0, p1, p2, p3, c0, c0, c1, c1, partId, ref);
  }
}

function addPineTier(geo, opts) {
  const {
    sides = 6,
    baseY,
    tipY,
    radius,
    rot = 0,
    baseColor,
    tipColor,
    underColor,
    droop = 0.024,
    capRecess = 0.035,
    partId = 7,
  } = opts;

  const step = (Math.PI * 2) / sides;
  const tip = [0, tipY, 0];
  const centerUnder = [0, baseY + capRecess, 0];
  const sideRef = [0, baseY + (tipY - baseY) * 0.35, 0];
  const capRef = [0, tipY, 0];

  const rim = [];
  for (let i = 0; i < sides; i++) {
    const a = rot + i * step;
    const r = radius * (i % 2 === 0 ? 1.02 : 0.96);
    const y = baseY + (i % 2 === 0 ? -droop : droop * 0.6);
    rim.push(ringPoint(r, a, y));
  }

  for (let i = 0; i < sides; i++) {
    const p0 = rim[i];
    const p1 = rim[(i + 1) % sides];

    // Gentle per-facet value rhythm for lively low-poly foliage readability.
    const facetTone = 0.95 + ((i * 3) % sides) * 0.022;
    const cBase = shade(baseColor, facetTone);
    const cTip = shade(tipColor, facetTone * 1.02);

    geo.addTri(p0, p1, tip, cBase, cBase, cTip, partId, sideRef);

    const cUnder = shade(underColor, 0.92 + (i % 2) * 0.08);
    geo.addTri(p1, p0, centerUnder, cUnder, cUnder, shade(underColor, 0.85), partId, capRef);
  }
}

/**
 * Builds a stylized low-poly 3D Pine Tree geometry.
 * Base sits at y = 0, height is ~2.1 units.
 *
 * @returns {{
 *   positions: Float32Array,
 *   normals: Float32Array,
 *   colors: Float32Array,
 *   partIds: Float32Array,
 *   vertexCount: number,
 * }}
 */
export function buildPineTreeGeometry() {
  const geo = createGeometryBuilder();

  // --- Warm-brown tapered trunk (partId = 0) ---
  const trunkRoot = [0.34, 0.20, 0.11];
  const trunkMid = [0.44, 0.27, 0.15];
  const trunkTop = [0.50, 0.31, 0.18];
  const trunkSides = 6;

  // Flared root collar seated cleanly at y = 0.
  addTaperedRing(geo, trunkSides, 0.0, 0.21, 0.14, 0.145, 0.0, trunkRoot, trunkMid, 0, 0.055);
  // Main tapered shaft extending slightly inside the bottom pine tier.
  addTaperedRing(geo, trunkSides, 0.14, 0.145, 0.72, 0.105, 0.0, trunkMid, trunkTop, 0, 0.05);

  // Bottom trunk cap (facing -Y) for watertight base shadows.
  const capRef = [0, 0.2, 0];
  const origin = [0, 0, 0];
  const trunkCapColor = shade(trunkRoot, 0.8);
  const step = (Math.PI * 2) / trunkSides;
  for (let i = 0; i < trunkSides; i++) {
    const p0 = ringPoint(0.21, i * step, 0.0);
    const p1 = ringPoint(0.21, (i + 1) * step, 0.0);
    geo.addTri(p1, p0, origin, trunkCapColor, trunkCapColor, trunkCapColor, 0, capRef);
  }

  // --- 3 stacked, slightly rotated 6-sided pine tiers (partId = 7) ---
  // Palette progresses from deep forest green at bottom to sunlit emerald at the tip.
  const deepForest = [0.08, 0.29, 0.16];
  const richPine = [0.12, 0.41, 0.22];
  const brightPine = [0.18, 0.54, 0.26];
  const sunlitEmerald = [0.29, 0.71, 0.34];

  // Bottom tier — wide lush skirt
  addPineTier(geo, {
    sides: 6,
    baseY: 0.45,
    tipY: 1.22,
    radius: 0.78,
    rot: 0.0,
    baseColor: deepForest,
    tipColor: mixColor(deepForest, richPine, 0.85),
    underColor: shade(deepForest, 0.68),
    droop: 0.028,
    capRecess: 0.04,
    partId: 7,
  });

  // Middle tier — rotated 30° so boughs interlock cleanly
  addPineTier(geo, {
    sides: 6,
    baseY: 0.88,
    tipY: 1.66,
    radius: 0.61,
    rot: Math.PI / 6,
    baseColor: richPine,
    tipColor: mixColor(richPine, brightPine, 0.9),
    underColor: shade(richPine, 0.66),
    droop: 0.024,
    capRecess: 0.035,
    partId: 7,
  });

  // Top crown tier — rotated slightly off-axis, rising to y = 2.10
  addPineTier(geo, {
    sides: 6,
    baseY: 1.32,
    tipY: 2.10,
    radius: 0.43,
    rot: Math.PI / 12,
    baseColor: brightPine,
    tipColor: sunlitEmerald,
    underColor: shade(brightPine, 0.64),
    droop: 0.018,
    capRecess: 0.03,
    partId: 7,
  });

  return geo.build();
}

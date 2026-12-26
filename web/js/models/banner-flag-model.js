/**
 * Procedural 3D Rallying War Standard (Banner Flag) model.
 * Origin sits at y = 0 (ground base), total height ~3.2 units.
 * Pure zero-dependency ES module producing flat non-indexed triangles.
 */

export function buildBannerGeometry() {
  const positions = [];
  const normals = [];
  const colors = [];
  const partIds = [];

  function pushTri(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, partId) {
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-6) {
      nx /= len;
      ny /= len;
      nz /= len;
    } else {
      nx = 0;
      ny = 1;
      nz = 0;
    }

    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    colors.push(r, g, b, r, g, b, r, g, b);
    partIds.push(partId, partId, partId);
  }

  function pushQuad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, r, g, b, partId) {
    pushTri(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, partId);
    pushTri(ax, ay, az, cx, cy, cz, dx, dy, dz, r, g, b, partId);
  }

  function addCylinder(cx, cz, y0, y1, r0, r1, segs, col, partId, capBottom = false, capTop = false) {
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);

      const shade = 0.90 + 0.14 * (0.5 + 0.5 * Math.cos(a0 - 0.8));
      const cr = Math.min(1, col[0] * shade);
      const cg = Math.min(1, col[1] * shade);
      const cb = Math.min(1, col[2] * shade);

      const x00 = cx + c0 * r0, z00 = cz + s0 * r0;
      const x10 = cx + c1 * r0, z10 = cz + s1 * r0;
      const x11 = cx + c1 * r1, z11 = cz + s1 * r1;
      const x01 = cx + c0 * r1, z01 = cz + s0 * r1;

      pushQuad(x00, y0, z00, x10, y0, z10, x11, y1, z11, x01, y1, z01, cr, cg, cb, partId);

      if (capBottom && r0 > 0) {
        pushTri(cx, y0, cz, x10, y0, z10, x00, y0, z00, col[0] * 0.75, col[1] * 0.75, col[2] * 0.75, partId);
      }
      if (capTop && r1 > 0) {
        pushTri(cx, y1, cz, x01, y1, z01, x11, y1, z11, col[0], col[1], col[2], partId);
      }
    }
  }

  function addBox(x0, y0, z0, x1, y1, z1, col, partId) {
    const [r, g, b] = col;
    // Front (+Z)
    pushQuad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, r, g, b, partId);
    // Back (-Z)
    pushQuad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, r * 0.85, g * 0.85, b * 0.85, partId);
    // Right (+X)
    pushQuad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, r * 0.92, g * 0.92, b * 0.92, partId);
    // Left (-X)
    pushQuad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, r * 0.88, g * 0.88, b * 0.88, partId);
    // Top (+Y)
    pushQuad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, Math.min(1, r * 1.08), Math.min(1, g * 1.08), Math.min(1, b * 1.08), partId);
    // Bottom (-Y)
    pushQuad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, r * 0.72, g * 0.72, b * 0.72, partId);
  }

  // Palette (partId = 0 static neutral wood/stone/gold)
  const STONE = [0.58, 0.56, 0.53];
  const WOOD = [0.46, 0.30, 0.16];
  const WOOD_DARK = [0.36, 0.22, 0.12];
  const GOLD = [0.96, 0.76, 0.22];
  const GOLD_BRIGHT = [1.0, 0.88, 0.42];
  const GOLD_DARK = [0.76, 0.55, 0.12];

  // Ground plinth & base collar
  addCylinder(0, 0, 0.0, 0.10, 0.24, 0.20, 6, STONE, 0, true, true);
  addCylinder(0, 0, 0.10, 0.20, 0.13, 0.10, 6, GOLD_DARK, 0, false, true);

  // Tall wooden spear pole
  addCylinder(0, 0, 0.18, 2.70, 0.062, 0.048, 6, WOOD, 0, false, true);

  // Decorative golden grip & mounting rings along the pole
  addCylinder(0, 0, 0.90, 0.98, 0.072, 0.072, 6, GOLD, 0, true, true);
  addCylinder(0, 0, 1.54, 1.62, 0.076, 0.076, 6, GOLD, 0, true, true);
  addCylinder(0, 0, 2.50, 2.58, 0.078, 0.078, 6, GOLD, 0, true, true);

  // Subtle top mount arm supporting the upper edge of the banner
  addBox(0.02, 2.52, -0.028, 0.36, 2.57, 0.028, GOLD_DARK, 0);

  // Golden spearhead finial guard & collar (y = 2.64 .. 3.22)
  addCylinder(0, 0, 2.64, 2.74, 0.095, 0.072, 6, GOLD_DARK, 0, true, true);
  addCylinder(0, 0, 2.74, 2.80, 0.125, 0.055, 4, GOLD, 0, true, false);

  // Faceted diamond spearhead blade (base y=2.78, shoulders y=2.93, tip y=3.22)
  const tipY = 3.22;
  const shY = 2.93;
  const baseY = 2.78;
  const w = 0.115;
  const d = 0.048;

  // Lower pyramid faces
  pushTri(-w, shY, 0, 0, baseY, 0, 0, shY, d, GOLD[0], GOLD[1], GOLD[2], 0);
  pushTri(0, baseY, 0, w, shY, 0, 0, shY, d, GOLD_DARK[0], GOLD_DARK[1], GOLD_DARK[2], 0);
  pushTri(w, shY, 0, 0, baseY, 0, 0, shY, -d, GOLD[0], GOLD[1], GOLD[2], 0);
  pushTri(0, baseY, 0, -w, shY, 0, 0, shY, -d, GOLD_DARK[0], GOLD_DARK[1], GOLD_DARK[2], 0);

  // Upper blade faces
  pushTri(0, tipY, 0, -w, shY, 0, 0, shY, d, GOLD_BRIGHT[0], GOLD_BRIGHT[1], GOLD_BRIGHT[2], 0);
  pushTri(0, tipY, 0, 0, shY, d, w, shY, 0, GOLD[0], GOLD[1], GOLD[2], 0);
  pushTri(0, tipY, 0, w, shY, 0, 0, shY, -d, GOLD_BRIGHT[0], GOLD_BRIGHT[1], GOLD_BRIGHT[2], 0);
  pushTri(0, tipY, 0, 0, shY, -d, -w, shY, 0, GOLD[0], GOLD[1], GOLD[2], 0);

  // Small dark wood ferrule rivets below banner
  addBox(-0.072, 2.04, -0.025, 0.072, 2.09, 0.025, WOOD_DARK, 0);

  // Multi-segment fluttering swallowtail cloth banner (partId = 6 kingdom-colored & wind-waving)
  const cols = 10;
  const rows = 4;
  const xStart = 0.045;
  const bannerLen = 1.56;
  const yBotBase = 1.56;
  const yTopBase = 2.54;

  function clothVertex(u, v) {
    // Taper height slightly toward the trailing edge for a heroic pennant feel
    const yBot = yBotBase + 0.06 * u;
    const yTop = yTopBase - 0.08 * u;
    let x = xStart + u * bannerLen;
    const y = yBot + v * (yTop - yBot);

    // Swallowtail V-notch cut inward on the trailing edge
    const notch = Math.max(0, 1.0 - Math.abs(v - 0.5) * 2.15);
    if (u > 0.72) {
      const tNotch = (u - 0.72) / 0.28;
      x -= notch * 0.42 * tNotch;
    }

    // Gentle baked wave so it looks alive even in a static preview
    const wave = Math.sin(u * Math.PI * 2.2) * (0.04 + 0.12 * u) + Math.cos(v * Math.PI) * 0.025 * u;
    const droop = -0.08 * u * u;
    return [x, y + droop, wave];
  }

  for (let i = 0; i < cols; i++) {
    const u0 = i / cols;
    const u1 = (i + 1) / cols;
    const uMid = 0.5 * (u0 + u1);

    for (let j = 0; j < rows; j++) {
      const v0 = j / rows;
      const v1 = (j + 1) / rows;
      const vMid = 0.5 * (v0 + v1);

      const p00 = clothVertex(u0, v0);
      const p10 = clothVertex(u1, v0);
      const p11 = clothVertex(u1, v1);
      const p01 = clothVertex(u0, v1);

      // Subtle shading gradient across the cloth (neutral white-ish so shader tints cleanly)
      const isBorder = j === 0 || j === rows - 1 || i === cols - 1;
      const shade = 0.88 + 0.12 * vMid - 0.06 * uMid + (isBorder ? 0.05 : 0.0);
      const cr = Math.min(1, shade);
      const cg = Math.min(1, shade * (isBorder ? 0.96 : 1.0));
      const cb = Math.min(1, shade * (isBorder ? 0.90 : 1.0));

      // Front face (+Z)
      pushQuad(
        p00[0], p00[1], p00[2],
        p10[0], p10[1], p10[2],
        p11[0], p11[1], p11[2],
        p01[0], p01[1], p01[2],
        cr, cg, cb, 6
      );

      // Back face (-Z) so double-sided cloth renders cleanly with backface culling
      pushQuad(
        p10[0], p10[1], p10[2],
        p00[0], p00[1], p00[2],
        p01[0], p01[1], p01[2],
        p11[0], p11[1], p11[2],
        cr * 0.90, cg * 0.90, cb * 0.90, 6
      );
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    partIds: new Float32Array(partIds),
    vertexCount: positions.length / 3,
  };
}

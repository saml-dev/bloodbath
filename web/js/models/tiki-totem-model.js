/**
 * Procedural 3D Tiki Party Totem & Bonfire model.
 * Origin sits at y = 0 (ground base), total height ~3.0, footprint radius ~1.1, facing +Z.
 * Pure zero-dependency ES module producing flat non-indexed triangles.
 *
 * Part IDs:
 *   0 = static neutral (mossy volcanic cobblestones, carved mahogany tiki column, brow, mouth, ears, firewood)
 *   1 = accent tint (ceremonial tribal forehead band, waist collar, cheek markings)
 *   6 = wind-fluttering cloth/feathers (tropical palm/feather crown plumes)
 *   8 = warm emissive glow (golden-amber tiki eyes, crackling bonfire flame & ember bed, crown embers)
 */

export function buildTikiTotemGeometry() {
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
    if (len < 1e-6) return;
    nx /= len;
    ny /= len;
    nz /= len;

    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    colors.push(r, g, b, r, g, b, r, g, b);
    partIds.push(partId, partId, partId);
  }

  function pushQuad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, r, g, b, partId) {
    pushTri(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, partId);
    pushTri(ax, ay, az, cx, cy, cz, dx, dy, dz, r, g, b, partId);
  }

  function shadeColor(col, factor) {
    return [
      Math.min(1, Math.max(0, col[0] * factor)),
      Math.min(1, Math.max(0, col[1] * factor)),
      Math.min(1, Math.max(0, col[2] * factor)),
    ];
  }

  // Right-handed outward-wound tapered prism/cylinder segment.
  // Angle advances so (a0 -> a1) moves counterclockwise around +Y when viewed from above,
  // giving outward normals for quad (x00, y0, z00) -> (x10, y0, z10) -> (x11, y1, z11) -> (x01, y1, z01)
  // when using x = cx + sin(a)*r, z = cz + cos(a)*r.
  function addPrism(cx, cz, y0, y1, r0, r1, segs, col, partId, opts = {}) {
    const {
      capBottom = false,
      capTop = false,
      angleOffset = 0,
      scaleX = 1,
      scaleZ = 1,
      topCol = null,
      shadeAmp = 0.14,
      twist = 0,
    } = opts;

    const tCol = topCol || shadeColor(col, 1.08);
    const bCol = shadeColor(col, 0.72);

    for (let i = 0; i < segs; i++) {
      const a0 = angleOffset + (i / segs) * Math.PI * 2;
      const a1 = angleOffset + ((i + 1) / segs) * Math.PI * 2;
      const a0t = a0 + twist;
      const a1t = a1 + twist;

      const x00 = cx + Math.sin(a0) * r0 * scaleX;
      const z00 = cz + Math.cos(a0) * r0 * scaleZ;
      const x10 = cx + Math.sin(a1) * r0 * scaleX;
      const z10 = cz + Math.cos(a1) * r0 * scaleZ;
      const x11 = cx + Math.sin(a1t) * r1 * scaleX;
      const z11 = cz + Math.cos(a1t) * r1 * scaleZ;
      const x01 = cx + Math.sin(a0t) * r1 * scaleX;
      const z01 = cz + Math.cos(a0t) * r1 * scaleZ;

      const shade = 0.90 + shadeAmp * (0.5 + 0.5 * Math.cos(a0 - 0.7));
      const [cr, cg, cb] = shadeColor(col, shade);

      pushQuad(x00, y0, z00, x10, y0, z10, x11, y1, z11, x01, y1, z01, cr, cg, cb, partId);

      if (capBottom && r0 > 0) {
        pushTri(cx, y0, cz, x10, y0, z10, x00, y0, z00, bCol[0], bCol[1], bCol[2], partId);
      }
      if (capTop && r1 > 0) {
        pushTri(cx, y1, cz, x01, y1, z01, x11, y1, z11, tCol[0], tCol[1], tCol[2], partId);
      }
    }
  }

  // Oriented rectangular box around center (cx, cy, cz) with half-extents (hx, hy, hz)
  // and Euler rotations rotZ (roll), rotX (pitch), rotY (yaw).
  function addOrientedBox(cx, cy, cz, hx, hy, hz, rotX, rotY, rotZ, col, partId, skipFaces = null) {
    const cxr = Math.cos(rotX), sxr = Math.sin(rotX);
    const cyr = Math.cos(rotY), syr = Math.sin(rotY);
    const czr = Math.cos(rotZ), szr = Math.sin(rotZ);

    function xform(lx, ly, lz) {
      // Roll (Z)
      const x1 = lx * czr - ly * szr;
      const y1 = lx * szr + ly * czr;
      const z1 = lz;
      // Pitch (X)
      const x2 = x1;
      const y2 = y1 * cxr - z1 * sxr;
      const z2 = y1 * sxr + z1 * cxr;
      // Yaw (Y)
      const x3 = x2 * cyr + z2 * syr;
      const y3 = y2;
      const z3 = -x2 * syr + z2 * cyr;
      return [cx + x3, cy + y3, cz + z3];
    }

    const p000 = xform(-hx, -hy, -hz);
    const p100 = xform(hx, -hy, -hz);
    const p110 = xform(hx, hy, -hz);
    const p010 = xform(-hx, hy, -hz);
    const p001 = xform(-hx, -hy, hz);
    const p101 = xform(hx, -hy, hz);
    const p111 = xform(hx, hy, hz);
    const p011 = xform(-hx, hy, hz);

    const [r, g, b] = col;
    const skip = skipFaces || {};

    // Front (+Z)
    if (!skip.front) {
      pushQuad(...p001, ...p101, ...p111, ...p011, r, g, b, partId);
    }
    // Back (-Z)
    if (!skip.back) {
      const [br, bg, bb] = shadeColor(col, 0.80);
      pushQuad(...p100, ...p000, ...p010, ...p110, br, bg, bb, partId);
    }
    // Right (+X)
    if (!skip.right) {
      const [rr, rg, rb] = shadeColor(col, 0.90);
      pushQuad(...p101, ...p100, ...p110, ...p111, rr, rg, rb, partId);
    }
    // Left (-X)
    if (!skip.left) {
      const [lr, lg, lb] = shadeColor(col, 0.86);
      pushQuad(...p000, ...p001, ...p011, ...p010, lr, lg, lb, partId);
    }
    // Top (+Y)
    if (!skip.top) {
      const [tr, tg, tb] = shadeColor(col, 1.12);
      pushQuad(...p011, ...p111, ...p110, ...p010, tr, tg, tb, partId);
    }
    // Bottom (-Y)
    if (!skip.bottom) {
      const [dr, dg, db] = shadeColor(col, 0.70);
      pushQuad(...p000, ...p100, ...p101, ...p001, dr, dg, db, partId);
    }
  }

  // Faceted flame pyramid pointing upward with optional outward lean.
  function addFlameCone(bx, by, bz, tipX, tipY, tipZ, r, segs, baseCol, tipCol, partId) {
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2 + 0.35;
      const a1 = ((i + 1) / segs) * Math.PI * 2 + 0.35;
      const x0 = bx + Math.sin(a0) * r;
      const z0 = bz + Math.cos(a0) * r;
      const x1 = bx + Math.sin(a1) * r;
      const z1 = bz + Math.cos(a1) * r;
      const t = i % 2 === 0 ? 0.62 : 0.32;
      const cr = baseCol[0] + (tipCol[0] - baseCol[0]) * t;
      const cg = baseCol[1] + (tipCol[1] - baseCol[1]) * t;
      const cb = baseCol[2] + (tipCol[2] - baseCol[2]) * t;
      pushTri(x0, by, z0, x1, by, z1, tipX, tipY, tipZ, cr, cg, cb, partId);
    }
  }

  // Curved double-sided tropical feather plume (partId = 6).
  function addFeatherPlume(baseX, baseY, baseZ, yaw, tiltBack, tiltSide, length, width, colBase, colTip) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const thickness = 0.016;

    function localPt(lx, ly, lz) {
      // Curve slightly outward/backward along height
      const frac = ly / length;
      const arch = frac * frac * (tiltBack * length);
      const sway = frac * (tiltSide * length);
      const px = lx + sway;
      const pz = lz - arch;
      // Rotate around Y
      const rx = px * cy + pz * sy;
      const rz = -px * sy + pz * cy;
      return [baseX + rx, baseY + ly, baseZ + rz];
    }

    const bL = localPt(-width * 0.28, 0.0, thickness * 0.5);
    const bR = localPt(width * 0.28, 0.0, thickness * 0.5);
    const mL = localPt(-width * 0.56, length * 0.52, thickness * 0.5);
    const mR = localPt(width * 0.56, length * 0.52, thickness * 0.5);
    const fTip = localPt(0.0, length, thickness * 0.2);

    const bbL = localPt(-width * 0.28, 0.0, -thickness * 0.5);
    const bbR = localPt(width * 0.28, 0.0, -thickness * 0.5);
    const bmL = localPt(-width * 0.56, length * 0.52, -thickness * 0.5);
    const bmR = localPt(width * 0.56, length * 0.52, -thickness * 0.5);
    const bTip = localPt(0.0, length, -thickness * 0.2);

    const bkCol = shadeColor(colTip, 0.88);
    const bkBase = shadeColor(colBase, 0.88);

    // Front faces (+Z in local plume frame): 3 tris per blade
    pushTri(...bL, ...bR, ...mR, colBase[0], colBase[1], colBase[2], 6);
    pushTri(...bL, ...mR, ...mL, colBase[0], colBase[1], colBase[2], 6);
    pushTri(...mL, ...mR, ...fTip, colTip[0], colTip[1], colTip[2], 6);

    // Back faces (-Z in local plume frame): 3 tris per blade
    pushTri(...bbR, ...bbL, ...bmL, bkBase[0], bkBase[1], bkBase[2], 6);
    pushTri(...bbR, ...bmL, ...bmR, bkBase[0], bkBase[1], bkBase[2], 6);
    pushTri(...bmR, ...bmL, ...bTip, bkCol[0], bkCol[1], bkCol[2], 6);
  }

  // Palette
  const VOLCANIC_DARK = [0.24, 0.23, 0.25];
  const VOLCANIC_MID = [0.33, 0.31, 0.32];
  const MOSS_GREEN = [0.31, 0.46, 0.24];
  const MAHOGANY = [0.43, 0.22, 0.12];
  const MAHOGANY_DARK = [0.28, 0.14, 0.08];
  const MAHOGANY_RICH = [0.51, 0.27, 0.14];
  const MOUTH_SHADOW = [0.14, 0.07, 0.04];
  const IVORY_TEETH = [0.95, 0.90, 0.78];
  const CHARRED_LOG = [0.22, 0.13, 0.09];

  // Accent palette (partId = 1)
  const TRIBAL_BAND = [0.88, 0.32, 0.22];
  const TRIBAL_TRIM = [0.96, 0.78, 0.24];

  // Emissive palette (partId = 8)
  const EYE_AMBER = [1.0, 0.72, 0.16];
  const EYE_HOT = [1.0, 0.94, 0.56];
  const EMBER_RED = [0.92, 0.24, 0.08];
  const FLAME_ORANGE = [1.0, 0.48, 0.10];
  const FLAME_GOLD = [1.0, 0.86, 0.26];

  // Feather palette (partId = 6)
  const FEATHERS = [
    { yaw: 0.0, tiltBack: 0.16, tiltSide: 0.0, len: 0.92, w: 0.26, c0: [0.12, 0.68, 0.64], c1: [0.98, 0.84, 0.26] },
    { yaw: -0.26, tiltBack: 0.24, tiltSide: -0.26, len: 0.82, w: 0.23, c0: [0.88, 0.26, 0.22], c1: [1.0, 0.62, 0.20] },
    { yaw: 0.26, tiltBack: 0.24, tiltSide: 0.26, len: 0.82, w: 0.23, c0: [0.88, 0.26, 0.22], c1: [1.0, 0.62, 0.20] },
    { yaw: -0.52, tiltBack: 0.30, tiltSide: -0.46, len: 0.70, w: 0.21, c0: [0.95, 0.72, 0.18], c1: [0.98, 0.90, 0.42] },
    { yaw: 0.52, tiltBack: 0.30, tiltSide: 0.46, len: 0.70, w: 0.21, c0: [0.95, 0.72, 0.18], c1: [0.98, 0.90, 0.42] },
    { yaw: -0.82, tiltBack: 0.36, tiltSide: -0.60, len: 0.58, w: 0.19, c0: [0.22, 0.58, 0.34], c1: [0.56, 0.86, 0.34] },
    { yaw: 0.82, tiltBack: 0.36, tiltSide: 0.60, len: 0.58, w: 0.19, c0: [0.22, 0.58, 0.34], c1: [0.56, 0.86, 0.34] },
  ];

  // ---------------------------------------------------------------------------
  // 1. Ring of mossy volcanic cobblestones at y = 0.0 (footprint radius ~1.05)
  // ---------------------------------------------------------------------------
  const stoneCount = 6;
  for (let i = 0; i < stoneCount; i++) {
    const a = (i / stoneCount) * Math.PI * 2 + 0.52;
    const isFront = Math.cos(a) > 0.55;
    const dist = isFront ? 0.84 : 0.76 + (i % 2) * 0.06;
    const sx = Math.sin(a) * dist;
    const sz = Math.cos(a) * dist;
    const h = 0.16 + (i % 3) * 0.045;
    const r0 = 0.24 + (i % 2) * 0.03;
    const r1 = r0 * 0.76;
    const hasMoss = i % 2 === 1;
    const baseCol = i % 2 === 0 ? VOLCANIC_DARK : VOLCANIC_MID;
    addPrism(sx, sz, 0.0, h, r0, r1, 4, baseCol, 0, {
      capBottom: false,
      capTop: true,
      angleOffset: a + 0.4,
      topCol: hasMoss ? MOSS_GREEN : shadeColor(baseCol, 1.16),
      scaleX: 1.06,
      scaleZ: 0.92,
    });
  }

  // Central mossy volcanic plinth sitting flush at y = 0.0
  addPrism(0, -0.04, 0.0, 0.22, 0.60, 0.52, 6, VOLCANIC_DARK, 0, {
    capBottom: false,
    capTop: true,
    angleOffset: Math.PI / 6,
    topCol: MOSS_GREEN,
  });

  // ---------------------------------------------------------------------------
  // 2. Carved warm-mahogany tiki totem column (slightly behind center so bonfire sits in front)
  // ---------------------------------------------------------------------------
  const tz = -0.08;

  // Lower carved base trunk (y = 0.20 .. 0.74)
  addPrism(0, tz, 0.20, 0.74, 0.44, 0.47, 6, MAHOGANY_DARK, 0, {
    capBottom: false,
    capTop: false,
    angleOffset: Math.PI / 6,
  });

  // Mid expressive face block (y = 0.74 .. 1.62)
  addPrism(0, tz, 0.74, 1.62, 0.47, 0.48, 6, MAHOGANY, 0, {
    capBottom: false,
    capTop: false,
    angleOffset: Math.PI / 6,
  });

  // Upper forehead & crown drum (y = 1.62 .. 2.16)
  addPrism(0, tz, 1.62, 2.16, 0.48, 0.43, 6, MAHOGANY_RICH, 0, {
    capBottom: false,
    capTop: true,
    angleOffset: Math.PI / 6,
    topCol: MAHOGANY_DARK,
  });

  // Sculpted overhanging brow ridge (bold V-shaped tiki frown/grin balance)
  addOrientedBox(-0.19, 1.56, tz + 0.45, 0.23, 0.068, 0.11, 0.12, 0.18, -0.18, MAHOGANY_DARK, 0, { back: true });
  addOrientedBox(0.19, 1.56, tz + 0.45, 0.23, 0.068, 0.11, 0.12, -0.18, 0.18, MAHOGANY_DARK, 0, { back: true });

  // Sculpted trapezoidal nose bridge facing +Z
  addOrientedBox(0.0, 1.28, tz + 0.47, 0.075, 0.21, 0.095, -0.14, 0.0, 0.0, MAHOGANY_RICH, 0, { back: true });

  // Bold grinning tiki mouth (recessed dark slab, chunky lips, 5 ivory carved teeth)
  const mouthY = 0.86;
  const mouthZ = tz + 0.45;
  addOrientedBox(0.0, mouthY, mouthZ - 0.02, 0.27, 0.13, 0.055, 0, 0, 0, MOUTH_SHADOW, 0, { back: true });
  // Upper & lower chunky lip frames
  addOrientedBox(0.0, mouthY + 0.145, mouthZ + 0.02, 0.30, 0.038, 0.075, 0, 0, 0, MAHOGANY_DARK, 0, { back: true });
  addOrientedBox(0.0, mouthY - 0.145, mouthZ + 0.02, 0.28, 0.038, 0.075, 0, 0, 0, MAHOGANY_DARK, 0, { back: true });

  // 5 chunky grinning teeth inside the mouth opening
  for (let t = -2; t <= 2; t++) {
    const tx = t * 0.10;
    const th = t === 0 ? 0.078 : 0.064;
    const curveZ = -Math.abs(t) * 0.012;
    addOrientedBox(tx, mouthY, mouthZ + 0.032 + curveZ, 0.036, th, 0.032, 0, 0, 0, IVORY_TEETH, 0, {
      back: true,
      top: true,
      bottom: true,
    });
  }

  // Carved side ears / totemic wings (wide joyful silhouette)
  for (const side of [-1, 1]) {
    const skipInner = side < 0 ? { right: true } : { left: true };
    // Upper ear fin
    addOrientedBox(side * 0.56, 1.44, tz + 0.02, 0.14, 0.24, 0.065, 0, side * -0.18, side * -0.16, MAHOGANY_RICH, 0, skipInner);
    // Lower flared wing lobe
    addOrientedBox(side * 0.53, 0.96, tz + 0.02, 0.11, 0.19, 0.06, 0, side * -0.14, side * 0.20, MAHOGANY_DARK, 0, skipInner);
  }

  // ---------------------------------------------------------------------------
  // 3. Part 1: Painted ceremonial tribal forehead band & carved decorative trim
  // ---------------------------------------------------------------------------
  // Forehead band
  addPrism(0, tz, 1.84, 2.02, 0.485, 0.472, 6, TRIBAL_BAND, 1, {
    capBottom: false,
    capTop: true,
    angleOffset: Math.PI / 6,
    topCol: TRIBAL_TRIM,
  });

  // Lower carved waist collar trim
  addPrism(0, tz, 0.40, 0.51, 0.468, 0.476, 6, TRIBAL_TRIM, 1, {
    capBottom: false,
    capTop: false,
    angleOffset: Math.PI / 6,
  });

  // Cheek war-paint bars flanking the mouth
  for (const side of [-1, 1]) {
    addOrientedBox(side * 0.30, 1.14, tz + 0.37, 0.095, 0.032, 0.04, 0, side * -0.62, side * 0.24, TRIBAL_TRIM, 1, { back: true });
  }

  // ---------------------------------------------------------------------------
  // 4. Part 6: Wind-fluttering tropical palm / feather plumes fanning from crown
  // ---------------------------------------------------------------------------
  for (let i = 0; i < FEATHERS.length; i++) {
    const f = FEATHERS[i];
    const baseOffsetX = Math.sin(f.yaw) * 0.16;
    const baseOffsetZ = -Math.cos(f.yaw) * 0.10;
    addFeatherPlume(baseOffsetX, 2.10, tz + baseOffsetZ, f.yaw, f.tiltBack, f.tiltSide, f.len, f.w, f.c0, f.c1);
  }

  // ---------------------------------------------------------------------------
  // 5. Part 8: Glowing golden-amber tiki eyes
  // ---------------------------------------------------------------------------
  for (const side of [-1, 1]) {
    const ex = side * 0.19;
    const ey = 1.38;
    const ez = tz + 0.455;
    // Outer golden-amber glowing eye gem
    addOrientedBox(ex, ey, ez, 0.095, 0.072, 0.045, 0.0, side * -0.22, side * -0.14, EYE_AMBER, 8, { back: true });
    // Hot bright center highlight diamond
    pushTri(ex - 0.04, ey, ez + 0.048, ex + 0.04, ey, ez + 0.048, ex, ey + 0.045, ez + 0.048, ...EYE_HOT, 8);
    pushTri(ex + 0.04, ey, ez + 0.048, ex - 0.04, ey, ez + 0.048, ex, ey - 0.045, ez + 0.048, ...EYE_HOT, 8);
  }

  // ---------------------------------------------------------------------------
  // 6. Front bonfire: crossed charred logs + glowing ember bed + faceted flames
  // ---------------------------------------------------------------------------
  const fireZ = 0.66;

  // Crossed charred firewood logs sitting flush on y = 0.0 (partId = 0)
  addOrientedBox(0.0, 0.055, fireZ, 0.30, 0.055, 0.055, 0.0, 0.45, 0.0, CHARRED_LOG, 0, { bottom: true });
  addOrientedBox(0.0, 0.055, fireZ, 0.30, 0.055, 0.055, 0.0, -0.52, 0.0, CHARRED_LOG, 0, { bottom: true });

  // Glowing ember bed mound (partId = 8)
  addPrism(0.0, fireZ, 0.0, 0.14, 0.28, 0.18, 6, EMBER_RED, 8, {
    capBottom: false,
    capTop: true,
    topCol: FLAME_ORANGE,
  });

  // Crackling stylized faceted flames (partId = 8)
  addFlameCone(0.0, 0.12, fireZ, 0.0, 0.80, fireZ + 0.02, 0.16, 4, FLAME_ORANGE, FLAME_GOLD, 8);
  addFlameCone(-0.11, 0.11, fireZ + 0.02, -0.18, 0.58, fireZ + 0.05, 0.11, 4, EMBER_RED, FLAME_ORANGE, 8);
  addFlameCone(0.11, 0.11, fireZ - 0.02, 0.19, 0.54, fireZ + 0.01, 0.11, 4, EMBER_RED, FLAME_ORANGE, 8);
  addFlameCone(0.02, 0.13, fireZ - 0.08, 0.05, 0.62, fireZ - 0.13, 0.10, 4, FLAME_ORANGE, FLAME_GOLD, 8);

  // Small crown fire-ember jewel perched at the center front of the feather band
  addFlameCone(0.0, 2.06, tz + 0.30, 0.0, 2.38, tz + 0.33, 0.10, 4, FLAME_ORANGE, EYE_HOT, 8);

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    partIds: new Float32Array(partIds),
    vertexCount: partIds.length,
  };
}

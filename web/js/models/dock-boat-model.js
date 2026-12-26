/**
 * Stylized low-poly 3D medieval sailboat model for POLIS 3D Studio.
 * Origin sits at the y = 0 waterline, bow pointing toward +Z.
 * Approximate bounds: length ~2.1 (Z), beam ~0.92 (X), height ~2.3 (Y).
 * Zero external dependencies.
 */

const PART_KINGDOM = 1;
const PART_FLAG = 6;
const PART_BOAT = 7;

// Warm sunlit stylized palette (sRGB 0..1)
const COL_KEEL_DARK = [0.27, 0.15, 0.08];
const COL_HULL_DARK = [0.38, 0.22, 0.12];
const COL_HULL_MID = [0.44, 0.26, 0.14];
const COL_GUNWALE = [0.58, 0.37, 0.20];
const COL_DECK_A = [0.65, 0.45, 0.25];
const COL_DECK_B = [0.59, 0.40, 0.21];
const COL_THWART = [0.50, 0.32, 0.17];
const COL_MAST = [0.45, 0.28, 0.15];
const COL_SPAR = [0.52, 0.34, 0.18];
const COL_BRASS = [0.86, 0.68, 0.28];
const COL_ROPE = [0.72, 0.60, 0.42];
const COL_IRON = [0.32, 0.34, 0.38];
const COL_SAIL_FRONT = [0.97, 0.95, 0.90];
const COL_SAIL_BACK = [0.90, 0.86, 0.79];
const COL_TINT_WHITE = [0.98, 0.98, 0.98];

function createBuilder() {
  const pos = [];
  const nrm = [];
  const col = [];
  const pid = [];

  function pushVertex(v, n, c, partId) {
    pos.push(v[0], v[1], v[2]);
    nrm.push(n[0], n[1], n[2]);
    col.push(c[0], c[1], c[2]);
    pid.push(partId);
  }

  function faceNormal(a, b, c) {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-8) return [0, 1, 0];
    return [nx / len, ny / len, nz / len];
  }

  function pushTri(a, b, c, color, partId) {
    const n = faceNormal(a, b, c);
    pushVertex(a, n, color, partId);
    pushVertex(b, n, color, partId);
    pushVertex(c, n, color, partId);
  }

  function pushOutwardTri(a, b, c, outward, color, partId) {
    const n = faceNormal(a, b, c);
    const dot = n[0] * outward[0] + n[1] * outward[1] + n[2] * outward[2];
    if (dot < 0) {
      const inv = [-n[0], -n[1], -n[2]];
      pushVertex(a, inv, color, partId);
      pushVertex(c, inv, color, partId);
      pushVertex(b, inv, color, partId);
    } else {
      pushVertex(a, n, color, partId);
      pushVertex(b, n, color, partId);
      pushVertex(c, n, color, partId);
    }
  }

  function pushQuad(a, b, c, d, outward, color, partId) {
    pushOutwardTri(a, b, c, outward, color, partId);
    pushOutwardTri(a, c, d, outward, color, partId);
  }

  function pushBox(cx, cy, cz, sx, sy, sz, color, partId) {
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;
    const p000 = [cx - hx, cy - hy, cz - hz];
    const p100 = [cx + hx, cy - hy, cz - hz];
    const p110 = [cx + hx, cy + hy, cz - hz];
    const p010 = [cx - hx, cy + hy, cz - hz];
    const p001 = [cx - hx, cy - hy, cz + hz];
    const p101 = [cx + hx, cy - hy, cz + hz];
    const p111 = [cx + hx, cy + hy, cz + hz];
    const p011 = [cx - hx, cy + hy, cz + hz];

    pushQuad(p001, p101, p111, p011, [0, 0, 1], color, partId);   // +Z
    pushQuad(p100, p000, p010, p110, [0, 0, -1], color, partId);  // -Z
    pushQuad(p101, p100, p110, p111, [1, 0, 0], color, partId);   // +X
    pushQuad(p000, p001, p011, p010, [-1, 0, 0], color, partId);  // -X
    pushQuad(p011, p111, p110, p010, [0, 1, 0], color, partId);   // +Y
    pushQuad(p000, p100, p101, p001, [0, -1, 0], color, partId);  // -Y
  }

  function pushPrism(a, b, rA, rB, sides, color, partId, capA = true, capB = true) {
    const ax = b[0] - a[0];
    const ay = b[1] - a[1];
    const az = b[2] - a[2];
    const len = Math.hypot(ax, ay, az);
    if (len < 1e-6) return;
    const dir = [ax / len, ay / len, az / len];

    // Orthonormal basis perpendicular to segment axis
    const up = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let ux = up[1] * dir[2] - up[2] * dir[1];
    let uy = up[2] * dir[0] - up[0] * dir[2];
    let uz = up[0] * dir[1] - up[1] * dir[0];
    const uLen = Math.hypot(ux, uy, uz) || 1;
    ux /= uLen; uy /= uLen; uz /= uLen;
    const vx = dir[1] * uz - dir[2] * uy;
    const vy = dir[2] * ux - dir[0] * uz;
    const vz = dir[0] * uy - dir[1] * ux;

    const ringA = [];
    const ringB = [];
    for (let i = 0; i < sides; i++) {
      const ang = (i / sides) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const ox = ux * ca + vx * sa;
      const oy = uy * ca + vy * sa;
      const oz = uz * ca + vz * sa;
      ringA.push([a[0] + ox * rA, a[1] + oy * rA, a[2] + oz * rA]);
      ringB.push([b[0] + ox * rB, b[1] + oy * rB, b[2] + oz * rB]);
    }

    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const midA = ringA[i];
      const midB = ringB[j];
      const mid = [(midA[0] + midB[0]) * 0.5, (midA[1] + midB[1]) * 0.5, (midA[2] + midB[2]) * 0.5];
      const axisMid = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
      const out = [mid[0] - axisMid[0], mid[1] - axisMid[1], mid[2] - axisMid[2]];
      pushQuad(ringA[i], ringA[j], ringB[j], ringB[i], out, color, partId);
    }

    if (capA && rA > 1e-5) {
      const outA = [-dir[0], -dir[1], -dir[2]];
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        pushOutwardTri(a, ringA[j], ringA[i], outA, color, partId);
      }
    }
    if (capB && rB > 1e-5) {
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        pushOutwardTri(b, ringB[i], ringB[j], dir, color, partId);
      }
    }
  }

  function pushOctaFinial(cx, cy, cz, rx, ry, color, partId) {
    const top = [cx, cy + ry, cz];
    const bot = [cx, cy - ry, cz];
    const ring = [
      [cx + rx, cy, cz],
      [cx, cy, cz + rx],
      [cx - rx, cy, cz],
      [cx, cy, cz - rx],
    ];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const mx = (ring[i][0] + ring[j][0]) * 0.5 - cx;
      const mz = (ring[i][2] + ring[j][2]) * 0.5 - cz;
      pushOutwardTri(top, ring[i], ring[j], [mx, ry * 0.6, mz], color, partId);
      pushOutwardTri(bot, ring[j], ring[i], [mx, -ry * 0.6, mz], color, partId);
    }
  }

  function build() {
    const vertexCount = (pos.length / 3) | 0;
    return {
      positions: new Float32Array(pos),
      normals: new Float32Array(nrm),
      colors: new Float32Array(col),
      partIds: new Float32Array(pid),
      vertexCount,
    };
  }

  return { pushTri, pushOutwardTri, pushQuad, pushBox, pushPrism, pushOctaFinial, build };
}

/**
 * Generates a curved, chunky medieval sailboat floating with its base at y = 0.
 * @returns {{ positions: Float32Array, normals: Float32Array, colors: Float32Array, partIds: Float32Array, vertexCount: number }}
 */
export function buildSailboatGeometry() {
  const g = createBuilder();

  // Hull stations from stern (-Z) to bow (+Z).
  // Total hull length: -0.92 to +1.08 (with rudder & stempost ~2.12 units).
  const stations = [
    { z: -0.92, halfW: 0.27, bilgeW: 0.19, chineW: 0.09, gunY: 0.48, midY: 0.27, keelY: 0.08, deckY: 0.36 },
    { z: -0.60, halfW: 0.41, bilgeW: 0.33, chineW: 0.16, gunY: 0.42, midY: 0.20, keelY: 0.00, deckY: 0.32 },
    { z: -0.22, halfW: 0.46, bilgeW: 0.38, chineW: 0.19, gunY: 0.39, midY: 0.18, keelY: 0.00, deckY: 0.30 },
    { z:  0.18, halfW: 0.45, bilgeW: 0.37, chineW: 0.18, gunY: 0.40, midY: 0.19, keelY: 0.00, deckY: 0.30 },
    { z:  0.56, halfW: 0.35, bilgeW: 0.27, chineW: 0.12, gunY: 0.45, midY: 0.24, keelY: 0.02, deckY: 0.34 },
    { z:  0.86, halfW: 0.17, bilgeW: 0.11, chineW: 0.05, gunY: 0.54, midY: 0.33, keelY: 0.12, deckY: 0.43 },
    { z:  1.08, halfW: 0.02, bilgeW: 0.015, chineW: 0.008, gunY: 0.62, midY: 0.43, keelY: 0.24, deckY: 0.52 },
  ];

  // Cross-section ring points (left gunwale outer -> down under keel -> right gunwale outer)
  function outerRing(s) {
    const lip = 0.032;
    return [
      [-s.halfW, s.gunY, s.z],
      [-s.bilgeW, s.midY, s.z],
      [-s.chineW, s.keelY + 0.035, s.z],
      [0, s.keelY, s.z],
      [s.chineW, s.keelY + 0.035, s.z],
      [s.bilgeW, s.midY, s.z],
      [s.halfW, s.gunY, s.z],
      [s.halfW - Math.min(lip, s.halfW * 0.4), s.gunY + 0.018, s.z],
    ];
  }

  function innerTop(s) {
    const wall = Math.min(0.055, s.halfW * 0.5);
    return {
      L: [-s.halfW + wall, s.gunY + 0.015, s.z],
      R: [s.halfW - wall, s.gunY + 0.015, s.z],
      dL: [-s.halfW + wall * 0.85, s.deckY, s.z],
      dR: [s.halfW - wall * 0.85, s.deckY, s.z],
      dC: [0, s.deckY + 0.012, s.z],
    };
  }

  const ringColors = [
    COL_HULL_MID,   // port upper strake
    COL_HULL_DARK,  // port lower strake
    COL_KEEL_DARK,  // port keel garboard
    COL_KEEL_DARK,  // starboard keel garboard
    COL_HULL_DARK,  // starboard lower strake
    COL_HULL_MID,   // starboard upper strake
  ];

  for (let i = 0; i < stations.length - 1; i++) {
    const s0 = stations[i];
    const s1 = stations[i + 1];
    const r0 = outerRing(s0);
    const r1 = outerRing(s1);
    const t0 = innerTop(s0);
    const t1 = innerTop(s1);
    const midZ = (s0.z + s1.z) * 0.5;
    const deckColor = i % 2 === 0 ? COL_DECK_A : COL_DECK_B;

    // Outer hull shell (6 curved strakes)
    for (let k = 0; k < 6; k++) {
      const mx = (r0[k][0] + r0[k + 1][0] + r1[k][0] + r1[k + 1][0]) * 0.25;
      const my = (r0[k][1] + r0[k + 1][1] + r1[k][1] + r1[k + 1][1]) * 0.25;
      const out = [mx, my - 0.34, (midZ > 0.3 ? 0.18 : midZ < -0.5 ? -0.10 : 0.0)];
      g.pushQuad(r0[k], r0[k + 1], r1[k + 1], r1[k], out, ringColors[k], PART_BOAT);
    }

    // Gunwale top rails (port & starboard)
    const portRailOut0 = [-s0.halfW + 0.03, s0.gunY + 0.02, s0.z];
    const portRailOut1 = [-s1.halfW + 0.03, s1.gunY + 0.02, s1.z];
    g.pushQuad(r0[0], r1[0], portRailOut1, portRailOut0, [-0.15, 1, 0], COL_GUNWALE, PART_BOAT);
    g.pushQuad(portRailOut0, portRailOut1, t1.L, t0.L, [0.1, 1, 0], COL_GUNWALE, PART_BOAT);
    g.pushQuad(r0[6], t0.R, t1.R, r1[6], [0.15, 1, 0], COL_GUNWALE, PART_BOAT);

    // Inner bulwark walls (from gunwale rail down to deck)
    g.pushQuad(t0.L, t1.L, t1.dL, t0.dL, [1, 0.2, 0], COL_HULL_MID, PART_BOAT);
    g.pushQuad(t0.R, t0.dR, t1.dR, t1.R, [-1, 0.2, 0], COL_HULL_MID, PART_BOAT);

    // Deck planks (subtle camber at centerline)
    g.pushQuad(t0.dL, t1.dL, t1.dC, t0.dC, [0, 1, 0], deckColor, PART_BOAT);
    g.pushQuad(t0.dC, t1.dC, t1.dR, t0.dR, [0, 1, 0], deckColor, PART_BOAT);
  }

  // Stern transom (closed rounded back face + inner transom bulwark)
  {
    const s = stations[0];
    const r = outerRing(s);
    const t = innerTop(s);
    const center = [0, 0.27, s.z];
    for (let k = 0; k < 6; k++) {
      g.pushOutwardTri(center, r[k + 1], r[k], [0, 0, -1], COL_HULL_DARK, PART_BOAT);
    }
    // Transom cap & inner face
    g.pushBox(0, s.gunY + 0.012, s.z + 0.025, s.halfW * 1.96, 0.045, 0.065, COL_GUNWALE, PART_BOAT);
    g.pushQuad(t.dL, t.dR, t.R, t.L, [0, 0, 1], COL_HULL_MID, PART_BOAT);
  }

  // Cute upturned bow stempost / figurehead beak
  g.pushBox(0, 0.50, 1.07, 0.065, 0.34, 0.11, COL_GUNWALE, PART_BOAT);
  g.pushPrism([0, 0.62, 1.05], [0, 0.72, 1.13], 0.042, 0.022, 5, COL_BRASS, PART_BOAT);

  // Small stern rudder & tiller
  g.pushBox(0, 0.24, -0.99, 0.045, 0.34, 0.16, COL_KEEL_DARK, PART_BOAT);
  g.pushPrism([0, 0.43, -0.94], [0, 0.46, -0.70], 0.024, 0.018, 5, COL_SPAR, PART_BOAT);

  // Wooden deck benches (thwarts)
  g.pushBox(0, 0.36, -0.34, 0.74, 0.045, 0.14, COL_THWART, PART_BOAT);
  g.pushBox(0, 0.37, 0.42, 0.64, 0.045, 0.14, COL_THWART, PART_BOAT);

  // Tiny low-poly oak barrel tucked on aft-starboard deck for storybook charm
  g.pushPrism([0.19, 0.31, -0.58], [0.19, 0.50, -0.58], 0.085, 0.085, 6, COL_GUNWALE, PART_BOAT);
  g.pushPrism([0.19, 0.345, -0.58], [0.19, 0.365, -0.58], 0.090, 0.090, 6, COL_IRON, PART_BOAT, false, false);
  g.pushPrism([0.19, 0.445, -0.58], [0.19, 0.465, -0.58], 0.090, 0.090, 6, COL_IRON, PART_BOAT, false, false);

  // Mast (tapered 6-sided timber rising to ~2.20, brass finial to ~2.29)
  const mastZ = 0.05;
  g.pushPrism([0, 0.28, mastZ], [0, 2.20, mastZ], 0.056, 0.036, 6, COL_MAST, PART_BOAT);
  // Decorative brass collar rings
  g.pushPrism([0, 1.84, mastZ], [0, 1.91, mastZ], 0.050, 0.050, 6, COL_BRASS, PART_BOAT);
  g.pushPrism([0, 0.75, mastZ], [0, 0.81, mastZ], 0.060, 0.060, 6, COL_BRASS, PART_BOAT);
  // Top brass mast finial
  g.pushOctaFinial(0, 2.23, mastZ, 0.058, 0.072, COL_BRASS, PART_BOAT);

  // Yardarm (top spar) & lower boom
  const sparZ = mastZ + 0.055;
  g.pushPrism([-0.68, 1.87, sparZ], [0.68, 1.87, sparZ], 0.026, 0.026, 6, COL_SPAR, PART_BOAT);
  g.pushPrism([-0.61, 0.79, sparZ], [0.61, 0.79, sparZ], 0.024, 0.024, 6, COL_SPAR, PART_BOAT);

  // Billowing curved white sail with a bold kingdom-colored horizontal stripe (partId = 1)
  const uCols = 6;
  const vRows = [0.0, 0.22, 0.34, 0.66, 0.78, 1.0];
  const sailTopY = 1.86;
  const sailBotY = 0.80;
  const halfThick = 0.016;

  function sailPoint(u, v) {
    // u in [-1, 1], v in [0, 1] (top to bottom)
    const halfSpan = 0.61 - 0.06 * v;
    const x = u * halfSpan;
    const y = sailTopY + (sailBotY - sailTopY) * v;
    // Soft puffy forward curve along +Z
    const vArc = Math.sin(v * Math.PI);
    const uArc = Math.cos(u * Math.PI * 0.48);
    const billow = vArc * (0.26 + 0.14 * uArc) + 0.025 * (1 - u * u);
    const z = sparZ + billow;
    return [x, y, z];
  }

  for (let r = 0; r < vRows.length - 1; r++) {
    const v0 = vRows[r];
    const v1 = vRows[r + 1];
    const isStripe = v0 >= 0.33 && v1 <= 0.67;
    const partId = isStripe ? PART_KINGDOM : PART_BOAT;
    const frontColor = isStripe ? COL_TINT_WHITE : COL_SAIL_FRONT;
    const backColor = isStripe ? COL_TINT_WHITE : COL_SAIL_BACK;

    for (let c = 0; c < uCols; c++) {
      const u0 = -1 + (c / uCols) * 2;
      const u1 = -1 + ((c + 1) / uCols) * 2;

      const p00 = sailPoint(u0, v0);
      const p10 = sailPoint(u1, v0);
      const p11 = sailPoint(u1, v1);
      const p01 = sailPoint(u0, v1);

      // Slight offset gives solid front & back faces without z-fighting
      const f00 = [p00[0], p00[1], p00[2] + halfThick];
      const f10 = [p10[0], p10[1], p10[2] + halfThick];
      const f11 = [p11[0], p11[1], p11[2] + halfThick];
      const f01 = [p01[0], p01[1], p01[2] + halfThick];

      const b00 = [p00[0], p00[1], p00[2] - halfThick];
      const b10 = [p10[0], p10[1], p10[2] - halfThick];
      const b11 = [p11[0], p11[1], p11[2] - halfThick];
      const b01 = [p01[0], p01[1], p01[2] - halfThick];

      g.pushQuad(f00, f01, f11, f10, [0, 0, 1], frontColor, partId);
      g.pushQuad(b00, b10, b11, b01, [0, 0, -1], backColor, partId);

      // Cap outer edges for crisp thickness
      if (c === 0) {
        g.pushQuad(b00, f00, f01, b01, [-1, 0, 0], frontColor, partId);
      }
      if (c === uCols - 1) {
        g.pushQuad(f10, b10, b11, f11, [1, 0, 0], frontColor, partId);
      }
    }
  }

  // Simple stylized forestay & backstay ropes
  g.pushPrism([0, 2.08, mastZ], [0, 0.60, 1.04], 0.011, 0.011, 4, COL_ROPE, PART_BOAT, false, false);
  g.pushPrism([0, 2.08, mastZ], [0, 0.49, -0.88], 0.011, 0.011, 4, COL_ROPE, PART_BOAT, false, false);

  // Little waving top pennant (partId = 6) fluttering aft (-Z) with subtle S-wave
  const pSegs = 4;
  const pLen = 0.56;
  const pThick = 0.010;
  for (let i = 0; i < pSegs; i++) {
    const t0 = i / pSegs;
    const t1 = (i + 1) / pSegs;
    const z0 = mastZ - t0 * pLen;
    const z1 = mastZ - t1 * pLen;
    const x0 = Math.sin(t0 * Math.PI * 1.6) * 0.032 * t0;
    const x1 = Math.sin(t1 * Math.PI * 1.6) * 0.032 * t1;
    const halfH0 = 0.088 * (1 - t0 * 0.72);
    const halfH1 = 0.088 * (1 - t1 * 0.72);
    const midY0 = 2.13 - t0 * 0.025;
    const midY1 = 2.13 - t1 * 0.025;

    const lTop0 = [x0 - pThick, midY0 + halfH0, z0];
    const lBot0 = [x0 - pThick, midY0 - halfH0, z0];
    const lTop1 = [x1 - pThick, midY1 + halfH1, z1];
    const lBot1 = [x1 - pThick, midY1 - halfH1, z1];

    const rTop0 = [x0 + pThick, midY0 + halfH0, z0];
    const rBot0 = [x0 + pThick, midY0 - halfH0, z0];
    const rTop1 = [x1 + pThick, midY1 + halfH1, z1];
    const rBot1 = [x1 + pThick, midY1 - halfH1, z1];

    g.pushQuad(lTop0, lTop1, lBot1, lBot0, [-1, 0, 0], COL_TINT_WHITE, PART_FLAG);
    g.pushQuad(rTop0, rBot0, rBot1, rTop1, [1, 0, 0], COL_TINT_WHITE, PART_FLAG);
  }

  return g.build();
}

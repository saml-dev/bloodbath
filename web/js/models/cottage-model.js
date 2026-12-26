/**
 * Procedural low-poly medieval village cottage geometry builder.
 * Pure browser ES module, zero external dependencies.
 *
 * Coordinate convention:
 *   - Base sits at y = 0
 *   - Footprint ~1.1 x 1.1 (x: [-0.55, 0.55], z: [-0.52, 0.55])
 *   - Height ~1.25 (chimney crown at y = 1.25, roof ridge at y = 1.18)
 *   - Front door faces +Z
 *
 * partIds:
 *   0 = static neutral (plaster, stone, timber, door, chimney, framing, barrel)
 *   1 = kingdom primary tint (pitched gabled roof shingles, ridge cap, porch awning)
 *   8 = emissive glow (warm amber windows)
 */

const PART_STATIC = 0;
const PART_KINGDOM = 1;
const PART_EMISSIVE = 8;

/**
 * Create a lightweight non-indexed flat-shaded triangle mesh accumulator.
 */
function createMeshBuilder() {
  const positions = [];
  const normals = [];
  const colors = [];
  const partIds = [];

  function pushVertex(vx, vy, vz, nx, ny, nz, r, g, b, partId) {
    positions.push(vx, vy, vz);
    normals.push(nx, ny, nz);
    colors.push(r, g, b);
    partIds.push(partId);
  }

  function tri(a, b, c, color, partId) {
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const acx = c[0] - a[0];
    const acy = c[1] - a[1];
    const acz = c[2] - a[2];

    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-8) return;
    nx /= len;
    ny /= len;
    nz /= len;

    const r = color[0];
    const g = color[1];
    const bl = color[2];

    pushVertex(a[0], a[1], a[2], nx, ny, nz, r, g, bl, partId);
    pushVertex(b[0], b[1], b[2], nx, ny, nz, r, g, bl, partId);
    pushVertex(c[0], c[1], c[2], nx, ny, nz, r, g, bl, partId);
  }

  function quad(a, b, c, d, color, partId) {
    tri(a, b, c, color, partId);
    tri(a, c, d, color, partId);
  }

  /**
   * Axis-aligned box with optional bottom/top scale taper around center.
   */
  function box(cx, y0, cz, wx, hy, dz, color, partId = PART_STATIC, options = null) {
    const hx0 = wx * 0.5 * (options?.bottomScaleX ?? 1);
    const hz0 = dz * 0.5 * (options?.bottomScaleZ ?? 1);
    const hx1 = wx * 0.5 * (options?.topScaleX ?? 1);
    const hz1 = dz * 0.5 * (options?.topScaleZ ?? 1);
    const y1 = y0 + hy;

    const p000 = [cx - hx0, y0, cz - hz0];
    const p100 = [cx + hx0, y0, cz - hz0];
    const p101 = [cx + hx0, y0, cz + hz0];
    const p001 = [cx - hx0, y0, cz + hz0];

    const p010 = [cx - hx1, y1, cz - hz1];
    const p110 = [cx + hx1, y1, cz - hz1];
    const p111 = [cx + hx1, y1, cz + hz1];
    const p011 = [cx - hx1, y1, cz + hz1];

    // +Z front, -Z back, +X right, -X left, +Y top, -Y bottom
    quad(p001, p101, p111, p011, color, partId);
    quad(p100, p000, p010, p110, color, partId);
    quad(p101, p100, p110, p111, color, partId);
    quad(p000, p001, p011, p010, color, partId);
    quad(p011, p111, p110, p010, color, partId);
    if (!options?.skipBottom) {
      quad(p000, p100, p101, p001, color, partId);
    }
  }

  /**
   * Closed 6-sided prism spanning X from x0 to x1 with an arbitrary 4-point
   * YZ cross-section (ordered counter-clockwise when looking from +X).
   */
  function prismX(x0, x1, yzQuad, color, partId = PART_STATIC) {
    const a0 = [x0, yzQuad[0][0], yzQuad[0][1]];
    const b0 = [x0, yzQuad[1][0], yzQuad[1][1]];
    const c0 = [x0, yzQuad[2][0], yzQuad[2][1]];
    const d0 = [x0, yzQuad[3][0], yzQuad[3][1]];

    const a1 = [x1, yzQuad[0][0], yzQuad[0][1]];
    const b1 = [x1, yzQuad[1][0], yzQuad[1][1]];
    const c1 = [x1, yzQuad[2][0], yzQuad[2][1]];
    const d1 = [x1, yzQuad[3][0], yzQuad[3][1]];

    // Ends (+X and -X)
    quad(a1, b1, c1, d1, color, partId);
    quad(d0, c0, b0, a0, color, partId);

    // 4 side faces (outward normals for CCW yzQuad viewed from +X)
    quad(a0, b0, b1, a1, color, partId);
    quad(b0, c0, c1, b1, color, partId);
    quad(c0, d0, d1, c1, color, partId);
    quad(d0, a0, a1, d1, color, partId);
  }

  /**
   * Closed beam between two 3D points with a square cross-section.
   */
  function beam(p0, p1, thickness, color, partId = PART_STATIC) {
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return;

    const fx = dx / len;
    const fy = dy / len;
    const fz = dz / len;

    // Choose a reference up vector not collinear with the beam direction
    const refX = Math.abs(fy) > 0.9 ? 1 : 0;
    const refY = Math.abs(fy) > 0.9 ? 0 : 1;
    const refZ = 0;

    let ux = fy * refZ - fz * refY;
    let uy = fz * refX - fx * refZ;
    let uz = fx * refY - fy * refX;
    const uLen = Math.hypot(ux, uy, uz);
    if (uLen < 1e-6) return;
    ux /= uLen;
    uy /= uLen;
    uz /= uLen;

    const vx = fy * uz - fz * uy;
    const vy = fz * ux - fx * uz;
    const vz = fx * uy - fy * ux;

    const h = thickness * 0.5;
    const offs = [
      [-ux - vx, -uy - vy, -uz - vz],
      [ux - vx, uy - vy, uz - vz],
      [ux + vx, uy + vy, uz + vz],
      [-ux + vx, -uy + vy, -uz + vz],
    ];

    const ring0 = offs.map((o) => [p0[0] + o[0] * h, p0[1] + o[1] * h, p0[2] + o[2] * h]);
    const ring1 = offs.map((o) => [p1[0] + o[0] * h, p1[1] + o[1] * h, p1[2] + o[2] * h]);

    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4;
      quad(ring0[i], ring0[next], ring1[next], ring1[i], color, partId);
    }
    quad(ring0[3], ring0[2], ring0[1], ring0[0], color, partId);
    quad(ring1[0], ring1[1], ring1[2], ring1[3], color, partId);
  }

  /**
   * Upright low-poly cylinder / barrel centered at (cx, y0, cz).
   */
  function cylinder(cx, y0, cz, rBottom, rTop, height, segments, color, partId = PART_STATIC) {
    const y1 = y0 + height;
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);

      const b0 = [cx + c0 * rBottom, y0, cz + s0 * rBottom];
      const b1 = [cx + c1 * rBottom, y0, cz + s1 * rBottom];
      const t1 = [cx + c1 * rTop, y1, cz + s1 * rTop];
      const t0 = [cx + c0 * rTop, y1, cz + s0 * rTop];

      quad(b0, t0, t1, b1, color, partId);
      tri([cx, y1, cz], t1, t0, color, partId);
    }
  }

  function build() {
    return {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      colors: new Float32Array(colors),
      partIds: new Float32Array(partIds),
      vertexCount: partIds.length,
    };
  }

  return { tri, quad, box, prismX, beam, cylinder, build };
}

/**
 * Helper to add a framed glowing medieval window facing +Z, -Z, +X, or -X.
 */
function addWindow(mesh, cx, cy, cz, w, h, facing, palette) {
  const frameDepth = 0.045;
  const frameThick = 0.028;
  const sillProj = 0.055;
  const sillHeight = 0.028;

  if (facing === '+Z' || facing === '-Z') {
    const dir = facing === '+Z' ? 1 : -1;
    const zFace = cz + dir * 0.012;
    const zGlow = cz + dir * 0.022;
    const zBar = cz + dir * 0.032;

    // Warm glowing glass pane (partId = 8)
    mesh.box(cx, cy - h * 0.5, zGlow, w, h, 0.02, palette.windowGlow, PART_EMISSIVE);

    // Outer timber frame
    mesh.box(cx - w * 0.5 - frameThick * 0.5, cy - h * 0.5, zFace, frameThick, h, frameDepth, palette.timberDark, PART_STATIC);
    mesh.box(cx + w * 0.5 + frameThick * 0.5, cy - h * 0.5, zFace, frameThick, h, frameDepth, palette.timberDark, PART_STATIC);
    mesh.box(cx, cy + h * 0.5, zFace, w + frameThick * 2.2, frameThick, frameDepth, palette.timberDark, PART_STATIC);

    // Cross mullions
    mesh.box(cx, cy - h * 0.5, zBar, 0.018, h, 0.018, palette.timber, PART_STATIC);
    mesh.box(cx, cy - 0.008, zBar, w, 0.018, 0.018, palette.timber, PART_STATIC);

    // Projecting stone sill
    mesh.box(cx, cy - h * 0.5 - sillHeight, cz + dir * sillProj * 0.45, w + frameThick * 2.8, sillHeight, sillProj, palette.stoneLight, PART_STATIC);
  } else {
    const dir = facing === '+X' ? 1 : -1;
    const xFace = cx + dir * 0.012;
    const xGlow = cx + dir * 0.022;
    const xBar = cx + dir * 0.032;

    // Warm glowing glass pane (partId = 8)
    mesh.box(xGlow, cy - h * 0.5, cz, 0.02, h, w, palette.windowGlow, PART_EMISSIVE);

    // Outer timber frame
    mesh.box(xFace, cy - h * 0.5, cz - w * 0.5 - frameThick * 0.5, frameDepth, h, frameThick, palette.timberDark, PART_STATIC);
    mesh.box(xFace, cy - h * 0.5, cz + w * 0.5 + frameThick * 0.5, frameDepth, h, frameThick, palette.timberDark, PART_STATIC);
    mesh.box(xFace, cy + h * 0.5, cz, frameDepth, frameThick, w + frameThick * 2.2, palette.timberDark, PART_STATIC);

    // Cross mullions
    mesh.box(xBar, cy - h * 0.5, cz, 0.018, h, 0.018, palette.timber, PART_STATIC);
    mesh.box(xBar, cy - 0.008, cz, 0.018, 0.018, w, palette.timber, PART_STATIC);

    // Projecting stone sill
    mesh.box(cx + dir * sillProj * 0.45, cy - h * 0.5 - sillHeight, cz, sillProj, sillHeight, w + frameThick * 2.8, palette.stoneLight, PART_STATIC);
  }
}

/**
 * Build a cozy medieval village cottage geometry object.
 *
 * @returns {{
 *   positions: Float32Array,
 *   normals: Float32Array,
 *   colors: Float32Array,
 *   partIds: Float32Array,
 *   vertexCount: number,
 * }}
 */
export function buildCottageGeometry() {
  const mesh = createMeshBuilder();

  const palette = {
    plaster: [0.95, 0.90, 0.80],
    plasterGable: [0.92, 0.86, 0.75],
    stone: [0.56, 0.55, 0.53],
    stoneDark: [0.44, 0.43, 0.42],
    stoneLight: [0.68, 0.66, 0.63],
    soot: [0.16, 0.15, 0.16],
    timber: [0.40, 0.26, 0.16],
    timberDark: [0.29, 0.19, 0.11],
    doorPlankA: [0.46, 0.29, 0.17],
    doorPlankB: [0.39, 0.24, 0.14],
    iron: [0.24, 0.25, 0.27],
    brass: [0.92, 0.74, 0.28],
    barrelWood: [0.50, 0.33, 0.20],
    // Near-white neutral bases so kingdom shader tinting renders vibrant roofs
    roofBase: [0.80, 0.78, 0.76],
    roofShingles: [
      [0.84, 0.82, 0.80],
      [0.91, 0.89, 0.86],
      [0.96, 0.94, 0.91],
      [1.00, 0.98, 0.95],
    ],
    roofRidge: [0.98, 0.96, 0.92],
    windowGlow: [1.00, 0.76, 0.28],
  };

  // --- 1. Stone foundation plinth & front doorstep (partId = 0) ---
  mesh.box(0, 0.0, 0, 0.88, 0.14, 0.80, palette.stone, PART_STATIC, {
    bottomScaleX: 1.04,
    bottomScaleZ: 1.04,
    skipBottom: true,
  });

  // Subtle corner foundation stones for chunkier silhouette
  const cornerOffsets = [
    [-0.43, -0.39],
    [0.43, -0.39],
    [-0.43, 0.39],
    [0.43, 0.39],
  ];
  for (const [cx, cz] of cornerOffsets) {
    mesh.box(cx, 0.0, cz, 0.12, 0.15, 0.12, palette.stoneLight, PART_STATIC, { skipBottom: true });
  }

  // Front doorstep leading to the timber door
  const doorX = -0.11;
  mesh.box(doorX, 0.0, 0.455, 0.34, 0.075, 0.14, palette.stoneLight, PART_STATIC, { skipBottom: true });
  mesh.box(doorX, 0.0, 0.515, 0.38, 0.036, 0.07, palette.stoneDark, PART_STATIC, { skipBottom: true });

  // --- 2. Cream plaster walls & triangular gable ends (partId = 0) ---
  const wallHalfX = 0.40;
  const wallHalfZ = 0.36;
  const wallY0 = 0.14;
  const wallHeight = 0.52;
  const eaveY = wallY0 + wallHeight; // 0.66
  const gablePeakY = 1.09;

  mesh.box(0, wallY0, 0, wallHalfX * 2, wallHeight, wallHalfZ * 2, palette.plaster, PART_STATIC, {
    skipBottom: true,
  });

  // Left (-X) gable triangle
  mesh.tri(
    [-wallHalfX, eaveY, wallHalfZ],
    [-wallHalfX, gablePeakY, 0],
    [-wallHalfX, eaveY, -wallHalfZ],
    palette.plasterGable,
    PART_STATIC
  );
  // Right (+X) gable triangle
  mesh.tri(
    [wallHalfX, eaveY, -wallHalfZ],
    [wallHalfX, gablePeakY, 0],
    [wallHalfX, eaveY, wallHalfZ],
    palette.plasterGable,
    PART_STATIC
  );

  // --- 3. Half-timber corner posts, beams & gable framing (partId = 0) ---
  const postThick = 0.075;
  const postOffX = wallHalfX - 0.01;
  const postOffZ = wallHalfZ - 0.01;

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      mesh.box(sx * postOffX, wallY0 - 0.01, sz * postOffZ, postThick, wallHeight + 0.02, postThick, palette.timberDark, PART_STATIC);
    }
  }

  // Horizontal sill & eave wall-plate beams
  for (const beamY of [wallY0, eaveY - 0.05]) {
    mesh.box(0, beamY, wallHalfZ + 0.008, wallHalfX * 2 + 0.03, 0.05, 0.04, palette.timber, PART_STATIC);
    mesh.box(0, beamY, -wallHalfZ - 0.008, wallHalfX * 2 + 0.03, 0.05, 0.04, palette.timber, PART_STATIC);
    mesh.box(wallHalfX + 0.008, beamY, 0, 0.04, 0.05, wallHalfZ * 2 + 0.03, palette.timber, PART_STATIC);
    mesh.box(-wallHalfX - 0.008, beamY, 0, 0.04, 0.05, wallHalfZ * 2 + 0.03, palette.timber, PART_STATIC);
  }

  // Vertical mid-post between front door and front window
  mesh.box(0.055, wallY0, wallHalfZ + 0.006, 0.042, wallHeight, 0.032, palette.timber, PART_STATIC);
  // Subtle mid-post on back wall
  mesh.box(0.0, wallY0, -wallHalfZ - 0.006, 0.042, wallHeight, 0.032, palette.timber, PART_STATIC);

  // Gable Tudor king-post & diagonal braces on both ends
  for (const sx of [-1, 1]) {
    const gx = sx * (wallHalfX + 0.012);
    mesh.beam([gx, eaveY - 0.01, 0], [gx, gablePeakY - 0.05, 0], 0.042, palette.timberDark, PART_STATIC);
    mesh.beam([gx, eaveY - 0.01, -0.22], [gx, eaveY + 0.16, -0.02], 0.032, palette.timber, PART_STATIC);
    mesh.beam([gx, eaveY - 0.01, 0.22], [gx, eaveY + 0.16, 0.02], 0.032, palette.timber, PART_STATIC);
  }

  // --- 4. Overhanging pitched gabled roof (partId = 1 kingdom-tinted!) ---
  const roofHalfX = 0.53;
  const roofEaveZ = 0.52;
  const roofEaveY = 0.57;
  const roofRidgeY = 1.13;
  const deckThick = 0.055;

  // Solid under-deck slabs so eaves never look hollow from low angles
  mesh.prismX(
    -roofHalfX,
    roofHalfX,
    [
      [roofEaveY, roofEaveZ],
      [roofRidgeY, 0.0],
      [roofRidgeY + deckThick, 0.0],
      [roofEaveY + deckThick, roofEaveZ],
    ],
    palette.roofBase,
    PART_KINGDOM
  );
  mesh.prismX(
    -roofHalfX,
    roofHalfX,
    [
      [roofRidgeY, 0.0],
      [roofEaveY, -roofEaveZ],
      [roofEaveY + deckThick, -roofEaveZ],
      [roofRidgeY + deckThick, 0.0],
    ],
    palette.roofBase,
    PART_KINGDOM
  );

  // 4 stepped overlapping shingle courses per slope for chunky storybook depth
  const courseCount = 4;
  for (let i = 0; i < courseCount; i++) {
    const t0 = i / courseCount;
    const t1 = Math.min(1.0, (i + 1.06) / courseCount);

    const z0 = roofEaveZ * (1 - t0);
    const z1 = roofEaveZ * (1 - t1);
    const y0 = roofEaveY + (roofRidgeY - roofEaveY) * t0 + deckThick * 0.72;
    const y1 = roofEaveY + (roofRidgeY - roofEaveY) * t1 + deckThick * 0.72;

    const liftBottom = 0.032 + (courseCount - i) * 0.002;
    const liftTop = 0.018;
    const color = palette.roofShingles[i];
    const xPad = i % 2 === 0 ? 0.012 : 0.0;

    // Front (+Z) shingle course
    mesh.prismX(
      -(roofHalfX + xPad),
      roofHalfX + xPad,
      [
        [y0, z0 + 0.012],
        [y1, z1],
        [y1 + liftTop, z1],
        [y0 + liftBottom, z0 + 0.012],
      ],
      color,
      PART_KINGDOM
    );

    // Back (-Z) shingle course
    mesh.prismX(
      -(roofHalfX + xPad),
      roofHalfX + xPad,
      [
        [y1, -z1],
        [y0, -(z0 + 0.012)],
        [y0 + liftBottom, -(z0 + 0.012)],
        [y1 + liftTop, -z1],
      ],
      color,
      PART_KINGDOM
    );
  }

  // Timber bargeboards along left & right roof gable overhangs (partId = 0)
  for (const sx of [-1, 1]) {
    const bx = sx * (roofHalfX + 0.005);
    mesh.beam([bx, roofEaveY + 0.02, roofEaveZ + 0.01], [bx, roofRidgeY + 0.03, 0.0], 0.042, palette.timberDark, PART_STATIC);
    mesh.beam([bx, roofEaveY + 0.02, -roofEaveZ - 0.01], [bx, roofRidgeY + 0.03, 0.0], 0.042, palette.timberDark, PART_STATIC);
  }

  // Chunky kingdom-tinted roof ridge cap beam (partId = 1)
  mesh.box(0, roofRidgeY + 0.025, 0, roofHalfX * 2 + 0.05, 0.058, 0.085, palette.roofRidge, PART_KINGDOM);

  // --- 5. Timber front door & cute kingdom-tinted porch awning ---
  const doorW = 0.24;
  const doorH = 0.37;
  const doorY0 = wallY0;
  const doorZ = wallHalfZ + 0.012;

  // Vertical door planks
  mesh.box(doorX - 0.08, doorY0, doorZ, 0.08, doorH, 0.028, palette.doorPlankA, PART_STATIC);
  mesh.box(doorX, doorY0, doorZ, 0.08, doorH, 0.028, palette.doorPlankB, PART_STATIC);
  mesh.box(doorX + 0.08, doorY0, doorZ, 0.08, doorH, 0.028, palette.doorPlankA, PART_STATIC);

  // Door frame & lintel
  mesh.box(doorX - doorW * 0.5 - 0.02, doorY0, doorZ + 0.008, 0.04, doorH + 0.02, 0.045, palette.timberDark, PART_STATIC);
  mesh.box(doorX + doorW * 0.5 + 0.02, doorY0, doorZ + 0.008, 0.04, doorH + 0.02, 0.045, palette.timberDark, PART_STATIC);
  mesh.box(doorX, doorY0 + doorH, doorZ + 0.01, doorW + 0.1, 0.045, 0.052, palette.timberDark, PART_STATIC);

  // Iron strap hinges & brass doorknob
  mesh.box(doorX - 0.055, doorY0 + 0.27, doorZ + 0.019, 0.11, 0.02, 0.012, palette.iron, PART_STATIC);
  mesh.box(doorX - 0.055, doorY0 + 0.09, doorZ + 0.019, 0.11, 0.02, 0.012, palette.iron, PART_STATIC);
  mesh.box(doorX + 0.075, doorY0 + 0.175, doorZ + 0.024, 0.028, 0.028, 0.024, palette.brass, PART_STATIC);

  // Cute mini awning hood over the front door (partId = 1)
  mesh.prismX(
    doorX - 0.18,
    doorX + 0.18,
    [
      [0.505, wallHalfZ + 0.17],
      [0.585, wallHalfZ + 0.01],
      [0.618, wallHalfZ + 0.01],
      [0.538, wallHalfZ + 0.17],
    ],
    palette.roofShingles[2],
    PART_KINGDOM
  );
  // Awning timber brackets
  mesh.beam([doorX - 0.13, 0.43, wallHalfZ + 0.015], [doorX - 0.13, 0.525, wallHalfZ + 0.135], 0.028, palette.timberDark, PART_STATIC);
  mesh.beam([doorX + 0.13, 0.43, wallHalfZ + 0.015], [doorX + 0.13, 0.525, wallHalfZ + 0.135], 0.028, palette.timberDark, PART_STATIC);

  // --- 6. Cute stone chimney (partId = 0) ---
  const chimX = 0.24;
  const chimZ = -0.18;
  mesh.box(chimX, 0.72, chimZ, 0.22, 0.45, 0.22, palette.stone, PART_STATIC, {
    topScaleX: 0.88,
    topScaleZ: 0.88,
    skipBottom: true,
  });
  // Flared stone crown / lip
  mesh.box(chimX, 1.16, chimZ, 0.25, 0.068, 0.25, palette.stoneLight, PART_STATIC);
  // Recessed soot chimney pot top reaching y = 1.25
  mesh.box(chimX, 1.228, chimZ, 0.16, 0.022, 0.16, palette.soot, PART_STATIC);

  // --- 7. Glowing warm amber windows (partId = 8) ---
  // Front wall window right of door
  addWindow(mesh, 0.22, 0.39, wallHalfZ, 0.17, 0.18, '+Z', palette);

  // Back wall pair of balanced glowing windows
  addWindow(mesh, -0.19, 0.40, -wallHalfZ, 0.16, 0.17, '-Z', palette);
  addWindow(mesh, 0.19, 0.40, -wallHalfZ, 0.16, 0.17, '-Z', palette);

  // Left (-X) gable ground & attic windows
  addWindow(mesh, -wallHalfX, 0.40, 0.0, 0.19, 0.18, '-X', palette);
  addWindow(mesh, -wallHalfX, 0.81, 0.0, 0.12, 0.13, '-X', palette);

  // Right (+X) gable ground & attic windows
  addWindow(mesh, wallHalfX, 0.40, 0.0, 0.19, 0.18, '+X', palette);
  addWindow(mesh, wallHalfX, 0.81, 0.0, 0.12, 0.13, '+X', palette);

  // --- 8. Tiny grounded barrel beside the left front corner (partId = 0) ---
  mesh.cylinder(-0.46, 0.0, 0.20, 0.065, 0.072, 0.095, 7, palette.barrelWood, PART_STATIC);
  mesh.cylinder(-0.46, 0.095, 0.20, 0.072, 0.062, 0.09, 7, palette.barrelWood, PART_STATIC);
  mesh.cylinder(-0.46, 0.045, 0.20, 0.073, 0.073, 0.018, 7, palette.iron, PART_STATIC);
  mesh.cylinder(-0.46, 0.135, 0.20, 0.070, 0.070, 0.018, 7, palette.iron, PART_STATIC);

  return mesh.build();
}

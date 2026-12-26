/**
 * Sculpted low-poly 3D boulder & crag cluster for POLIS 3D Studio.
 * One main angular granite boulder + two nestled smaller stones.
 * Base sits flush at y = 0, cluster radius ~0.75, height ~0.70.
 */

const PHI = (1 + Math.sqrt(5)) / 2;

const BASE_ICO_VERTS = [
  [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
  [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
  [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
].map(([x, y, z]) => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
});

const BASE_ICO_FACES = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];

function hash3(x, y, z, seed) {
  const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453123;
  return h - Math.floor(h);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function buildBoulder(opts) {
  const {
    cx, cz,
    rx, ry, rz,
    seed,
    yaw = 0,
    tiltX = 0,
    tiltZ = 0,
    flatTop = 0.72,
  } = opts;

  const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
  const cosX = Math.cos(tiltX), sinX = Math.sin(tiltX);
  const cosZ = Math.cos(tiltZ), sinZ = Math.sin(tiltZ);

  // Sculpt vertices deterministically into an angular granite boulder
  const verts = BASE_ICO_VERTS.map(([ux, uy, uz]) => {
    const n1 = hash3(ux * 1.7, uy * 1.7, uz * 1.7, seed) - 0.5;
    const n2 = Math.sin(ux * 3.1 + seed) * Math.cos(uz * 2.7 - seed * 0.7) * 0.10;
    let scale = 1.0 + n1 * 0.30 + n2;

    // Slight angular cleavage on upper sides for a craggy look
    if (uy > 0.25 && ux > 0.3) scale *= 0.90;
    if (uy > 0.35 && uz < -0.2) scale *= 0.92;

    let x = ux * rx * scale;
    let y = uy * ry * scale;
    let z = uz * rz * scale;

    // Flatten top facet slightly so stones read as chunky low-poly slabs
    if (y > ry * flatTop) {
      y = ry * flatTop + (y - ry * flatTop) * 0.35;
    }

    // Rotate X, Z, then Y
    let y1 = y * cosX - z * sinX;
    let z1 = y * sinX + z * cosX;
    let x1 = x;

    let x2 = x1 * cosZ - y1 * sinZ;
    let y2 = x1 * sinZ + y1 * cosZ;
    let z2 = z1;

    let x3 = x2 * cosY + z2 * sinY;
    let z3 = -x2 * sinY + z2 * cosY;

    // Lift so bottom rests slightly sunk at y = 0 and flatten base
    y2 = y2 + ry * 0.62;
    if (y2 < 0) y2 = 0;

    return [cx + x3, y2, cz + z3];
  });

  // Compute centroid for outward winding check
  let midX = 0, midY = 0, midZ = 0;
  for (let i = 0; i < verts.length; i++) {
    midX += verts[i][0];
    midY += verts[i][1];
    midZ += verts[i][2];
  }
  midX /= verts.length;
  midY /= verts.length;
  midZ /= verts.length;

  const tris = [];
  for (let f = 0; f < BASE_ICO_FACES.length; f++) {
    let [ia, ib, ic] = BASE_ICO_FACES[f];
    let a = verts[ia];
    let b = verts[ib];
    let c = verts[ic];

    // Skip degenerate flat-bottom slivers lying entirely at y = 0 if needed,
    // otherwise keep them for solid grounding.
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
    const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];

    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-6) continue;
    nx /= nl; ny /= nl; nz /= nl;

    const fx = (a[0] + b[0] + c[0]) / 3;
    const fy = (a[1] + b[1] + c[1]) / 3;
    const fz = (a[2] + b[2] + c[2]) / 3;

    // Ensure outward normal
    if (nx * (fx - midX) + ny * (fy - midY) + nz * (fz - midZ) < 0) {
      const tmp = b;
      b = c;
      c = tmp;
      nx = -nx; ny = -ny; nz = -nz;
    }

    // Warm slate-grey granite palette with subtle per-facet variation
    const facetVar = (hash3(fx * 5.3, fy * 5.3, fz * 5.3, seed + 7) - 0.5) * 0.11;
    const upLight = clamp01(ny * 0.5 + 0.5);

    let r = 0.45 + upLight * 0.13 + facetVar;
    let g = 0.44 + upLight * 0.12 + facetVar * 0.95;
    let bl = 0.42 + upLight * 0.10 + facetVar * 0.85;

    // Subtle mossy green blend on lower facets
    const lowMask = clamp01(1.0 - fy / (ry * 0.82));
    const mossSlope = clamp01(ny * 0.7 + 0.45);
    const mossNoise = hash3(fx * 9.1, fy * 3.7, fz * 9.1, seed + 31);
    const moss = clamp01(lowMask * mossSlope * (0.28 + mossNoise * 0.42));

    r = r * (1 - moss) + 0.28 * moss;
    g = g * (1 - moss) + 0.42 * moss;
    bl = bl * (1 - moss) + 0.25 * moss;

    // Darken very bottom contact facets slightly for grounded AO feel
    const ao = 0.78 + 0.22 * clamp01(fy / (ry * 0.38));
    r = clamp01(r * ao);
    g = clamp01(g * ao);
    bl = clamp01(bl * ao);

    tris.push({ a, b, c, n: [nx, ny, nz], col: [r, g, bl], partId: 0 });
  }

  return tris;
}

export function buildRockGeometry() {
  const mainBoulder = buildBoulder({
    cx: -0.07,
    cz: -0.05,
    rx: 0.46,
    ry: 0.54,
    rz: 0.42,
    seed: 1.4,
    yaw: 0.42,
    tiltX: 0.10,
    tiltZ: -0.14,
    flatTop: 0.66,
  });

  const rightStone = buildBoulder({
    cx: 0.40,
    cz: 0.21,
    rx: 0.28,
    ry: 0.29,
    rz: 0.25,
    seed: 4.8,
    yaw: -0.75,
    tiltX: -0.12,
    tiltZ: 0.18,
    flatTop: 0.70,
  });

  const leftStone = buildBoulder({
    cx: -0.43,
    cz: 0.25,
    rx: 0.24,
    ry: 0.23,
    rz: 0.22,
    seed: 9.2,
    yaw: 1.15,
    tiltX: 0.16,
    tiltZ: 0.10,
    flatTop: 0.74,
  });

  const allTris = [...mainBoulder, ...rightStone, ...leftStone];
  const vertexCount = allTris.length * 3;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const partIds = new Float32Array(vertexCount);

  let vi = 0;
  for (let i = 0; i < allTris.length; i++) {
    const t = allTris[i];
    const pts = [t.a, t.b, t.c];
    for (let k = 0; k < 3; k++) {
      const p = pts[k];
      const o3 = vi * 3;
      positions[o3] = p[0];
      positions[o3 + 1] = p[1];
      positions[o3 + 2] = p[2];

      normals[o3] = t.n[0];
      normals[o3 + 1] = t.n[1];
      normals[o3 + 2] = t.n[2];

      colors[o3] = t.col[0];
      colors[o3 + 1] = t.col[1];
      colors[o3 + 2] = t.col[2];

      partIds[vi] = t.partId;
      vi++;
    }
  }

  return { positions, normals, colors, partIds, vertexCount };
}

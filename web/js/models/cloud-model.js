// Stylized low-poly 3D cloud builder — zero dependencies.
// Produces a ~5.5 x 1.7 x 3.6 fluffy cloud centered around the origin
// with a flat soft underside, built from 6 overlapping faceted icosahedra.

const PHI = (1 + Math.sqrt(5)) / 2;

const ICO_VERTS_RAW = [
  [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
  [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
  [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
];

const ICO_VERTS = ICO_VERTS_RAW.map(([x, y, z]) => {
  const len = Math.hypot(x, y, z);
  return [x / len, y / len, z / len];
});

const ICO_FACES = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];

// 6 overlapping puffs forming an asymmetric, sunlit low-poly cloud silhouette.
const PUFFS = [
  { x: -0.20, y: 0.28, z: -0.05, sx: 1.28, sy: 0.96, sz: 1.12, ry: 0.25 },
  { x: 0.95, y: 0.14, z: 0.18, sx: 1.10, sy: 0.84, sz: 0.96, ry: 1.10 },
  { x: -1.35, y: 0.02, z: 0.12, sx: 1.05, sy: 0.78, sz: 0.95, ry: 2.05 },
  { x: 1.85, y: -0.14, z: -0.22, sx: 0.92, sy: 0.64, sz: 0.84, ry: 0.75 },
  { x: -0.55, y: -0.08, z: 0.82, sx: 1.02, sy: 0.72, sz: 0.94, ry: 1.65 },
  { x: 0.35, y: -0.06, z: -0.78, sx: 1.06, sy: 0.74, sz: 0.98, ry: 2.60 },
];

const SUN_LEN = Math.hypot(0.55, 0.85, 0.42);
const SUN_X = 0.55 / SUN_LEN;
const SUN_Y = 0.85 / SUN_LEN;
const SUN_Z = 0.42 / SUN_LEN;

const COLOR_TOP = [0.99, 0.97, 0.92];    // warm sunlit ivory-white
const COLOR_BOTTOM = [0.76, 0.85, 0.96]; // soft cool-blue underside

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function transformVertex(v, puff) {
  const cos = Math.cos(puff.ry);
  const sin = Math.sin(puff.ry);

  const rx = v[0] * cos - v[2] * sin;
  const rz = v[0] * sin + v[2] * cos;

  const x = rx * puff.sx + puff.x;
  let y = v[1] * puff.sy + puff.y;
  const z = rz * puff.sz + puff.z;

  // Gently flatten the underside for a clean, soft floating cloud base.
  if (y < -0.22) {
    y = -0.22 + (y + 0.22) * 0.34;
  }

  return [x, y, z];
}

export function buildCloudGeometry() {
  const triCount = PUFFS.length * ICO_FACES.length;
  const vertexCount = triCount * 3;

  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const partIds = new Float32Array(vertexCount);

  let vi = 0;

  for (let p = 0; p < PUFFS.length; p++) {
    const puff = PUFFS[p];

    for (let f = 0; f < ICO_FACES.length; f++) {
      const face = ICO_FACES[f];
      const a = transformVertex(ICO_VERTS[face[0]], puff);
      const b = transformVertex(ICO_VERTS[face[1]], puff);
      const c = transformVertex(ICO_VERTS[face[2]], puff);

      const abx = b[0] - a[0];
      const aby = b[1] - a[1];
      const abz = b[2] - a[2];
      const acx = c[0] - a[0];
      const acy = c[1] - a[1];
      const acz = c[2] - a[2];

      let nx = aby * acz - abz * acy;
      let ny = abz * acx - abx * acz;
      let nz = abx * acy - aby * acx;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;

      // Guarantee outward-facing winding relative to the puff center.
      const cx = (a[0] + b[0] + c[0]) / 3;
      const cy = (a[1] + b[1] + c[1]) / 3;
      const cz = (a[2] + b[2] + c[2]) / 3;
      const outDot =
        nx * (cx - puff.x) + ny * (cy - puff.y) + nz * (cz - puff.z);
      const v0 = a;
      const v1 = outDot < 0 ? c : b;
      const v2 = outDot < 0 ? b : c;
      if (outDot < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }

      // Blend warm sunlit ivory-white on top with soft cool-blue underneath.
      const heightT = clamp01((cy + 0.55) / 1.45);
      const sunDot = clamp01(nx * SUN_X + ny * SUN_Y + nz * SUN_Z);
      const upT = clamp01(ny * 0.5 + 0.5);
      const blend = clamp01(heightT * 0.52 + upT * 0.30 + sunDot * 0.24);

      const r = lerp(COLOR_BOTTOM[0], COLOR_TOP[0], blend);
      const g = lerp(COLOR_BOTTOM[1], COLOR_TOP[1], blend);
      const bl = lerp(COLOR_BOTTOM[2], COLOR_TOP[2], blend);

      const verts = [v0, v1, v2];
      for (let k = 0; k < 3; k++) {
        const o3 = vi * 3;
        positions[o3] = verts[k][0];
        positions[o3 + 1] = verts[k][1];
        positions[o3 + 2] = verts[k][2];

        normals[o3] = nx;
        normals[o3 + 1] = ny;
        normals[o3 + 2] = nz;

        colors[o3] = r;
        colors[o3 + 1] = g;
        colors[o3 + 2] = bl;

        partIds[vi] = 0;
        vi++;
      }
    }
  }

  return { positions, normals, colors, partIds, vertexCount };
}

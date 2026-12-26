// Procedural low-poly molten meteor asteroid model (zero external dependencies).
// Centered at origin (0, 0, 0) with average radius ~1.1 units.
// Part IDs: 0 = charred obsidian outer crust, 8 = emissive magma fissures.

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function normalize3(x, y, z) {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

function hash3(x, y, z) {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

// Smooth deterministic pseudo-noise for organic rocky ridges.
function trigNoise(x, y, z) {
  const a = Math.sin(x * 3.1 + y * 2.3 - z * 1.9);
  const b = Math.cos(y * 3.7 - z * 2.7 + x * 1.5);
  const c = Math.sin(z * 4.3 + x * 2.9 + y * 1.7);
  return (a + b + c) / 3;
}

// Evaluates how close a unit-sphere direction is to a warped molten fault line.
// Returns 0 in solid crust plates, rising toward 1 in the deepest lava core.
function fissureDepth(nx, ny, nz) {
  // Subtle domain warp so fissures twist naturally like cooled volcanic plates.
  const wx = nx + 0.19 * Math.sin(ny * 4.2 + nz * 2.7) + 0.08 * Math.cos(nz * 6.5);
  const wy = ny + 0.19 * Math.sin(nz * 3.9 - nx * 3.1) + 0.08 * Math.cos(nx * 6.1);
  const wz = nz + 0.19 * Math.cos(nx * 4.4 + ny * 2.5) + 0.08 * Math.sin(ny * 5.9);

  // Five intersecting fault planes give dramatic glowing cracks from every angle.
  const faults = [
    Math.abs(wx * 0.86 + wy * 0.42 - wz * 0.28),
    Math.abs(-wx * 0.31 + wy * 0.89 + wz * 0.33),
    Math.abs(wx * 0.24 - wy * 0.38 + wz * 0.89),
    Math.abs(wx * 0.64 - wy * 0.62 - wz * 0.45),
    Math.abs(wx * 0.52 + wy * 0.19 + wz * 0.83),
  ];

  let best = 0;
  for (let i = 0; i < faults.length; i++) {
    // Narrow fault channel with slightly varied width per plane.
    const width = 0.125 + (i % 2) * 0.03;
    const d = clamp(1.0 - faults[i] / width, 0, 1);
    const shaped = d * d;
    if (shaped > best) best = shaped;
  }

  // Secondary pocket crater-vents so flat plates also reveal fiery embers.
  const pocket = trigNoise(nx * 2.4 + 0.7, ny * 2.4 - 0.5, nz * 2.4 + 1.1);
  const vent = clamp((pocket - 0.64) * 3.0, 0, 1);

  return clamp(Math.max(best, vent * 0.85), 0, 1);
}

// Displaces a unit-sphere vertex into a jagged, fissured asteroid surface point.
function displaceVertex(ux, uy, uz) {
  const [nx, ny, nz] = normalize3(ux, uy, uz);

  const n1 = trigNoise(nx * 1.4, ny * 1.4, nz * 1.4);
  const n2 = trigNoise(nx * 3.1 + 2.3, ny * 3.1 - 1.7, nz * 3.1 + 0.9);
  const jagged = (hash3(
    Math.round(nx * 100) * 0.01,
    Math.round(ny * 100) * 0.01,
    Math.round(nz * 100) * 0.01
  ) - 0.5) * 0.16;

  const crack = fissureDepth(nx, ny, nz);

  // Triaxial chunky asteroid silhouette (~1.1 average radius).
  const baseScale = 1.09;
  const rx = 1.07;
  const ry = 0.96;
  const rz = 1.03;

  // Raised jagged crust ridges offset against deeply recessed molten channels.
  const crustRidge = 0.14 * n1 + 0.11 * Math.abs(n2) + jagged;
  const crackCarve = crack * 0.34;
  const radius = baseScale + crustRidge - crackCarve;

  return {
    x: nx * radius * rx,
    y: ny * radius * ry,
    z: nz * radius * rz,
    radius,
    crack,
    jitter: n2,
  };
}

function createSubdividedIcosahedron(subdivisions) {
  const phi = (1 + Math.sqrt(5)) / 2;
  const rawVerts = [
    [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
    [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
    [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1],
  ];
  const verts = rawVerts.map(([x, y, z]) => normalize3(x, y, z));

  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];

  for (let level = 0; level < subdivisions; level++) {
    const midCache = new Map();
    const nextFaces = [];

    const getMidpoint = (i, j) => {
      const key = i < j ? `${i}:${j}` : `${j}:${i}`;
      if (midCache.has(key)) return midCache.get(key);
      const a = verts[i];
      const b = verts[j];
      const m = normalize3(a[0] + b[0], a[1] + b[1], a[2] + b[2]);
      const idx = verts.length;
      verts.push(m);
      midCache.set(key, idx);
      return idx;
    };

    for (let f = 0; f < faces.length; f++) {
      const [a, b, c] = faces[f];
      const ab = getMidpoint(a, b);
      const bc = getMidpoint(b, c);
      const ca = getMidpoint(c, a);
      nextFaces.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = nextFaces;
  }

  return { verts, faces };
}

export function buildMeteorGeometry() {
  // 2 subdivisions -> 320 crisp faceted triangles (960 vertices).
  const { verts, faces } = createSubdividedIcosahedron(2);
  const displaced = verts.map(([x, y, z]) => displaceVertex(x, y, z));

  const triCount = faces.length;
  const vertexCount = triCount * 3;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const partIds = new Float32Array(vertexCount);

  let out = 0;
  let idOut = 0;

  for (let f = 0; f < triCount; f++) {
    const ia = faces[f][0];
    const ib = faces[f][1];
    const ic = faces[f][2];
    const a = displaced[ia];
    let b = displaced[ib];
    let c = displaced[ic];

    // Flat outward face normal; verify winding against centroid from origin.
    let e1x = b.x - a.x;
    let e1y = b.y - a.y;
    let e1z = b.z - a.z;
    let e2x = c.x - a.x;
    let e2y = c.y - a.y;
    let e2z = c.z - a.z;

    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;

    const cx = (a.x + b.x + c.x) / 3;
    const cy = (a.y + b.y + c.y) / 3;
    const cz = (a.z + b.z + c.z) / 3;

    if (nx * cx + ny * cy + nz * cz < 0) {
      const tmp = b;
      b = c;
      c = tmp;
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }

    const [unx, uny, unz] = normalize3(nx, ny, nz);

    const avgCrack = (a.crack + b.crack + c.crack) / 3;
    const maxCrack = Math.max(a.crack, b.crack, c.crack);
    const avgRadius = (a.radius + b.radius + c.radius) / 3;
    const facetTone = hash3(cx * 3.7, cy * 3.7, cz * 3.7);

    // Deep recessed facets glow as incandescent magma (partId 8);
    // proud jagged armor plates stay charred obsidian (partId 0).
    const isMagma = avgCrack > 0.36 || (avgCrack > 0.27 && maxCrack > 0.70) || avgRadius < 0.88;

    let r;
    let g;
    let bl;
    let partId;

    if (isMagma) {
      partId = 8;
      // Map deeper crack intensity from glowing ember-orange to bright molten yellow.
      const heat = clamp((avgCrack - 0.18) / 0.62 + (1.0 - avgRadius) * 0.45 + (facetTone - 0.5) * 0.14, 0, 1);
      if (heat < 0.5) {
        const t = heat * 2;
        r = lerp(0.95, 1.0, t);
        g = lerp(0.24, 0.54, t);
        bl = lerp(0.03, 0.06, t);
      } else {
        const t = (heat - 0.5) * 2;
        r = 1.0;
        g = lerp(0.54, 0.92, t);
        bl = lerp(0.06, 0.28, t);
      }
    } else {
      partId = 0;
      // Obsidian crust with slight warm scorch on facets bordering glowing cracks.
      const scorch = clamp((avgCrack - 0.06) / 0.25, 0, 1);
      const ridgeBright = clamp((avgRadius - 0.98) / 0.34, 0, 1);
      const v = lerp(0.08, 0.19, ridgeBright) + (facetTone - 0.5) * 0.04;
      r = clamp(v + scorch * 0.14, 0.05, 0.36);
      g = clamp(v * 0.94 + scorch * 0.04, 0.05, 0.24);
      bl = clamp(v * 1.12 - scorch * 0.03, 0.06, 0.25);
    }

    const tri = [a, b, c];
    for (let k = 0; k < 3; k++) {
      const p = tri[k];
      positions[out] = p.x;
      positions[out + 1] = p.y;
      positions[out + 2] = p.z;

      normals[out] = unx;
      normals[out + 1] = uny;
      normals[out + 2] = unz;

      colors[out] = r;
      colors[out + 1] = g;
      colors[out + 2] = bl;

      partIds[idOut] = partId;

      out += 3;
      idOut += 1;
    }
  }

  return {
    positions,
    normals,
    colors,
    partIds,
    vertexCount,
  };
}

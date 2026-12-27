// All dimensions are world units. The pool clears the maximum possible terrain
// elevation (0.96 * 16.5) and the buried skirt stays sealed even after impacts.
export const MAGMA_Y = 16.12;
export const VOLCANO_ORIGIN = { wx: 0, wy: MAGMA_Y + 0.12, wz: 0 };
export const CRATER_DEPTH = 3.5;
export const FLOOR_SCALE = 0.56;

// Parts 0, 8, 9 and 10 are rock, the magma pool, inner basalt and lava flows.
export function buildVolcanoGeometry() {
  const positions = [], normals = [], colors = [], partIds = [];
  function triangle(a, b, c, color, part, shade) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-6) return;
    positions.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) {
      normals.push(nx / len, ny / len, nz / len);
      colors.push(color[0] * shade, color[1] * shade, color[2] * shade);
      partIds.push(part);
    }
  }

  // Radial ribs, in order from the foothills over the crest and down the inside.
  // A broken notch on the near side keeps the pool visible at the starting pitch.
  const relief = [-.3,-.52,-.1,.47,.08,.75,.23,-.26,.62,1,.24,-.12,.38,.89,.08,.47,-.31,.13,.76,.39,.04,-.3,.39,.05];
  const ribs = relief.map((rise, i) => {
    const a = i * Math.PI * 2 / relief.length + 0.29 + 0.045 * Math.sin(i * 4);
    const crag = Math.sin(i * 2.7) * 0.5 + Math.cos(i * 1.7) * 0.5;
    const ridge = Math.sin(i * 2.93 + 0.7);
    const lip = 18.48 + rise - 0.62 * Math.cos(a - 0.42);
    const r = 4.58 + crag * 0.42;
    const point = (radius, y, twist = 0) =>
      [Math.sin(a + twist) * radius, y, Math.cos(a + twist) * radius];
    return [
      point(10.84 + 0.2 * ridge, 0),
      point(9.92 + 0.58 * ridge, 9.25 + crag),
      point(7.64 + 0.63 * ridge, 13.38 + rise * 0.77, 0.05 * crag),
      point(r + 1.36 + 0.33 * ridge, lip - 1.75 + 0.33 * crag, -0.04 * ridge),
      point(r + 0.71 + 0.17 * ridge, lip - 0.19 + crag * 0.25),
      point(r, lip),
      point(r - 0.28, lip - (lip - MAGMA_Y) * 0.43, 0.02 * crag),
      point(3.46 + crag * 0.34, MAGMA_Y),
      point((3.46 + crag * 0.34) * FLOOR_SCALE, MAGMA_Y - CRATER_DEPTH),
    ];
  });

  const basalt = [
    [0.26, 0.22, 0.24], [0.37, 0.29, 0.28], [0.32, 0.25, 0.26],
    [0.26, 0.19, 0.22], [0.59, 0.41, 0.33], [0.13, 0.07, 0.10], [0.22, 0.075, 0.06],
    [0.12, 0.07, 0.08],
  ];
  // Split selected faces into rock / glowing runnel / rock. Sharing the edges
  // with the surrounding stone avoids coplanar decals or floating strips.
  const flows = new Map([[0, 2], [6, 3], [10, 1], [16, 2], [21, 1]]);
  const along = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
  for (let i = 0; i < ribs.length; i++) {
    const a = ribs[i], b = ribs[(i + 1) % ribs.length];
    const end = flows.get(i);
    const channel = a.map((p, j) => {
      const u = 0.5 + 0.19 * Math.sin(i + j * 3.6);
      const w = j === end ? 0 : j === 5 ? 0.21 : j === 4 ? 0.16 : 0.075;
      return [along(p, b[j], u - w), along(p, b[j], u + w)];
    });
    for (let j = 0; j < a.length - 1; j++) {
      const shade = 0.94 + 0.19 * Math.sin(i * 72 + j * 17);
      function face(p, q, r, s, lava = false) {
        const id = lava ? 10 : j >= 5 ? 9 : 0;
        const color = lava ? [1, 0.36, 0.025] : basalt[j];
        triangle(p, q, r, color, id, lava ? 1 : shade);
        triangle(p, r, s, color, id, lava ? 0.85 : shade * 0.87);
      }
      if (end !== undefined && j >= end && j < 7) {
        const [l, r] = channel[j], [ll, rr] = channel[j + 1];
        face(a[j], l, ll, a[j + 1]);
        face(l, r, rr, ll, true);
        face(r, b[j], b[j + 1], rr);
      } else {
        face(a[j], b[j], b[j + 1], a[j + 1]);
      }
    }
    // Bake the full pool for picking and height queries. Only the renderer
    // slides this fan down the tapered throat to meet the last ring.
    triangle(a[7], b[7], [0, MAGMA_Y, 0], [1, 0.54, 0.04], 8, 1);
  }
  return {
    positions: new Float32Array(positions), normals: new Float32Array(normals),
    colors: new Float32Array(colors), partIds: new Float32Array(partIds),
    vertexCount: partIds.length,
  };
}

// Bake the triangles once into a small height field shared by effects,
// islanders and their shadows. No writes to the simulation or its terrain map.
const SIZE = 192;
const SPAN = 24;
const TOP = 21;
export const VOLCANO_GLSL = `
uniform sampler2D uVolcano;
float volcanoHeight(vec2 worldXZ) {
  if (dot(worldXZ, worldXZ) > 132.25) return 0.0;
  return texture(uVolcano, worldXZ / ${SPAN.toFixed(1)} + 0.5).r * ${TOP.toFixed(1)};
}
`;

export function createVolcanoSurface(gl, model) {
  const data = new Uint8Array(SIZE * SIZE);
  const texel = v => (v / SPAN + 0.5) * SIZE - 0.5;
  const p = model.positions;
  for (let i = 0; i < p.length; i += 9) {
    const ax = texel(p[i]), az = texel(p[i + 2]);
    const bx = texel(p[i + 3]), bz = texel(p[i + 5]);
    const cx = texel(p[i + 6]), cz = texel(p[i + 8]);
    const det = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(det) < 1e-6) continue;
    const x0 = Math.ceil(Math.min(ax, bx, cx)), x1 = Math.max(ax, bx, cx);
    const z0 = Math.ceil(Math.min(az, bz, cz)), z1 = Math.max(az, bz, cz);
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const u = ((x - ax) * (cz - az) - (z - az) * (cx - ax)) / det;
        const v = ((z - az) * (bx - ax) - (x - ax) * (bz - az)) / det;
        if (u < -1e-6 || v < -1e-6 || u + v > 1.000001) continue;
        const h = (1 - u - v) * p[i + 1] + u * p[i + 4] + v * p[i + 7];
        const k = z * SIZE + x;
        data[k] = Math.max(data[k], Math.round(h * 255 / TOP));
      }
    }
  }

  function heightAt(wx, wz) {
    if (wx * wx + wz * wz > 11.5 ** 2) return 0;
    const x = texel(wx), z = texel(wz);
    const j = Math.floor(x) + SIZE * Math.floor(z);
    const u = x - Math.floor(x), v = z - Math.floor(z);
    return TOP / 255 * ((1 - v) * ((1 - u) * data[j] + u * data[j + 1])
      + v * ((1 - u) * data[j + SIZE] + u * data[j + SIZE + 1]));
  }

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, SIZE, SIZE, 0, gl.RED, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return { texture, heightAt, dispose: () => gl.deleteTexture(texture) };
}

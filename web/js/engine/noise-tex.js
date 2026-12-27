// Shared tileable 256x256 RGBA8 procedural noise texture (generated once at startup in <1ms).
// Replaces expensive per-pixel fbm2/valueNoise ALU loops in terrain, water, and sky shaders
// with a single hardware-bilinear texture fetch.
//   R: 3-octave tileable fBm [0..1]
//   G: 1-octave tileable smooth value noise [0..1]
//   B: tileable bump noise X [0..1]
//   A: tileable bump noise Z [0..1]

function hashTile(ix, iy, period, seed) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function tileValueNoise(u, v, period, seed) {
  const fx = u * period;
  const fy = v * period;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = hashTile(ix, iy, period, seed);
  const b = hashTile(ix + 1, iy, period, seed);
  const c = hashTile(ix, iy + 1, period, seed);
  const d = hashTile(ix + 1, iy + 1, period, seed);
  const ab = a + (b - a) * sx;
  const cd = c + (d - c) * sx;
  return ab + (cd - ab) * sy;
}

export function createSharedNoiseTexture(gl, size = 256) {
  const pixels = new Uint8Array(size * size * 4);
  const inv = 1 / size;
  let o = 0;
  for (let y = 0; y < size; y++) {
    const v = y * inv;
    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const n1 = tileValueNoise(u, v, 8, 11);
      const n2 = tileValueNoise(u, v, 16, 37);
      const n3 = tileValueNoise(u, v, 32, 71);
      const fbm = n1 * 0.56 + n2 * 0.29 + n3 * 0.15;

      const detail = tileValueNoise(u, v, 16, 109);
      const bumpX = tileValueNoise(u, v, 32, 173);
      const bumpZ = tileValueNoise(u, v, 32, 239);

      pixels[o++] = Math.min(255, Math.max(0, Math.round(fbm * 255)));
      pixels[o++] = Math.min(255, Math.max(0, Math.round(detail * 255)));
      pixels[o++] = Math.min(255, Math.max(0, Math.round(bumpX * 255)));
      pixels[o++] = Math.min(255, Math.max(0, Math.round(bumpZ * 255)));
    }
  }

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

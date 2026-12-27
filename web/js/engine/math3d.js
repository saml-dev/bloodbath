// Pure zero-dependency 3D math, coordinate constants, and terrain raycasting
// for POLIS 3D Studio (WebGL2 column-major convention).

export const GRID_SIZE = 64;
export const HALF_GRID = 32.0;
export const WORLD_SCALE = 1.5;
export const WORLD_HALF = HALF_GRID * WORLD_SCALE;
export const GRID_STRIDE = 4;
export const HEIGHT_SCALE = 16.5;
export const SEA_LEVEL = 0.28;
const SEA_Y = SEA_LEVEL * HEIGHT_SCALE;

export const KINGDOM_NAMES = ['Crimson', 'Azure', 'Gold', 'Emerald'];
export const KINGDOM_SHORT = ['CRM', 'AZR', 'GLD', 'EMR'];
export const KINGDOM_HEX = ['#ef4444', '#3b82f6', '#f59e0b', '#10b981'];
export const KINGDOM_RGB = [
  [0.95, 0.24, 0.26],
  [0.20, 0.52, 0.98],
  [0.98, 0.69, 0.08],
  [0.08, 0.78, 0.50],
];

/**
 * Column-major perspective projection matrix (WebGL clip z in [-1, 1]).
 */
export function mat4Perspective(fovy, aspect, near, far, out = new Float32Array(16)) {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const safeNear = Number.isFinite(near) && near > 0 ? near : 0.1;
  const f = 1.0 / Math.tan((Number.isFinite(fovy) ? fovy : Math.PI / 3) * 0.5);

  out.fill(0);
  out[0] = f / safeAspect;
  out[5] = f;
  out[11] = -1;

  if (far != null && Number.isFinite(far) && far > safeNear) {
    const nf = 1.0 / (safeNear - far);
    out[10] = (far + safeNear) * nf;
    out[14] = 2 * far * safeNear * nf;
  } else {
    out[10] = -1;
    out[14] = -2 * safeNear;
  }
  return out;
}

/**
 * Column-major right-handed look-at view matrix.
 */
export function mat4LookAt(eye, target, up, out = new Float32Array(16)) {
  const ex = eye[0], ey = eye[1], ez = eye[2];
  const tx = target[0], ty = target[1], tz = target[2];
  let ux = up[0], uy = up[1], uz = up[2];

  let zx = ex - tx;
  let zy = ey - ty;
  let zz = ez - tz;
  let zLen = Math.hypot(zx, zy, zz);
  if (zLen < 1e-8) {
    zx = 0; zy = 0; zz = 1;
  } else {
    zx /= zLen; zy /= zLen; zz /= zLen;
  }

  let xx = uy * zz - uz * zy;
  let xy = uz * zx - ux * zz;
  let xz = ux * zy - uy * zx;
  let xLen = Math.hypot(xx, xy, xz);
  if (xLen < 1e-8) {
    // Fallback up vector if eye-target is parallel to up
    ux = 0; uy = 0; uz = Math.abs(zz) > 0.9 ? 0 : 1;
    if (uz === 0) { ux = 1; }
    xx = uy * zz - uz * zy;
    xy = uz * zx - ux * zz;
    xz = ux * zy - uy * zx;
    xLen = Math.hypot(xx, xy, xz) || 1;
  }
  xx /= xLen; xy /= xLen; xz /= xLen;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  out[0] = xx;  out[1] = yx;  out[2] = zx;  out[3] = 0;
  out[4] = xy;  out[5] = yy;  out[6] = zy;  out[7] = 0;
  out[8] = xz;  out[9] = yz;  out[10] = zz; out[11] = 0;
  out[12] = -(xx * ex + xy * ey + xz * ez);
  out[13] = -(yx * ex + yy * ey + yz * ez);
  out[14] = -(zx * ex + zy * ey + zz * ez);
  out[15] = 1;
  return out;
}

/**
 * Multiply two column-major 4x4 matrices: out = a * b.
 * Safe when `out` aliases `a` or `b`.
 */
export function mat4Mul(a, b, out = new Float32Array(16)) {
  const a00 = a[0],  a01 = a[1],  a02 = a[2],  a03 = a[3];
  const a10 = a[4],  a11 = a[5],  a12 = a[6],  a13 = a[7];
  const a20 = a[8],  a21 = a[9],  a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

  for (let col = 0; col < 4; col++) {
    const i = col * 4;
    const b0 = b[i];
    const b1 = b[i + 1];
    const b2 = b[i + 2];
    const b3 = b[i + 3];
    out[i]     = a00 * b0 + a10 * b1 + a20 * b2 + a30 * b3;
    out[i + 1] = a01 * b0 + a11 * b1 + a21 * b2 + a31 * b3;
    out[i + 2] = a02 * b0 + a12 * b1 + a22 * b2 + a32 * b3;
    out[i + 3] = a03 * b0 + a13 * b1 + a23 * b2 + a33 * b3;
  }
  return out;
}

/**
 * Invert a column-major 4x4 matrix. Returns null if singular.
 * Safe when `out` aliases `m`.
 */
export function mat4Invert(m, out = new Float32Array(16)) {
  const a00 = m[0],  a01 = m[1],  a02 = m[2],  a03 = m[3];
  const a10 = m[4],  a11 = m[5],  a12 = m[6],  a13 = m[7];
  const a20 = m[8],  a21 = m[9],  a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];

  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;

  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    return null;
  }
  det = 1.0 / det;

  out[0]  = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  out[1]  = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  out[2]  = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  out[3]  = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  out[4]  = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  out[5]  = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  out[6]  = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  out[7]  = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  out[8]  = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  out[9]  = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return out;
}

/**
 * Project a 3D world point through a view-projection matrix into screen pixels
 * (top-left origin: (0, 0) to (viewW, viewH)).
 */
export function projectPoint(vp, x, y, z, viewW, viewH) {
  if (!vp || vp.length < 16) {
    return { x: 0, y: 0, z: 0, w: 0, visible: false };
  }
  const cx = vp[0] * x + vp[4] * y + vp[8]  * z + vp[12];
  const cy = vp[1] * x + vp[5] * y + vp[9]  * z + vp[13];
  const cz = vp[2] * x + vp[6] * y + vp[10] * z + vp[14];
  const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];

  if (!Number.isFinite(cw) || cw <= 1e-5) {
    return { x: 0, y: 0, z: 0, w: cw, visible: false };
  }

  const invW = 1.0 / cw;
  const ndcX = cx * invW;
  const ndcY = cy * invW;
  const ndcZ = cz * invW;

  const visible = ndcX >= -1 && ndcX <= 1 && ndcY >= -1 && ndcY <= 1 && ndcZ >= -1 && ndcZ <= 1;
  return {
    x: (ndcX * 0.5 + 0.5) * viewW,
    y: (0.5 - ndcY * 0.5) * viewH,
    z: ndcZ,
    w: cw,
    visible,
  };
}

/**
 * Bilinearly sample normalized terrain height (0..1) from the simulation grid.
 * Grid layout: Float32Array(64 * 64 * 4) with G_HEIGHT at offset 0.
 */
export function sampleTerrainHeight(gridFloat, gx, gy) {
  if (!gridFloat || gridFloat.length < GRID_SIZE * GRID_SIZE * GRID_STRIDE) {
    return 0;
  }
  const cx = Math.max(0, Math.min(GRID_SIZE - 1.0001, Number.isFinite(gx) ? gx : 0));
  const cy = Math.max(0, Math.min(GRID_SIZE - 1.0001, Number.isFinite(gy) ? gy : 0));

  const x0 = cx | 0;
  const y0 = cy | 0;
  const x1 = Math.min(GRID_SIZE - 1, x0 + 1);
  const y1 = Math.min(GRID_SIZE - 1, y0 + 1);
  const tx = cx - x0;
  const ty = cy - y0;

  const h00 = gridFloat[(y0 * GRID_SIZE + x0) * GRID_STRIDE];
  const h10 = gridFloat[(y0 * GRID_SIZE + x1) * GRID_STRIDE];
  const h01 = gridFloat[(y1 * GRID_SIZE + x0) * GRID_STRIDE];
  const h11 = gridFloat[(y1 * GRID_SIZE + x1) * GRID_STRIDE];

  const h0 = h00 + (h10 - h00) * tx;
  const h1 = h01 + (h11 - h01) * tx;
  const h = h0 + (h1 - h0) * ty;
  return Number.isFinite(h) ? h : 0;
}

function unproject(invVP, ndcX, ndcY, ndcZ) {
  const x = invVP[0] * ndcX + invVP[4] * ndcY + invVP[8]  * ndcZ + invVP[12];
  const y = invVP[1] * ndcX + invVP[5] * ndcY + invVP[9]  * ndcZ + invVP[13];
  const z = invVP[2] * ndcX + invVP[6] * ndcY + invVP[10] * ndcZ + invVP[14];
  const w = invVP[3] * ndcX + invVP[7] * ndcY + invVP[11] * ndcZ + invVP[15];
  if (!Number.isFinite(w) || Math.abs(w) < 1e-8) return null;
  const invW = 1.0 / w;
  return [x * invW, y * invW, z * invW];
}

function intersectAABB(ox, oy, oz, dx, dy, dz, minX, minY, minZ, maxX, maxY, maxZ) {
  let tMin = 0;
  let tMax = Infinity;

  if (Math.abs(dx) < 1e-8) {
    if (ox < minX || ox > maxX) return null;
  } else {
    const inv = 1.0 / dx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  if (Math.abs(dy) < 1e-8) {
    if (oy < minY || oy > maxY) return null;
  } else {
    const inv = 1.0 / dy;
    let t1 = (minY - oy) * inv;
    let t2 = (maxY - oy) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  if (Math.abs(dz) < 1e-8) {
    if (oz < minZ || oz > maxZ) return null;
  } else {
    const inv = 1.0 / dz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  return tMax >= 0 ? [Math.max(0, tMin), tMax] : null;
}

// Two-sided Möller–Trumbore intersection with the world-space landmark mesh.
// Test the actual triangles so even grazing rays catch the tips of the rim.
function raycastMesh(p, ox, oy, oz, dx, dy, dz) {
  let nearest = Infinity;
  for (let i = 0; i < p.length; i += 9) {
    const ax = p[i], ay = p[i + 1], az = p[i + 2];
    const ux = p[i + 3] - ax, uy = p[i + 4] - ay, uz = p[i + 5] - az;
    const vx = p[i + 6] - ax, vy = p[i + 7] - ay, vz = p[i + 8] - az;
    const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx;
    const det = ux * px + uy * py + uz * pz;
    if (Math.abs(det) < 1e-8) continue;
    const tx = ox - ax, ty = oy - ay, tz = oz - az;
    const u = (tx * px + ty * py + tz * pz) / det;
    if (u < -1e-6 || u > 1.000001) continue;
    const qx = ty * uz - tz * uy, qy = tz * ux - tx * uz, qz = tx * uy - ty * ux;
    const v = (dx * qx + dy * qy + dz * qz) / det;
    if (v < -1e-6 || u + v > 1.000001) continue;
    const t = (vx * qx + vy * qy + vz * qz) / det;
    if (t > 0 && t < nearest) nearest = t;
  }
  return nearest;
}

/**
 * Raycast from screen coordinates (sx, sy) against the bilinear terrain heightmap
 * with binary-search refinement and a sea-plane fallback at Y = SEA_LEVEL * HEIGHT_SCALE.
 *
 * Returns { gx, gy, x, y, z, hitTerrain } or null if no valid intersection.
 */
export function raycastIsland(invVP, sx, sy, viewW, viewH, gridFloat, landmark = null) {
  if (!invVP || invVP.length < 16 || !Number.isFinite(viewW) || !Number.isFinite(viewH) || viewW <= 0 || viewH <= 0) {
    return null;
  }

  const ndcX = (sx / viewW) * 2.0 - 1.0;
  const ndcY = 1.0 - (sy / viewH) * 2.0;

  const pNear = unproject(invVP, ndcX, ndcY, -1.0);
  const pFar  = unproject(invVP, ndcX, ndcY,  1.0);
  if (!pNear || !pFar) return null;

  const ox = pNear[0], oy = pNear[1], oz = pNear[2];
  let dx = pFar[0] - ox;
  let dy = pFar[1] - oy;
  let dz = pFar[2] - oz;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-8) return null;
  dx /= len; dy /= len; dz /= len;

  const meshT = landmark ? raycastMesh(landmark.positions, ox, oy, oz, dx, dy, dz) : Infinity;
  const hasGrid = gridFloat && gridFloat.length >= GRID_SIZE * GRID_SIZE * GRID_STRIDE;

  if (hasGrid) {
    const slab = intersectAABB(
      ox, oy, oz, dx, dy, dz,
      -WORLD_HALF, -1.0, -WORLD_HALF,
      WORLD_HALF, HEIGHT_SCALE + 2.0, WORLD_HALF
    );

    if (slab && slab[0] < meshT) {
      const invWS = 1.0 / WORLD_SCALE;
      const tStart = slab[0];
      const tEnd = Math.min(slab[1], meshT);
      const step = 0.35;
      let prevT = tStart;
      let prevDiff = (oy + dy * prevT) - sampleTerrainHeight(gridFloat, (ox + dx * prevT) * invWS + HALF_GRID, (oz + dz * prevT) * invWS + HALF_GRID) * HEIGHT_SCALE;

      if (prevDiff <= 0) {
        const hx = ox + dx * prevT;
        const hz = oz + dz * prevT;
        const gx = Math.max(0, Math.min(GRID_SIZE - 0.001, hx * invWS + HALF_GRID));
        const gy = Math.max(0, Math.min(GRID_SIZE - 0.001, hz * invWS + HALF_GRID));
        const hy = sampleTerrainHeight(gridFloat, gx, gy) * HEIGHT_SCALE;
        return { gx, gy, x: hx, y: hy, z: hz, hitTerrain: true };
      }

      for (let t = tStart + step; t <= tEnd + step; t += step) {
        const clampedT = Math.min(t, tEnd);
        const wx = ox + dx * clampedT;
        const wy = oy + dy * clampedT;
        const wz = oz + dz * clampedT;
        const terrainY = sampleTerrainHeight(gridFloat, wx * invWS + HALF_GRID, wz * invWS + HALF_GRID) * HEIGHT_SCALE;
        const diff = wy - terrainY;

        if (diff <= 0) {
          let lo = prevT;
          let hi = clampedT;
          for (let i = 0; i < 10; i++) {
            const mid = (lo + hi) * 0.5;
            const mx = ox + dx * mid;
            const my = oy + dy * mid;
            const mz = oz + dz * mid;
            const mh = sampleTerrainHeight(gridFloat, mx * invWS + HALF_GRID, mz * invWS + HALF_GRID) * HEIGHT_SCALE;
            if (my - mh <= 0) {
              hi = mid;
            } else {
              lo = mid;
            }
          }
          const hitT = (lo + hi) * 0.5;
          const hx = ox + dx * hitT;
          const hz = oz + dz * hitT;
          const gx = Math.max(0, Math.min(GRID_SIZE - 0.001, hx * invWS + HALF_GRID));
          const gy = Math.max(0, Math.min(GRID_SIZE - 0.001, hz * invWS + HALF_GRID));
          const hy = sampleTerrainHeight(gridFloat, gx, gy) * HEIGHT_SCALE;
          return { gx, gy, x: hx, y: hy, z: hz, hitTerrain: true };
        }

        prevT = clampedT;
        prevDiff = diff;
        if (clampedT >= tEnd) break;
      }
    }
  }

  if (meshT < Infinity) {
    const x = ox + dx * meshT, y = oy + dy * meshT, z = oz + dz * meshT;
    return { gx: x / WORLD_SCALE + HALF_GRID, gy: z / WORLD_SCALE + HALF_GRID, x, y, z, hitTerrain: true };
  }

  // Fallback: intersect horizontal sea plane at Y = SEA_LEVEL * HEIGHT_SCALE
  if (Math.abs(dy) > 1e-6) {
    const t = (SEA_Y - oy) / dy;
    if (t >= 0) {
      const hx = ox + dx * t;
      const hz = oz + dz * t;
      const rawGx = hx / WORLD_SCALE + HALF_GRID;
      const rawGy = hz / WORLD_SCALE + HALF_GRID;
      if (rawGx >= -8 && rawGx <= GRID_SIZE + 8 && rawGy >= -8 && rawGy <= GRID_SIZE + 8) {
        return {
          gx: Math.max(0, Math.min(GRID_SIZE - 0.001, rawGx)),
          gy: Math.max(0, Math.min(GRID_SIZE - 0.001, rawGy)),
          x: hx,
          y: SEA_Y,
          z: hz,
          hitTerrain: false,
        };
      }
    }
  }

  return null;
}

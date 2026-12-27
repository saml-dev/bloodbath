// Butter-smooth Supercell-style 3D orbit / tilt / zoom camera (zero deps, WebGL2 right-handed)

const MIN_DIST = 14;
const MAX_DIST = 175;
const MIN_PITCH = 0.24; // ~14° heroic close-up
const MAX_PITCH = 1.38; // ~79° tactical overhead
const MIN_EYE_Y = 6.5;  // keep camera safely above ocean (SEA_LEVEL = 4.62)
const PAN_LIMIT = 46.0;
const BASE_TARGET_Y = 6.2;
const FOV_DEG = 42;
const NEAR_PLANE = 0.5;
const FAR_PLANE = 440.0;

const TAP_MOVE_PX = 9;
const TAP_MAX_MS = 380;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const finiteOr = (v, fallback) => (Number.isFinite(v) ? v : fallback);
const dampFactor = (speed, dt) => 1 - Math.exp(-speed * dt);

function computePerspective(out, fovRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovRad * 0.5);
  const nf = 1.0 / (near - far);
  out[0] = f / aspect;
  out[1] = 0;
  out[2] = 0;
  out[3] = 0;
  out[4] = 0;
  out[5] = f;
  out[6] = 0;
  out[7] = 0;
  out[8] = 0;
  out[9] = 0;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[12] = 0;
  out[13] = 0;
  out[14] = 2 * far * near * nf;
  out[15] = 0;
  return out;
}

function computeLookAt(out, ex, ey, ez, tx, ty, tz) {
  let fx = ex - tx;
  let fy = ey - ty;
  let fz = ez - tz;
  let len = Math.hypot(fx, fy, fz);
  if (len < 1e-6) {
    fx = 0;
    fy = 0;
    fz = 1;
  } else {
    fx /= len;
    fy /= len;
    fz /= len;
  }

  // World up = (0, 1, 0), right = normalize(up x forward)
  let rx = fz;
  let ry = 0;
  let rz = -fx;
  len = Math.hypot(rx, rz);
  if (len < 1e-6) {
    rx = 1;
    ry = 0;
    rz = 0;
  } else {
    rx /= len;
    rz /= len;
  }

  // True up = forward x right
  const ux = fy * rz - fz * ry;
  const uy = fz * rx - fx * rz;
  const uz = fx * ry - fy * rx;

  out[0] = rx;
  out[1] = ux;
  out[2] = fx;
  out[3] = 0;
  out[4] = ry;
  out[5] = uy;
  out[6] = fy;
  out[7] = 0;
  out[8] = rz;
  out[9] = uz;
  out[10] = fz;
  out[11] = 0;
  out[12] = -(rx * ex + ry * ey + rz * ez);
  out[13] = -(ux * ex + uy * ey + uz * ez);
  out[14] = -(fx * ex + fy * ey + fz * ez);
  out[15] = 1;
  return out;
}

function mulMat4(out, a, b) {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

  for (let i = 0; i < 4; i++) {
    const j = i * 4;
    const b0 = b[j], b1 = b[j + 1], b2 = b[j + 2], b3 = b[j + 3];
    out[j] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
    out[j + 1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
    out[j + 2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
    out[j + 3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
  }
  return out;
}

function invertMat4(out, m) {
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
  const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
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
  if (Math.abs(det) < 1e-12) {
    out.fill(0);
    out[0] = out[5] = out[10] = out[15] = 1;
    return out;
  }
  det = 1.0 / det;

  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return out;
}

export function createCamera3D(canvas, options = {}) {
  const onTap = typeof options?.onTap === 'function' ? options.onTap : null;
  const onHover = typeof options?.onHover === 'function' ? options.onHover : null;

  const state = {
    yaw: 0.42,
    pitch: 0.72,
    dist: 96.0,
    tx: 0.0,
    ty: BASE_TARGET_Y,
    tz: 0.0,

    targetYaw: 0.42,
    targetPitch: 0.72,
    targetDist: 96.0,
    targetTx: 0.0,
    targetTy: BASE_TARGET_Y,
    targetTz: 0.0,

    velYaw: 0.0,
    velPitch: 0.0,
    velTx: 0.0,
    velTz: 0.0,

    autoOrbit: false,
    autoOrbitSpeed: 0.075,
    isDragging: false,
    shake: 0.0,
    shakePhase: 0.0,
    minDist: MIN_DIST,
    maxDist: MAX_DIST,
  };

  // Pre-allocated output buffers to avoid per-frame allocations
  const viewMat = new Float32Array(16);
  const projMat = new Float32Array(16);
  const viewProjMat = new Float32Array(16);
  const invViewProjMat = new Float32Array(16);
  const eyeVec = new Float32Array(3);
  const targetVec = new Float32Array(3);
  const forwardVec = new Float32Array(3);
  const rightVec = new Float32Array(3);
  const upVec = new Float32Array(3);

  const fovRad = (FOV_DEG * Math.PI) / 180;

  const matrices = {
    view: viewMat,
    proj: projMat,
    viewProj: viewProjMat,
    invViewProj: invViewProjMat,
    eye: eyeVec,
    target: targetVec,
    forward: forwardVec,
    right: rightVec,
    up: upVec,
    fov: fovRad,
    near: NEAR_PLANE,
    far: FAR_PLANE,
    aspect: 16 / 9,
  };

  // Pointer & gesture tracking
  const activePointers = new Map();
  let dragMode = null; // 'orbit' | 'pan' | 'pinch' | 'carve' | null
  let carveAfter = 0;
  let lastPinchAngle = 0;
  let lastPinchDist = 0;
  let lastPinchMidX = 0;
  let lastPinchMidY = 0;
  let tapCandidate = null;
  let hadMultiTouch = false;
  let lastInteractTime = 0;

  const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

  const applyPanDelta = (dx, dy) => {
    // Scale pan speed linearly with zoom distance so drag feels 1:1 with terrain under cursor
    const panScale = clamp(state.dist * 0.00145, 0.018, 0.17);
    const sinY = Math.sin(state.yaw);
    const cosY = Math.cos(state.yaw);
    // rightXZ = (cosY, -sinY), forwardXZ = (-sinY, -cosY)
    const dtx = (-dx * cosY - dy * sinY) * panScale;
    const dtz = (dx * sinY - dy * cosY) * panScale;

    state.targetTx = clamp(state.targetTx + dtx, -PAN_LIMIT, PAN_LIMIT);
    state.targetTz = clamp(state.targetTz + dtz, -PAN_LIMIT, PAN_LIMIT);
    return { dtx, dtz };
  };

  const applyOrbitDelta = (dx, dy) => {
    const yawSens = 0.0062;
    const pitchSens = 0.0054;
    const dYaw = -dx * yawSens;
    const dPitch = dy * pitchSens;

    state.targetYaw += dYaw;
    state.targetPitch = clamp(state.targetPitch + dPitch, MIN_PITCH, MAX_PITCH);
    return { dYaw, dPitch };
  };

  const onPointerDown = (e) => {
    if (shot || !e || e.pointerId === undefined) return;
    lastInteractTime = nowMs();
    if (onHover && e.pointerType !== 'mouse') onHover(null, null);

    activePointers.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      button: e.button,
      time: lastInteractTime,
    });

    if (canvas && typeof canvas.setPointerCapture === 'function') {
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic or already-released pointers
      }
    }

    if (activePointers.size === 1) {
      hadMultiTouch = false;
      const isPanButton = e.button === 2 || e.button === 1 || (e.button === 0 && e.shiftKey);
      const carve = !isPanButton && e.button === 0 && options.canCarve?.();
      dragMode = isPanButton ? 'pan' : carve ? 'carve' : 'orbit';
      state.isDragging = true;
      state.velYaw = 0;
      state.velPitch = 0;
      state.velTx = 0;
      state.velTz = 0;

      if (carve) {
        // Leave a short touch chord window for pinch/pan. A quick tap
        // fires on release during this window, mouse and pen fire immediately.
        tapCandidate = null;
        carveAfter = lastInteractTime + (e.pointerType === 'touch' ? 95 : 0);
        pollCarve();
      } else if (!isPanButton && (e.button === 0 || e.pointerType === 'touch')) {
        tapCandidate = {
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          time: lastInteractTime,
          moved: false,
        };
      } else {
        tapCandidate = null;
      }
    } else if (activePointers.size >= 2) {
      cancelCarve();
      hadMultiTouch = true;
      tapCandidate = null;
      dragMode = 'pinch';
      state.isDragging = true;
      state.velYaw = 0;
      state.velPitch = 0;
      state.velTx = 0;
      state.velTz = 0;

      const pts = Array.from(activePointers.values());
      const p0 = pts[0];
      const p1 = pts[1];
      lastPinchDist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      lastPinchAngle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      lastPinchMidX = (p0.x + p1.x) * 0.5;
      lastPinchMidY = (p0.y + p1.y) * 0.5;
    }
  };

  function cancelCarve() {
    if (dragMode === 'carve') {
      dragMode = null;
      options.onCarveEnd?.();
    }
  }

  // Poll on the render clock so a stationary hold repeats and high-frequency
  // pointer events never multiply casts or terrain raycasts.
  function pollCarve() {
    if (dragMode !== 'carve') return;
    if (!options.canCarve?.()) return cancelCarve();
    if (nowMs() < carveAfter) return;
    const p = activePointers.values().next().value;
    if (p) options.onCarve(p.x, p.y);
  }

  const onPointerMove = (e) => {
    if (!e) return;

    if (onHover && dragMode !== 'carve') {
      if (e.pointerType === 'mouse' && Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
        onHover(e.clientX, e.clientY);
      } else if (e.pointerType && e.pointerType !== 'mouse') {
        onHover(null, null);
      }
    }

    const prev = activePointers.get(e.pointerId);
    if (!prev) return;

    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    const t = nowMs();
    const dt = Math.max(0.004, Math.min(0.05, (t - prev.time) * 0.001));

    prev.x = e.clientX;
    prev.y = e.clientY;
    prev.time = t;
    lastInteractTime = t;

    if (tapCandidate && tapCandidate.id === e.pointerId) {
      if (Math.hypot(e.clientX - tapCandidate.startX, e.clientY - tapCandidate.startY) > TAP_MOVE_PX) {
        tapCandidate.moved = true;
      }
    }

    if (activePointers.size >= 2 || dragMode === 'pinch') {
      const pts = Array.from(activePointers.values());
      if (pts.length >= 2) {
        const p0 = pts[0];
        const p1 = pts[1];
        const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
        const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
        const midX = (p0.x + p1.x) * 0.5;
        const midY = (p0.y + p1.y) * 0.5;

        if (lastPinchDist > 8 && dist > 8) {
          const ratio = lastPinchDist / dist;
          state.targetDist = clamp(state.targetDist * ratio, MIN_DIST, MAX_DIST);
          const turn = angle - lastPinchAngle;
          state.targetYaw -= Math.atan2(Math.sin(turn), Math.cos(turn));
        }

        const midDx = midX - lastPinchMidX;
        const midDy = midY - lastPinchMidY;
        if (Math.abs(midDx) > 0 || Math.abs(midDy) > 0) {
          applyPanDelta(midDx, midDy);
        }

        lastPinchDist = dist;
        lastPinchAngle = angle;
        lastPinchMidX = midX;
        lastPinchMidY = midY;
      }
      return;
    }

    if (dragMode === 'carve') return;
    const usePan = dragMode === 'pan' || e.shiftKey;
    if (usePan) {
      const { dtx, dtz } = applyPanDelta(dx, dy);
      state.velTx = state.velTx * 0.45 + (dtx / dt) * 0.55;
      state.velTz = state.velTz * 0.45 + (dtz / dt) * 0.55;
    } else if (dragMode === 'orbit') {
      const { dYaw, dPitch } = applyOrbitDelta(dx, dy);
      state.velYaw = state.velYaw * 0.45 + (dYaw / dt) * 0.55;
      state.velPitch = state.velPitch * 0.45 + (dPitch / dt) * 0.55;
    }
  };

  const endPointer = (e, allowTap) => {
    if (!e || !activePointers.has(e.pointerId)) return;
    const t = nowMs();
    if (allowTap && dragMode === 'carve' && options.canCarve?.()) {
      options.onCarve(e.clientX, e.clientY);
    }

    if (
      allowTap &&
      onTap &&
      !hadMultiTouch &&
      tapCandidate &&
      tapCandidate.id === e.pointerId &&
      !tapCandidate.moved &&
      t - tapCandidate.time <= TAP_MAX_MS
    ) {
      state.velYaw = 0;
      state.velPitch = 0;
      state.velTx = 0;
      state.velTz = 0;
      onTap(e.clientX, e.clientY);
    }

    if (tapCandidate && tapCandidate.id === e.pointerId) {
      tapCandidate = null;
    }

    activePointers.delete(e.pointerId);

    if (canvas && typeof canvas.releasePointerCapture === 'function') {
      try {
        if (typeof canvas.hasPointerCapture !== 'function' || canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }
    }

    if (activePointers.size === 0) {
      const wasCarving = dragMode === 'carve';
      dragMode = null;
      state.isDragging = false;
      hadMultiTouch = false;
      lastPinchDist = 0;
      if (wasCarving) options.onCarveEnd?.();
      // Clamp release inertia so quick flicks feel lively but controlled
      state.velYaw = clamp(state.velYaw, -5.0, 5.0);
      state.velPitch = clamp(state.velPitch, -3.5, 3.5);
      state.velTx = clamp(state.velTx, -48.0, 48.0);
      state.velTz = clamp(state.velTz, -48.0, 48.0);
    } else if (activePointers.size === 1) {
      // Transition gracefully back from pinch to single-finger orbit without snapping
      const remaining = activePointers.values().next().value;
      remaining.time = t;
      dragMode = 'orbit';
      lastPinchDist = 0;
    }
  };

  const onPointerUp = (e) => endPointer(e, true);
  const onPointerCancel = (e) => {
    if (onHover && (!e || e.pointerType !== 'mouse')) onHover(null, null);
    endPointer(e, false);
  };
  const onPointerLeave = () => {
    if (onHover) onHover(null, null);
  };
  const onBlur = () => {
    const wasCarving = dragMode === 'carve';
    activePointers.clear();
    dragMode = null;
    if (wasCarving) options.onCarveEnd?.();
    dragMode = tapCandidate = null;
    state.isDragging = false;
  };

  const onWheel = (e) => {
    if (!e) return;
    e.preventDefault();
    if (shot) return;
    lastInteractTime = nowMs();

    let delta = e.deltaY;
    if (e.deltaMode === 1) delta *= 24;
    else if (e.deltaMode === 2) delta *= 240;

    // Gentle exponential zoom scaling works well for both mouse wheels and trackpads
    const zoomFactor = Math.exp(clamp(delta, -280, 280) * 0.0014);
    state.targetDist = clamp(state.targetDist * zoomFactor, MIN_DIST, MAX_DIST);
  };

  const onContextMenu = (e) => {
    if (e) e.preventDefault();
  };

  const prevTouchAction = canvas && canvas.style ? canvas.style.touchAction : null;
  if (canvas && canvas.style) {
    canvas.style.touchAction = 'none';
  }

  if (canvas && typeof canvas.addEventListener === 'function') {
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerCancel);
    canvas.addEventListener('lostpointercapture', onPointerCancel);
    window.addEventListener('blur', onBlur);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onContextMenu);
  }

  function reset(isPortrait = false) {
    state.targetYaw = 0.42;
    state.targetPitch = isPortrait ? 0.86 : 0.72;
    state.targetDist = isPortrait ? 118.0 : 96.0;
    state.targetTx = 0.0;
    state.targetTy = BASE_TARGET_Y;
    state.targetTz = 0.0;
    state.velYaw = 0.0;
    state.velPitch = 0.0;
    state.velTx = 0.0;
    state.velTz = 0.0;
  }

  function focusPoint(wx, wz, dist) {
    state.targetTx = clamp(finiteOr(wx, state.targetTx), -PAN_LIMIT, PAN_LIMIT);
    state.targetTz = clamp(finiteOr(wz, state.targetTz), -PAN_LIMIT, PAN_LIMIT);
    state.targetTy = BASE_TARGET_Y;
    if (Number.isFinite(dist)) {
      state.targetDist = clamp(dist, MIN_DIST, MAX_DIST);
    }
    state.velTx = 0.0;
    state.velTz = 0.0;
  }

  function setAutoOrbit(enabled) {
    state.autoOrbit = Boolean(enabled);
  }

  // A short, wall-clock camera move independent of the simulation and normal
  // input damping. Start at the rendered height (including caldera lift).
  let shot = null;
  function beginShot({ wx, wy, wz }, yaw, startedAt) {
    const saved = {
      targetYaw: state.targetYaw, targetPitch: state.targetPitch, targetDist: state.targetDist,
      targetTx: state.targetTx, targetTy: state.targetTy, targetTz: state.targetTz,
      autoOrbit: state.autoOrbit,
    };
    shot = { startedAt, yaw: state.yaw, pitch: state.pitch, dist: state.dist,
      tx: state.tx, ty: targetVec[1], tz: state.tz };
    activePointers.clear();
    tapCandidate = dragMode = null;
    Object.assign(state, {
      targetYaw: yaw, targetPitch: 0.32, targetDist: Math.min(9.2, state.dist),
      targetTx: wx, targetTy: wy, targetTz: wz,
      velYaw: 0, velPitch: 0, velTx: 0, velTz: 0, isDragging: false, autoOrbit: false,
    });
    return saved;
  }

  function endShot(saved) {
    shot = null;
    Object.assign(state, saved, { shake: 0 });
  }

  function update(dtRaw, shakeAmt = 0) {
    const dt = clamp(finiteOr(dtRaw, 1 / 60), 0.0, 0.1);

    if (shot) {
      const elapsedMs = Math.max(0, nowMs() - shot.startedAt);
      const u = clamp(elapsedMs / 950, 0, 1);
      const t = 1 - (1 - u) ** 4 * (1 + 4 * u);
      const driftSec = Math.max(0, (elapsedMs - 300) * 0.001);
      // After the quick dolly arrives, keep a subtle slow-mo orbit & creep-in
      // so the final kill stays alive like a Fortnite Victory Royale slowdown.
      const orbitDrift = driftSec * 0.16;
      const distCreep = clamp((elapsedMs - 850) / 1600, 0, 1) * 2.2;
      state.yaw = shot.yaw + (state.targetYaw - shot.yaw) * t + orbitDrift;
      state.pitch = shot.pitch + (state.targetPitch - shot.pitch) * t;
      state.dist = Math.max(5.5, shot.dist + (state.targetDist - shot.dist) * t - distCreep);
      state.tx = shot.tx + (state.targetTx - shot.tx) * t;
      state.ty = shot.ty + (state.targetTy - shot.ty) * t;
      state.tz = shot.tz + (state.targetTz - shot.tz) * t;
      state.shake = 0.65 * (1 - t);
      state.shakePhase += dt * 42;
      return;
    }

    if (!state.isDragging) {
      // Smooth inertia decay after flick/drag release
      if (Math.abs(state.velYaw) > 1e-4) {
        state.targetYaw += state.velYaw * dt;
        state.velYaw *= Math.exp(-5.8 * dt);
      } else {
        state.velYaw = 0;
      }

      if (Math.abs(state.velPitch) > 1e-4) {
        state.targetPitch = clamp(state.targetPitch + state.velPitch * dt, MIN_PITCH, MAX_PITCH);
        if (state.targetPitch === MIN_PITCH || state.targetPitch === MAX_PITCH) {
          state.velPitch = 0;
        } else {
          state.velPitch *= Math.exp(-6.5 * dt);
        }
      } else {
        state.velPitch = 0;
      }

      if (Math.abs(state.velTx) > 1e-4 || Math.abs(state.velTz) > 1e-4) {
        state.targetTx = clamp(state.targetTx + state.velTx * dt, -PAN_LIMIT, PAN_LIMIT);
        state.targetTz = clamp(state.targetTz + state.velTz * dt, -PAN_LIMIT, PAN_LIMIT);
        const panDecay = Math.exp(-6.2 * dt);
        state.velTx *= panDecay;
        state.velTz *= panDecay;
      } else {
        state.velTx = 0;
        state.velTz = 0;
      }

      // Gentle scenic auto-orbit when idle
      if (state.autoOrbit && nowMs() - lastInteractTime > 300) {
        state.targetYaw += state.autoOrbitSpeed * dt;
      }
    }

    // Clamp targets defensively
    state.targetPitch = clamp(state.targetPitch, MIN_PITCH, MAX_PITCH);
    state.targetDist = clamp(state.targetDist, MIN_DIST, MAX_DIST);
    state.targetTx = clamp(state.targetTx, -PAN_LIMIT, PAN_LIMIT);
    state.targetTz = clamp(state.targetTz, -PAN_LIMIT, PAN_LIMIT);

    // Frame-rate independent exponential smoothing
    const orbitAlpha = dampFactor(11.5, dt);
    const zoomAlpha = dampFactor(10.5, dt);
    const panAlpha = dampFactor(10.0, dt);

    state.yaw += (state.targetYaw - state.yaw) * orbitAlpha;
    state.pitch += (state.targetPitch - state.pitch) * orbitAlpha;
    state.dist += (state.targetDist - state.dist) * zoomAlpha;
    state.tx += (state.targetTx - state.tx) * panAlpha;
    state.ty += (state.targetTy - state.ty) * panAlpha;
    state.tz += (state.targetTz - state.tz) * panAlpha;

    // Screen shake decay
    const incomingShake = Math.max(0, finiteOr(shakeAmt, 0));
    if (incomingShake > state.shake) {
      state.shake = Math.min(2.5, incomingShake);
    } else {
      state.shake *= Math.exp(-8.5 * dt);
      if (state.shake < 1e-4) state.shake = 0;
    }
    if (state.shake > 0) {
      state.shakePhase += dt * 42.0;
    }
  }

  function getMatrices(viewW = 1280, viewH = 720) {
    const safeW = Math.max(1, finiteOr(viewW, 1280));
    const safeH = Math.max(1, finiteOr(viewH, 720));
    const aspect = safeW / safeH;

    const cosP = Math.cos(state.pitch);
    const sinP = Math.sin(state.pitch);
    const sinY = Math.sin(state.yaw);
    const cosY = Math.cos(state.yaw);

    // Lift both eye and target together as the player zooms into the caldera.
    // Fade back to normal ground framing when panning away or zooming out.
    const close = clamp((58 - state.dist) / 36, 0, 1);
    const central = clamp((21 - Math.hypot(state.tx, state.tz)) / 17, 0, 1);
    const lift = (finiteOr(options?.summitY, state.ty) - state.ty)
      * close * close * (3 - 2 * close) * central * central * (3 - 2 * central);
    let tx = state.tx;
    let ty = state.ty + (shot ? 0 : lift);
    let tz = state.tz;

    let ex = tx + state.dist * cosP * sinY;
    let ey = ty + state.dist * sinP;
    let ez = tz + state.dist * cosP * cosY;

    // Keep camera eye above ocean plane when swooping down low
    const floorEyeY = shot ? 5.2 : MIN_EYE_Y;
    if (ey < floorEyeY) {
      ey = floorEyeY;
    }

    // Apply subtle multi-frequency impact shake
    if (state.shake > 0) {
      const amp = state.shake * state.shake * 0.42;
      const p = state.shakePhase;
      const sx = (Math.sin(p * 1.13) + Math.sin(p * 2.71) * 0.45) * amp;
      const sy = (Math.cos(p * 1.37) + Math.sin(p * 3.19) * 0.35) * amp * 0.7;
      const sz = (Math.sin(p * 0.91 + 1.4) + Math.cos(p * 2.23) * 0.4) * amp;
      ex += sx;
      ey += sy;
      ez += sz;
      tx += sx * 0.65;
      ty += sy * 0.65;
      tz += sz * 0.65;
    }

    eyeVec[0] = ex;
    eyeVec[1] = ey;
    eyeVec[2] = ez;
    targetVec[0] = tx;
    targetVec[1] = ty;
    targetVec[2] = tz;

    computeLookAt(viewMat, ex, ey, ez, tx, ty, tz);
    computePerspective(projMat, fovRad, aspect, NEAR_PLANE, FAR_PLANE);
    mulMat4(viewProjMat, projMat, viewMat);
    invertMat4(invViewProjMat, viewProjMat);

    // Camera basis vectors extracted from view matrix rows
    rightVec[0] = viewMat[0];
    rightVec[1] = viewMat[4];
    rightVec[2] = viewMat[8];

    upVec[0] = viewMat[1];
    upVec[1] = viewMat[5];
    upVec[2] = viewMat[9];

    forwardVec[0] = -viewMat[2];
    forwardVec[1] = -viewMat[6];
    forwardVec[2] = -viewMat[10];

    matrices.aspect = aspect;
    return matrices;
  }

  function destroy() {
    if (canvas && typeof canvas.removeEventListener === 'function') {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('lostpointercapture', onPointerCancel);
      window.removeEventListener('blur', onBlur);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
    }
    if (canvas && canvas.style && prevTouchAction !== null) {
      canvas.style.touchAction = prevTouchAction;
    }
    activePointers.clear();
    tapCandidate = null;
    dragMode = null;
    state.isDragging = false;
  }

  return {
    state,
    pollCarve,
    cancelCarve,
    update,
    getMatrices,
    reset,
    beginShot,
    endShot,
    focusPoint,
    setAutoOrbit,
    destroy,
  };
}

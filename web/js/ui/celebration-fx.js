/**
 * Pocket Island 3D — Full-Screen Canvas2D Celebration Engine (#fx-canvas)
 * Renders MASSIVE Top-10 confetti cannons, aerial fireworks, golden shockwaves,
 * and sparkling star showers at 120 FPS with zero external dependencies.
 */

const GOLD_PALETTE = [
  '#fde047', '#facc15', '#fb923c', '#f43f5e',
  '#38bdf8', '#34d399', '#e879f9', '#ffffff',
];

export function createCelebrationFx(canvas) {
  const ctx = canvas ? canvas.getContext('2d') : null;
  const confetti = [];
  const rockets = [];
  const sparks = [];
  const rings = [];
  let flashAlpha = 0;
  let flashColor = '255, 250, 210';
  let goldAura = 0;
  let crimsonVignette = 0;
  let crimsonHolding = false;
  let active = false;
  let waveTimers = [];

  function clearTimers() {
    for (const id of waveTimers) clearTimeout(id);
    waveTimers = [];
  }

  function spawnConfettiBurst(originX, originY, count, spreadAngle, baseAngle, speedMin, speedMax) {
    for (let i = 0; i < count; i++) {
      const ang = baseAngle + (Math.random() - 0.5) * spreadAngle;
      const spd = speedMin + Math.random() * (speedMax - speedMin);
      confetti.push({
        x: originX,
        y: originY,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        w: 6 + Math.random() * 8,
        h: 4 + Math.random() * 6,
        color: GOLD_PALETTE[(Math.random() * GOLD_PALETTE.length) | 0],
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 14,
        tilt: Math.random() * Math.PI * 2,
        vTilt: 6 + Math.random() * 10,
        drag: 0.975 + Math.random() * 0.015,
        life: 0,
        maxLife: 2.8 + Math.random() * 2.2,
        shape: Math.random() < 0.22 ? 1 : 0, // 1 = gleaming star/diamond, 0 = ribbon
      });
    }
  }

  function spawnFireworkExplosion(x, y, count, colorA, colorB) {
    rings.push({
      x,
      y,
      r: 8,
      maxR: 130 + Math.random() * 90,
      color: colorA,
      life: 0,
      maxLife: 0.55,
    });
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.22;
      const spd = 90 + Math.random() * 320;
      sparks.push({
        x,
        y,
        px: x,
        py: y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color: Math.random() < 0.65 ? colorA : colorB,
        size: 2.2 + Math.random() * 3.0,
        life: 0,
        maxLife: 0.85 + Math.random() * 0.75,
        twinkle: Math.random() * 6.28,
      });
    }
  }

  function launchRocket(w, h) {
    const startX = w * (0.14 + Math.random() * 0.72);
    const targetY = h * (0.14 + Math.random() * 0.34);
    const colA = GOLD_PALETTE[(Math.random() * (GOLD_PALETTE.length - 1)) | 0];
    const colB = '#ffffff';
    rockets.push({
      x: startX,
      y: h + 12,
      vx: (Math.random() - 0.5) * 90,
      vy: -(h * (1.05 + Math.random() * 0.35)),
      targetY,
      colorA: colA,
      colorB: colB,
    });
  }

  function launchSlowMoKill(screenX, screenY) {
    if (!canvas || !ctx) return;
    clearTimers();
    const w = canvas.width;
    const h = canvas.height;
    const cx = Number.isFinite(screenX) ? Math.max(w * 0.12, Math.min(w * 0.88, screenX)) : w * 0.5;
    const cy = Number.isFinite(screenY) ? Math.max(h * 0.14, Math.min(h * 0.86, screenY)) : h * 0.48;
    active = true;
    flashColor = '255, 72, 92';
    flashAlpha = 0.72;
    crimsonVignette = 1.0;
    crimsonHolding = true;

    const maxRad = Math.max(w, h) * 0.62;
    rings.push({ x: cx, y: cy, r: 10, maxR: maxRad, color: '#e11d38', life: 0, maxLife: 0.95 });
    rings.push({ x: cx, y: cy, r: 6, maxR: maxRad * 0.58, color: '#ffffff', life: 0, maxLife: 0.62 });

    // Burst of crisp crimson & ember sparks radiating from the final kill point
    const count = 42;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const spd = 110 + Math.random() * 290;
      sparks.push({
        x: cx,
        y: cy,
        px: cx,
        py: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color: i % 4 === 0 ? '#ffffff' : (i % 2 === 0 ? '#ff3b57' : '#e11d38'),
        size: 2.0 + Math.random() * 2.8,
        life: 0,
        maxLife: 0.75 + Math.random() * 0.55,
        twinkle: Math.random() * 6.28,
      });
    }
  }

  function releaseSlowMo() {
    crimsonHolding = false;
  }

  function launchTop10() {
    if (!canvas || !ctx) return;
    clearTimers();
    const w = canvas.width;
    const h = canvas.height;
    active = true;
    crimsonHolding = false;
    flashColor = '255, 250, 210';
    flashAlpha = 0.65;
    goldAura = 1.0;

    // Center golden shockwave sunburst!
    rings.push({ x: w * 0.5, y: h * 0.44, r: 16, maxR: Math.max(w, h) * 0.68, color: '#fde047', life: 0, maxLife: 0.9 });
    rings.push({ x: w * 0.5, y: h * 0.44, r: 8, maxR: Math.max(w, h) * 0.52, color: '#ffffff', life: 0, maxLife: 0.72 });

    // Twin bottom-corner mega confetti cannons + top waterfall burst!
    const spdScale = Math.max(0.85, Math.min(1.5, h / 800));
    spawnConfettiBurst(w * 0.06, h * 0.96, 115, 0.95, -Math.PI * 0.34, 480 * spdScale, 1080 * spdScale);
    spawnConfettiBurst(w * 0.94, h * 0.96, 115, 0.95, -Math.PI * 0.66, 480 * spdScale, 1080 * spdScale);
    spawnConfettiBurst(w * 0.50, h * 0.08, 95, Math.PI * 1.1, Math.PI * 0.5, 120 * spdScale, 420 * spdScale);

    // Immediate celebratory firework volley + 10 staggered rockets!
    spawnFireworkExplosion(w * 0.28, h * 0.30, 58, '#fde047', '#ffffff');
    spawnFireworkExplosion(w * 0.72, h * 0.28, 58, '#38bdf8', '#fde047');

    for (let i = 0; i < 10; i++) {
      waveTimers.push(setTimeout(() => {
        if (!canvas) return;
        launchRocket(canvas.width, canvas.height);
      }, 140 + i * 310));
    }

    // Second mega-cannon salvo at 1.35s!
    waveTimers.push(setTimeout(() => {
      if (!canvas) return;
      const cw = canvas.width;
      const ch = canvas.height;
      const ss = Math.max(0.85, Math.min(1.5, ch / 800));
      goldAura = Math.max(goldAura, 0.8);
      spawnConfettiBurst(cw * 0.10, ch * 0.96, 85, 0.9, -Math.PI * 0.36, 460 * ss, 980 * ss);
      spawnConfettiBurst(cw * 0.90, ch * 0.96, 85, 0.9, -Math.PI * 0.64, 460 * ss, 980 * ss);
      spawnFireworkExplosion(cw * 0.50, ch * 0.24, 72, '#fb923c', '#fde047');
    }, 1350));
  }

  function launchClear() {
    if (!canvas || !ctx) return;
    clearTimers();
    const w = canvas.width;
    const h = canvas.height;
    active = true;
    crimsonHolding = false;
    flashColor = '255, 250, 210';
    flashAlpha = 0.28;
    goldAura = 0.35;
    const ss = Math.max(0.8, Math.min(1.35, h / 800));
    spawnConfettiBurst(w * 0.14, h * 0.96, 48, 0.85, -Math.PI * 0.38, 420 * ss, 860 * ss);
    spawnConfettiBurst(w * 0.86, h * 0.96, 48, 0.85, -Math.PI * 0.62, 420 * ss, 860 * ss);
    spawnFireworkExplosion(w * 0.5, h * 0.32, 42, '#fde047', '#38bdf8');
  }

  function stop() {
    clearTimers();
    confetti.length = 0;
    rockets.length = 0;
    sparks.length = 0;
    rings.length = 0;
    flashAlpha = 0;
    goldAura = 0;
    crimsonVignette = 0;
    crimsonHolding = false;
    active = false;
    if (ctx && canvas) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  function updateAndRender(dt) {
    if (!ctx || !canvas) return;
    if (!active && confetti.length === 0 && rockets.length === 0 && sparks.length === 0 && rings.length === 0 && flashAlpha <= 0.002 && goldAura <= 0.002 && crimsonVignette <= 0.002) {
      return;
    }

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // 1. Slow-mo crimson vignette, golden aura & impact flash
    if (crimsonVignette > 0.004) {
      if (!crimsonHolding) {
        crimsonVignette = Math.max(0, crimsonVignette - dt * 1.9);
      }
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.48, Math.min(w, h) * 0.20, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
      grad.addColorStop(0, 'rgba(10, 4, 6, 0)');
      grad.addColorStop(0.68, `rgba(110, 10, 24, ${(crimsonVignette * 0.24).toFixed(3)})`);
      grad.addColorStop(1, `rgba(12, 3, 6, ${(crimsonVignette * 0.68).toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }
    if (goldAura > 0.004) {
      goldAura = Math.max(0, goldAura - dt * 0.22);
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.22, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
      grad.addColorStop(0, 'rgba(253, 224, 71, 0)');
      grad.addColorStop(1, `rgba(250, 204, 21, ${(goldAura * 0.26).toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }
    if (flashAlpha > 0.004) {
      flashAlpha = Math.max(0, flashAlpha - dt * 1.85);
      ctx.fillStyle = `rgba(${flashColor}, ${(flashAlpha * 0.42).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }

    // 2. Expanding golden shockwave rings
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.life += dt;
      if (r.life >= r.maxLife) {
        rings.splice(i, 1);
        continue;
      }
      const p = r.life / r.maxLife;
      const ease = 1 - Math.pow(1 - p, 3);
      const rad = r.r + (r.maxR - r.r) * ease;
      ctx.save();
      ctx.globalAlpha = (1 - p) * 0.75;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = Math.max(2, (1 - p) * 14);
      ctx.beginPath();
      ctx.arc(r.x, r.y, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Rising firework rockets
    for (let i = rockets.length - 1; i >= 0; i--) {
      const rk = rockets[i];
      rk.x += rk.vx * dt;
      rk.y += rk.vy * dt;
      rk.vy += 420 * dt;
      ctx.save();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(rk.x, rk.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      if (rk.y <= rk.targetY || rk.vy >= -40) {
        spawnFireworkExplosion(rk.x, rk.y, 54, rk.colorA, rk.colorB);
        rockets.splice(i, 1);
      }
    }

    // 4. Firework spark trails (additive glow!)
    if (sparks.length > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.life += dt;
        if (s.life >= s.maxLife) {
          sparks.splice(i, 1);
          continue;
        }
        s.px = s.x;
        s.py = s.y;
        s.vx *= 0.965;
        s.vy = s.vy * 0.965 + 240 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        const a = (1 - s.life / s.maxLife) * (0.65 + 0.35 * Math.sin(s.life * 28 + s.twinkle));
        ctx.globalAlpha = Math.max(0, a);
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.size;
        ctx.beginPath();
        ctx.moveTo(s.px, s.py);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 5. Tumbling 3D-fluttering confetti ribbons & stars
    for (let i = confetti.length - 1; i >= 0; i--) {
      const c = confetti[i];
      c.life += dt;
      if (c.life >= c.maxLife || c.y > h + 40) {
        confetti.splice(i, 1);
        continue;
      }
      c.vx *= c.drag;
      c.vy = c.vy * c.drag + 460 * dt;
      c.x += (c.vx + Math.sin(c.tilt) * 48) * dt;
      c.y += c.vy * dt;
      c.rot += c.vRot * dt;
      c.tilt += c.vTilt * dt;

      const fade = c.life > c.maxLife - 0.7 ? Math.max(0, (c.maxLife - c.life) / 0.7) : 1;
      const scaleY = Math.cos(c.tilt);
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.scale(1, Math.abs(scaleY) < 0.15 ? 0.15 : scaleY);
      ctx.fillStyle = c.color;
      if (c.shape === 1) {
        // 4-point gleaming star
        const r = c.w * 0.75;
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.lineTo(r * 0.32, -r * 0.32);
        ctx.lineTo(r, 0);
        ctx.lineTo(r * 0.32, r * 0.32);
        ctx.lineTo(0, r);
        ctx.lineTo(-r * 0.32, r * 0.32);
        ctx.lineTo(-r, 0);
        ctx.lineTo(-r * 0.32, -r * 0.32);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillRect(-c.w * 0.5, -c.h * 0.5, c.w, c.h);
      }
      ctx.restore();
    }

    if (confetti.length === 0 && rockets.length === 0 && sparks.length === 0 && rings.length === 0 && flashAlpha <= 0.004 && goldAura <= 0.004 && crimsonVignette <= 0.004 && waveTimers.length === 0) {
      active = false;
      ctx.clearRect(0, 0, w, h);
    }
  }

  return { launchSlowMoKill, releaseSlowMo, launchTop10, launchClear, stop, updateAndRender };
}

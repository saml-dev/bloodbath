// All times are on the audio clock. Only the slow-changing island ambience
// and percussion sequencer need the simulation tick.
export function createBattleAudio() {
  const host = globalThis.window;
  const Audio = host?.AudioContext || host?.webkitAudioContext;
  const gestures = ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'keydown', 'click'];
  const SILENT_WAV = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
  const sources = new Set();
  const stealable = [];
  const random = Math.random;
  let enabled = false;
  let ctx, limiter, bus, noise, bassWave, unlockEl, iosSessionUnlocked = false, listening = false, resuming = false;
  let wind, fire, holeBuildup = null, nextSnap = 0, nextBeat = 0, step = 0, rave = false;
  let living = -1, drowned = 0, burned = 0, direct = 0;

  function listen(on) {
    if (!Audio || on === listening) return;
    listening = on;
    for (const event of gestures) {
      if (on) host.addEventListener(event, unlock, { capture: true, passive: true });
      else host.removeEventListener(event, unlock, true);
    }
  }

  function syncState() {
    resuming = false;
    if (ctx && (ctx.state === 'interrupted' || ctx.state === 'suspended')) {
      iosSessionUnlocked = false;
    }
    listen(enabled && (ctx?.state !== 'running' || !iosSessionUnlocked));
  }

  function unlockIosPlayback() {
    if (iosSessionUnlocked) return;
    try {
      // iOS 17+ Safari: switch audio session from 'ambient' (muted by Silent switch) to 'playback'
      if (host?.navigator?.audioSession) {
        host.navigator.audioSession.type = 'playback';
      }
    } catch {}
    try {
      // Fallback for iOS Safari versions without navigator.audioSession: play a 1-sample silent WAV
      // inside a user gesture so iOS activates the media playback channel.
      if (!unlockEl && typeof document !== 'undefined') {
        unlockEl = document.createElement('audio');
        unlockEl.setAttribute('playsinline', '');
        unlockEl.setAttribute('webkit-playsinline', '');
        unlockEl.preload = 'auto';
        unlockEl.src = SILENT_WAV;
      }
      if (unlockEl) {
        const p = unlockEl.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            iosSessionUnlocked = true;
            if (ctx?.state === 'running') listen(false);
          }, () => {});
        } else {
          iosSessionUnlocked = true;
        }
      }
    } catch {}
  }

  function unlock() {
    if (!enabled || !Audio) return;
    unlockIosPlayback();
    if (ctx?.state === 'running') {
      if (iosSessionUnlocked) listen(false);
      return;
    }
    try {
      if (!ctx || ctx.state === 'closed') {
        try {
          ctx = new Audio({ latencyHint: 'interactive' });
        } catch {
          ctx = new Audio();
        }
        ctx.onstatechange = syncState;
        limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -8;
        limiter.knee.value = 10;
        limiter.ratio.value = 6;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.15;
        // Simultaneous casts can outrun the compressor's attack. Keep
        // ordinary hits linear and round off only the loudest peaks.
        const headroom = ctx.createGain();
        headroom.gain.value = 0.25;
        const safety = ctx.createWaveShaper();
        const curve = new Float32Array(513);
        for (let i = 0; i < curve.length; i++) {
          const x = (i - 256) / 64; // Restore the gain across the full ±4 range.
          const excess = Math.abs(x) - 0.7;
          curve[i] = excess <= 0 ? x : Math.sign(x) * (0.7 + 0.27 * Math.tanh(excess / 0.27));
        }
        safety.curve = curve;
        limiter.connect(headroom);
        headroom.connect(safety);
        safety.connect(ctx.destination);
        // A few soft harmonics keep the weight of a hit audible on phone speakers.
        bassWave = ctx.createPeriodicWave(
          new Float32Array(6), new Float32Array([0, 1, 0.38, 0.24, 0.13, 0.07]),
        );
        // Share a short noise table. Each burst reads a different slice.
        noise = ctx.createBuffer(1, 65536, ctx.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = random() * 2 - 1;
      }
      // Keep both calls in the gesture handler for mobile Safari.
      resuming = true;
      ctx.resume().then(syncState, syncState);
      const silent = ctx.createBufferSource();
      silent.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      silent.connect(ctx.destination);
      silent.start();
      if (ctx.state === 'running' && iosSessionUnlocked) listen(false);
    } catch {
      // A blocked context can be retried on the next eligible gesture.
      resuming = false;
      listen(enabled);
    }
  }

  function output() {
    if (!bus) {
      bus = ctx.createGain();
      bus.connect(limiter);
    }
    return bus;
  }

  function stopHoleBuildup(t) {
    if (!holeBuildup) return;
    const prev = holeBuildup;
    holeBuildup = null;
    try {
      prev.gain.gain.setTargetAtTime(0, t, 0.008);
      for (const s of prev.sources) {
        try { s.stop(t + 0.045); } catch {}
      }
    } catch {}
  }

  // Retire the whole mix, including hits scheduled in the future. A fast
  // unmute or reset gets a fresh bus and can't bring back a previous tail.
  function fadeOut() {
    wind = fire = null;
    holeBuildup = null;
    nextBeat = nextSnap = step = 0;
    stealable.length = 0;
    if (!bus) return;
    const now = ctx.currentTime;
    try { bus.gain.setTargetAtTime(0, now, 0.005); } catch {}
    for (const source of sources) {
      try { source.stop(now + 0.04); } catch {}
    }
    sources.clear();
    bus = null;
  }

  function setEnabled(value, fromGesture = true) {
    enabled = Boolean(value);
    if (!enabled) fadeOut();
    listen(enabled && (ctx?.state !== 'running' || !iosSessionUnlocked));
    const canUnlockNow = fromGesture && (host?.navigator?.userActivation?.isActive ?? true);
    if (enabled && canUnlockNow) unlock();
  }

  function ended(event) {
    const target = event.target;
    sources.delete(target);
    const idx = stealable.indexOf(target);
    if (idx !== -1) stealable.splice(idx, 1);
  }

  function evictStealable(t, maxEvict = 3) {
    let evicted = 0;
    while (evicted < maxEvict && stealable.length > 0) {
      const victim = stealable.shift();
      if (!sources.has(victim)) continue;
      sources.delete(victim);
      try { victim.stop(t); } catch {}
      evicted++;
    }
    return evicted;
  }

  function start(source, time, duration, isStealable = false) {
    sources.add(source);
    if (isStealable) {
      stealable.push(source);
      if (stealable.length > 32) stealable.shift();
    }
    source.onended = ended;
    if (source.buffer) source.start(time, random() * noise.duration);
    else source.start(time);
    if (duration) source.stop(time + duration);
  }

  function envelope(node, time, duration, peak, attack, dest) {
    const volume = ctx.createGain();
    const gain = volume.gain;
    gain.setValueAtTime(0, time);
    gain.linearRampToValueAtTime(peak, time + attack);
    // Let the body ring before damping the tail.
    gain.exponentialRampToValueAtTime(peak * 0.28, time + attack + (duration - attack) * 0.36);
    gain.exponentialRampToValueAtTime(peak * 0.001, time + duration - 0.004);
    gain.linearRampToValueAtTime(0, time + duration);
    node.connect(volume);
    volume.connect(dest || output());
  }

  // The initial transient settles in a few milliseconds. Only a small
  // change in pitch follows as the skin or impact loses tension.
  function strike(t, hz, length, level, attack = 0.004) {
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(bassWave);
    osc.frequency.setValueAtTime(hz * 1.55, t);
    osc.frequency.exponentialRampToValueAtTime(hz, t + 0.026);
    osc.frequency.exponentialRampToValueAtTime(hz * 0.92, t + length);
    envelope(osc, t, length, level, attack);
    start(osc, t, length);
  }

  function filteredNoise(hz, q, type) {
    const source = ctx.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    // Keep the noise energy per Hz consistent on high sample-rate outputs.
    source.playbackRate.value = 44100 / ctx.sampleRate;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.value = hz;
    source.connect(filter);
    return { source, filter };
  }

  function rush(t, from, to, length, level, attack = 0.004, q = 0.8, type = 'bandpass', dest, isStealable = false) {
    const { source, filter } = filteredNoise(from, q, type);
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + attack + (length - attack) * 0.4);
    envelope(filter, t, length, level, attack, dest);
    start(source, t, length, isStealable);
    return source;
  }

  function chime(t, hz, length, level, type = 'sine', attack = 0.002) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(hz, t);
    osc.frequency.exponentialRampToValueAtTime(hz * 0.992, t + length);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 6.5;
    filter.frequency.value = hz;
    osc.connect(filter);
    envelope(filter, t, length, level, attack);
    start(osc, t, length);
  }

  // Check the budget once per gesture so a layered hit keeps all its parts.
  // Evict oldest stealable ambient/loss voices so direct player casts aren't dropped.
  function cue(spacing, render, limit = 32, canSteal = true) {
    let last = -Infinity;
    return (variant) => {
      if (!enabled) return;
      if (!ctx || ctx.state !== 'running') unlock();
      // The first cast can occur in the same event that called resume().
      if (!ctx || (ctx.state !== 'running' && !resuming)) return;
      const t = ctx.currentTime;
      if (t - last < spacing) return;
      if (sources.size >= limit) {
        if (!canSteal || !evictStealable(t, 3) || sources.size >= limit) return;
      }
      last = t;
      render(t, 0.95 + random() * 0.1, variant);
    };
  }

  function boom(t, p, level) {
    strike(t, 53 * p, 0.82, level);
    rush(t, 860 * p, 180, 0.31, level * 1.9, 0.003, 0, 'lowpass');
    rush(t + 0.018, 132 * p, 68, 1.12, level * 3.5, 0.055, 0.75);
  }

  function thunder(t, p, scale = 1) {
    // A split crack, then two overlapping rolls at different distances.
    rush(t, 3300 * p, 840, 0.095, 0.34 * scale, 0.001);
    rush(t + 0.029, 1560, 330, 0.26, 0.54 * scale, 0.002, 0.65);
    strike(t + 0.036, 67 * p, 0.56, 0.32 * scale);
    rush(t + 0.05, 240 * p, 89, 1.04, 1.65 * scale, 0.03, 0.7);
    rush(t + 0.19, 118, 61, 1.16, 1.34 * scale, 0.12, 0.85);
  }

  function fracture(t, p, scale = 1) {
    rush(t, 1850 * p, 620, 0.095, 0.37 * scale, 0.002);
    rush(t + 0.027, 3800 * p, 1900, 0.14, 0.22 * scale, 0.002, 2.6);
    rush(t + 0.076, 1150 * p, 910, 0.23, 0.4 * scale, 0.003, 4);
  }

  function spin(t, p, scale = 1) {
    rush(t, 130, 245 * p, 0.92, 1.64 * scale, 0.18, 2, 'lowpass');
    rush(t + 0.13, 490 * p, 148, 0.97, 0.56 * scale, 0.16, 1.3);
  }

  function drum(t, hz, level, isStealable = false) {
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(bassWave);
    osc.frequency.setValueAtTime(hz * 1.55, t);
    osc.frequency.exponentialRampToValueAtTime(hz, t + 0.026);
    osc.frequency.exponentialRampToValueAtTime(hz * 0.92, t + 0.38);
    envelope(osc, t, 0.38, level, 0.004);
    start(osc, t, 0.38, isStealable);
    rush(t, 760, 270, 0.09, level * 1.45, 0.003, 0.8, 'bandpass', undefined, isStealable);
  }

  // Routine single-cast gains pulled back ~25-30% for dynamic headroom against flagship combos
  const playMeteorLaunch = cue(0.06, (t, p) => {
    // Crest just before contact, leaving space for the impact.
    rush(t, 235 * p, 95, 0.46, 0.90, 0.225, 0.78);
    rush(t, 1220 * p, 340, 0.35, 0.26, 0.17);
  });
  const playMeteorImpact = cue(0.05, (t, p) => {
    boom(t, p, 0.34);
    rush(t + 0.065, 1240 * p, 390, 0.39, 0.20, 0.012);
  });
  const playLightning = cue(0.055, (t, p) => thunder(t, p, 0.72));
  const playFreeze = cue(0.09, (t, p) => {
    rush(t, 380, 1240, 0.52, 0.22, 0.11, 1.4);
    rush(t, 194 * p, 110, 0.68, 0.86, 0.08, 1.6);
    fracture(t + 0.115, p, 0.72);
    // Crisp crystalline glass chimes
    chime(t + 0.035, 2480 * p, 0.28, 0.08, 'sine');
    chime(t + 0.08, 3720 * p, 0.24, 0.06, 'triangle');
    chime(t + 0.135, 4960 * p, 0.20, 0.045, 'sine');
  });
  const playVortex = cue(0.13, (t, p) => {
    spin(t, p, 0.72);
    rush(t + 0.31, 94 * p, 67, 0.98, 0.98, 0.16);
  });
  const playFirestorm = cue(0.09, (t, p) => {
    strike(t, 78 * p, 0.45, 0.18);
    rush(t, 270, 990 * p, 0.48, 0.42, 0.075);
    rush(t + 0.045, 455, 142, 1.02, 0.92, 0.09, 0, 'lowpass');
  });
  function pressure(t, from, to, length, level, attack, dest) {
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(bassWave);
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + length);
    envelope(osc, t, length, level, attack, dest);
    start(osc, t, length);
    return osc;
  }
  const playBlackHole = cue(0.2, (t, p) => {
    stopHoleBuildup(t);
    const hg = ctx.createGain();
    hg.gain.setValueAtTime(1, t);
    hg.connect(output());
    const hs = [
      pressure(t, 104 * p, 31, 1.6, 0.26, 0.078, hg),
      pressure(t, 36, 63 * p, 2.57, 0.17, 1.44, hg),
      rush(t, 860, 74, 1.12, 0.62, 0.094, 1.6, 'bandpass', hg),
      rush(t + 0.28, 97, 620, 2.27, 0.50, 1.91, 2.1, 'bandpass', hg),
    ];
    holeBuildup = { gain: hg, sources: hs };
  });
  const playBlackHoleImplodeCue = cue(0.2, (t, p, supercharged) => {
    stopHoleBuildup(t);
    rush(t, 240, 3300, 0.108, 0.43, 0.068, 2.8);
    boom(t + 0.088, 0.83 * p, supercharged ? 0.73 : 0.54);
    pressure(t + 0.093, 79 * p, 24, 1.1, 0.31, 0.007);
    if (supercharged) rush(t + 0.12, 1800, 160, 0.84, 0.54, 0.02);
  }, 52);
  const playBlackHoleImplode = (supercharged) => {
    if (ctx) stopHoleBuildup(ctx.currentTime);
    playBlackHoleImplodeCue(supercharged);
  };
  const playDeathRay = cue(0.1, (t, p) => {
    pressure(t, 137 * p, 39, 0.34, 0.24, 0.006);
    rush(t, 4300, 980, 0.13, 0.13, 0.002, 1.3);
    rush(t, 320, 92, 0.46, 0.74, 0.01, 0.8);
    rush(t + 0.05, 930, 2650 * p, 0.24, 0.12, 0.073, 2.2);
  });
  const playPrismRefract = cue(0.32, (t, p) => {
    strike(t, 49 * p, 0.7, 0.42);
    pressure(t, 74 * p, 69 * p, 0.73, 0.19, 0.02);
    fracture(t, p);
    for (const ratio of [1, 1.503, 2.02]) {
      rush(t + 0.018, 730 * ratio * p, 1260 * ratio, 0.73, 0.29, 0.048, 12);
    }
    // Prismatic crystalline sheen harmonics
    chime(t + 0.02, 2093 * p, 0.42, 0.095, 'sine');
    chime(t + 0.065, 3136 * p, 0.36, 0.08, 'triangle');
    chime(t + 0.12, 4698 * p, 0.30, 0.065, 'sine');
  }, 48);
  const playGravityLensCue = cue(0.28, (t, p) => {
    stopHoleBuildup(t);
    pressure(t, 42, 147, 0.19, 0.48, 0.1);
    rush(t, 180, 2400, 0.19, 0.61, 0.09, 1.7);
    boom(t + 0.127, 0.77 * p, 0.81);
    rush(t + 0.16, 2900, 91, 0.81, 0.53, 0.014);
    strike(t + 0.24, 58 * p, 1.52, 0.39, 0.036);
    rush(t + 0.24, 140, 45, 1.85, 1.56, 0.19);
  }, 56);
  const playGravityLens = () => {
    if (ctx) stopHoleBuildup(ctx.currentTime);
    playGravityLensCue();
  };
  const playTikiParty = cue(0.12, (t, p) => {
    drum(t, 87 * p, 0.18);
    drum(t + 0.105, 124 * p, 0.10);
    drum(t + 0.27, 65 * p, 0.21);
  });

  const playFirenado = cue(0.18, (t, p) => {
    spin(t, p);
    boom(t + 0.16, 1.15 * p, 0.34);
    rush(t + 0.22, 360, 1470, 0.73, 0.44, 0.16);
  }, 44);
  const playThundernado = cue(0.18, (t, p) => {
    spin(t, p);
    thunder(t + 0.095, p, 0.96);
  }, 44);
  const playBlizzardnado = cue(0.18, (t, p) => {
    spin(t, p);
    rush(t + 0.06, 1460, 530, 0.94, 0.37, 0.18, 1.7);
    fracture(t + 0.24, p);
  }, 44);
  const playVolcanoEruption = cue(0.42, (t, p) => {
    rush(t, 87, 270, 1.65, 1.8, 0.31, 0.8);
    boom(t + 0.105, 0.88 * p, 0.48);
    strike(t + 0.36, 63 * p, 0.75, 0.33);
    rush(t + 0.31, 590, 90, 1.71, 1.16, 0.11, 0, 'lowpass');
  }, 48);
  const playIceShatter = cue(0.085, (t, p) => {
    strike(t, 92 * p, 0.39, 0.19);
    fracture(t, p, 0.88);
    rush(t + 0.1, 2450, 920, 0.45, 0.18, 0.04, 1.7);
    // Sharp glassy shatter chimes
    chime(t + 0.01, 2860 * p, 0.22, 0.09, 'triangle');
    chime(t + 0.045, 4180 * p, 0.18, 0.07, 'sine');
    chime(t + 0.09, 5580 * p, 0.15, 0.05, 'sine');
  }, 44);
  const playRaveDrop = cue(0.22, (t, p) => {
    rush(t, 640, 150, 0.28, 0.56, 0.09);
    boom(t + 0.105, 0.94 * p, 0.38);
    drum(t + 0.34, 73, 0.19);
  }, 44);
  const playSteamQuench = cue(0.1, (t, p) => {
    rush(t, 310 * p, 116, 0.64, 0.92, 0.021, 0.8);
    rush(t, 2000, 740, 0.88, 0.22, 0.058, 0.65);
    rush(t + 0.094, 3600, 1800, 0.6, 0.09, 0.11);
  }, 44);

  const playSelectPower = cue(0.038, (t, p) => {
    strike(t, 155 * p, 0.107, 0.09, 0.002);
    rush(t, 930, 530, 0.046, 0.12, 0.002);
  }, 44);

  function clear() {
    fadeOut();
    living = -1;
  }

  function playReset() {
    clear();
    resetSound();
  }
  const resetSound = cue(0.08, t => {
    rush(t, 550, 120, 0.62, 0.53, 0.088);
    strike(t + 0.09, 85, 0.49, 0.16, 0.013);
  });

  function playFinalKillSlowMo() {
    fadeOut();
    living = -1;
    finalKillSlowMoSound();
  }
  const finalKillSlowMoSound = cue(0.5, t => {
    // Deep cinematic sub-drop + descending filtered rush for the final-kill slow-mo beat.
    boom(t, 1.55, 0.78);
    drum(t, 64, 0.48);
    rush(t, 560, 68, 1.18, 0.64, 0.016);
    strike(t + 0.02, 55, 1.35, 0.24, 0.045);
  }, Infinity, false);

  const playFinalBloodBurst = cue(0.4, (t, p) => {
    // Visceral wet low-end arterial burst + sub thump for the 3D blood crown eruption.
    strike(t, 44 * p, 0.92, 0.72, 0.003);
    pressure(t, 92 * p, 29, 0.56, 0.52, 0.005);
    rush(t, 520 * p, 118, 0.34, 1.35, 0.004, 0.75, 'lowpass');
    rush(t + 0.014, 980 * p, 260, 0.26, 0.78, 0.006, 2.4, 'bandpass');
    rush(t + 0.048, 1620 * p, 410, 0.29, 0.54, 0.014, 3.2, 'bandpass');
    rush(t + 0.11, 2150 * p, 620, 0.24, 0.34, 0.018, 2.8, 'bandpass');
    rush(t + 0.18, 340 * p, 110, 0.48, 0.62, 0.03, 1.2, 'lowpass');
  }, Infinity, false);

  const playTitleSlam = cue(0.4, (t, p) => {
    // Cinematic deep anvil/sub slam with dark metallic tail when ANNIHILATED slams on screen.
    boom(t, 0.78 * p, 0.82);
    pressure(t, 82 * p, 28, 1.45, 0.58, 0.004);
    drum(t, 58 * p, 0.52);
    for (const [hz, len, amp, kind] of [
      [318, 1.35, 0.16, 'triangle'],
      [477, 1.15, 0.12, 'sawtooth'],
      [762, 0.92, 0.09, 'triangle'],
      [1190, 0.65, 0.06, 'sine'],
    ]) {
      const osc = ctx.createOscillator();
      osc.type = kind;
      osc.frequency.setValueAtTime(hz * p, t);
      osc.frequency.exponentialRampToValueAtTime(hz * p * 0.96, t + len);
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 5.5;
      filter.frequency.setValueAtTime(hz * p * 1.4, t);
      filter.frequency.exponentialRampToValueAtTime(hz * p * 0.72, t + len);
      osc.connect(filter);
      envelope(filter, t, len, amp, 0.002);
      start(osc, t, len);
    }
    rush(t + 0.008, 2800 * p, 340, 1.15, 0.28, 0.004, 1.8, 'bandpass');
  }, Infinity, false);

  function finish(record) {
    return cue(0.6, t => {
      fadeOut();
      // A low drum cadence with a broad, slowly blooming resonance.
      drum(t, 85, 0.26);
      if (record) {
        drum(t + 0.14, 118, 0.16);
        drum(t + 0.225, 93, 0.19);
      }
      const end = t + (record ? 0.42 : 0.26);
      rush(t, 320, 790, 1.48, 0.38, end - t);
      boom(end, 1.04, 0.36);
      strike(end, 82.5, 1.58, 0.16, 0.092);
      if (record) strike(end, 137.5, 1.86, 0.11, 0.16);
    }, Infinity);
  }
  const playVictory = finish(false);
  const playTop10Celebration = finish(true);

  // One loop per active element regardless of tile or tornado count.
  function ambience(layer, t, count, isWind) {
    if (!count) {
      if (layer) {
        try { layer.gain.setTargetAtTime(0, t, 0.026); } catch {}
        try { layer.source.stop(t + 0.18); } catch {}
      }
      return null;
    }
    if (!layer) {
      const { source, filter } = filteredNoise(isWind ? 160 : 350, isWind ? 1.2 : 0, isWind ? 'bandpass' : 'lowpass');
      const volume = ctx.createGain();
      volume.gain.value = 0;
      filter.connect(volume);
      volume.connect(output());
      source.playbackRate.value *= isWind ? 0.69 : 0.87;
      start(source, t);
      layer = { source, gain: volume.gain, frequency: filter.frequency };
    }
    const strength = Math.min(1, Math.sqrt(count / (isWind ? 5 : 190)));
    const hz = isWind ? 145 + strength * 135 + 52 * Math.sin(t * 2.8) : 310 + strength * 430;
    layer.frequency.setTargetAtTime(hz, t, 0.1);
    layer.gain.setTargetAtTime(0.085 + strength * 0.19, t, 0.08);
    return layer;
  }

  function party(t, count, electric) {
    if (!count && !electric) {
      nextBeat = step = 0;
      return;
    }
    // Look ahead one update. Drop missed beats after backgrounding.
    const interval = electric ? 0.235 : 0.31;
    if (!nextBeat || nextBeat < t || rave !== electric) {
      nextBeat = t;
      step = 0;
      rave = electric;
    }
    if (nextBeat > t + 0.09) return;
    if (sources.size < 26) {
      const level = 0.105 + Math.min(4, count) * 0.014;
      if (electric) {
        if (step % 2 === 0) drum(nextBeat, 54, level * 1.65, true);
        else if (step === 3 || step === 7) drum(nextBeat, 102, level * 0.78, true);
        else rush(nextBeat, 2100, 1040, 0.092, 0.12, 0.007, 0.8, 'bandpass', undefined, true);
      } else if (step === 0 || step === 3 || step === 4 || step === 6) {
        drum(nextBeat, step % 4 === 0 ? 75 : 117, level, true);
      } else {
        rush(nextBeat, 1450, 810, 0.12, 0.11, 0.013, 0.8, 'bandpass', undefined, true);
      }
    }
    nextBeat += interval;
    step = (step + 1) % 8;
  }

  // A single accent for each kind of loss per tick, even for mass kills.
  function losses(t, water, heat, hit) {
    if (sources.size >= 23) return;
    if (water > 0) {
      rush(t, 410 + random() * 180, 142, 0.23, Math.min(0.46, 0.15 + water * 0.009), 0.022, 0.8, 'bandpass', undefined, true);
      if (water > 15) rush(t + 0.018, 1430, 690, 0.28, 0.14, 0.046, 0.8, 'bandpass', undefined, true);
    }
    if (heat > 0) rush(t + 0.016, 1540, 480, 0.15, Math.min(0.22, 0.07 + heat * 0.004), 0.004, 0.8, 'bandpass', undefined, true);
    if (hit > 0) rush(t, 290 + random() * 105, 130, 0.145, Math.min(0.57, 0.18 + hit * 0.008), 0.004, 0.8, 'bandpass', undefined, true);
  }

  function update(meta) {
    const remaining = meta[3];
    const water = meta[13], heat = meta[14], hit = meta[15];
    if (enabled && ctx?.state === 'running') {
      const t = ctx.currentTime;
      if (living >= 0 && remaining < living) {
        losses(t, water - drowned, heat - burned, hit - direct);
      }
      wind = ambience(wind, t, remaining ? meta[20] : 0, true);
      fire = ambience(fire, t, remaining ? meta[17] : 0, false);
      if (fire && t >= nextSnap && sources.size < 23) {
        rush(t, 910 + random() * 1850, 420, 0.072, 0.11, 0.002, 0.8, 'bandpass', undefined, true);
        nextSnap = t + 0.07 + random() * 0.22;
      }
      const parties = remaining ? meta[8] : 0;
      party(t, parties & 0xfff, Boolean(parties & 0x1000));
    }
    // Copy scalars even while muted. The simulation reuses its typed array.
    living = remaining;
    drowned = water;
    burned = heat;
    direct = hit;
  }

  return {
    isEnabled: () => enabled, setEnabled, update, clear,
    playMeteorLaunch, playMeteorImpact, playLightning, playFreeze, playVortex,
    playBlackHole, playBlackHoleImplode, playDeathRay, playPrismRefract, playGravityLens,
    playFirestorm, playTikiParty, playReset, playFirenado, playThundernado,
    playBlizzardnado, playVolcanoEruption, playIceShatter, playRaveDrop,
    playSteamQuench, playFinalKillSlowMo, playFinalBloodBurst, playTitleSlam,
    playVictory, playTop10Celebration, playSelectPower,
  };
}

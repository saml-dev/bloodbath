// All times are on the audio clock. Only the slow-changing island ambience
// and percussion sequencer need the simulation tick.
export function createBattleAudio() {
  const host = globalThis.window;
  const Audio = host?.AudioContext || host?.webkitAudioContext;
  const gestures = ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'keydown', 'click'];
  const SILENT_WAV = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
  const sources = new Set();
  const random = Math.random;
  let enabled = false;
  let ctx, limiter, bus, noise, bassWave, unlockEl, iosSessionUnlocked = false, listening = false, resuming = false;
  let wind, fire, nextSnap = 0, nextBeat = 0, step = 0, rave = false;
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
    listen(enabled && ctx.state !== 'running');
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
          p.then(() => { iosSessionUnlocked = true; }, () => {});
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
        limiter.threshold.value = -12;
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
      if (ctx.state === 'running') listen(false);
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

  // Retire the whole mix, including hits scheduled in the future. A fast
  // unmute or reset gets a fresh bus and can't bring back a previous tail.
  function fadeOut() {
    wind = fire = null;
    nextBeat = nextSnap = step = 0;
    if (!bus) return;
    const now = ctx.currentTime;
    bus.gain.setTargetAtTime(0, now, 0.005);
    for (const source of sources) source.stop(now + 0.04);
    sources.clear();
    bus = null;
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    if (!enabled) fadeOut();
    listen(enabled && (ctx?.state !== 'running' || !iosSessionUnlocked));
    if (enabled) unlock();
  }

  function ended(event) {
    sources.delete(event.target);
  }

  function start(source, time, duration) {
    sources.add(source);
    source.onended = ended;
    if (source.buffer) source.start(time, random() * noise.duration);
    else source.start(time);
    if (duration) source.stop(time + duration);
  }

  function envelope(node, time, duration, peak, attack) {
    const volume = ctx.createGain();
    const gain = volume.gain;
    gain.setValueAtTime(0, time);
    gain.linearRampToValueAtTime(peak, time + attack);
    // Let the body ring before damping the tail.
    gain.exponentialRampToValueAtTime(peak * 0.28, time + attack + (duration - attack) * 0.36);
    gain.exponentialRampToValueAtTime(peak * 0.001, time + duration - 0.004);
    gain.linearRampToValueAtTime(0, time + duration);
    node.connect(volume);
    volume.connect(output());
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

  function rush(t, from, to, length, level, attack = 0.004, q = 0.8, type = 'bandpass') {
    const { source, filter } = filteredNoise(from, q, type);
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + attack + (length - attack) * 0.4);
    envelope(filter, t, length, level, attack);
    start(source, t, length);
  }

  // Check the budget once per gesture so a layered hit keeps all its parts.
  // Reserve room above the normal limit for combos and finish flourishes.
  function cue(spacing, render, limit = 32) {
    let last = -Infinity;
    return () => {
      if (!enabled) return;
      if (!ctx || ctx.state !== 'running') unlock();
      // The first cast can occur in the same event that called resume().
      if (!ctx || (ctx.state !== 'running' && !resuming)) return;
      const t = ctx.currentTime;
      if (t - last < spacing || sources.size >= limit) return;
      last = t;
      render(t, 0.95 + random() * 0.1);
    };
  }

  function boom(t, p, level) {
    strike(t, 53 * p, 0.82, level);
    rush(t, 860 * p, 180, 0.31, level * 1.9, 0.003, 0, 'lowpass');
    rush(t + 0.018, 132 * p, 68, 1.12, level * 3.5, 0.055, 0.75);
  }

  function thunder(t, p) {
    // A split crack, then two overlapping rolls at different distances.
    rush(t, 3300 * p, 840, 0.095, 0.34, 0.001);
    rush(t + 0.029, 1560, 330, 0.26, 0.54, 0.002, 0.65);
    strike(t + 0.036, 67 * p, 0.56, 0.32);
    rush(t + 0.05, 240 * p, 89, 1.04, 1.65, 0.03, 0.7);
    rush(t + 0.19, 118, 61, 1.16, 1.34, 0.12, 0.85);
  }

  function fracture(t, p) {
    rush(t, 1850 * p, 620, 0.095, 0.37, 0.002);
    rush(t + 0.027, 3800 * p, 1900, 0.14, 0.22, 0.002, 2.6);
    rush(t + 0.076, 1150 * p, 910, 0.23, 0.4, 0.003, 4);
  }

  function spin(t, p) {
    rush(t, 130, 245 * p, 0.92, 1.64, 0.18, 2, 'lowpass');
    rush(t + 0.13, 490 * p, 148, 0.97, 0.56, 0.16, 1.3);
  }

  function drum(t, hz, level) {
    strike(t, hz, 0.38, level);
    rush(t, 760, 270, 0.09, level * 1.45, 0.003);
  }

  const playMeteorLaunch = cue(0.06, (t, p) => {
    // Crest just before contact, leaving space for the impact.
    rush(t, 235 * p, 95, 0.46, 1.26, 0.225, 0.78);
    rush(t, 1220 * p, 340, 0.35, 0.36, 0.17);
  });
  const playMeteorImpact = cue(0.05, (t, p) => {
    boom(t, p, 0.48);
    rush(t + 0.065, 1240 * p, 390, 0.39, 0.28, 0.012);
  });
  const playLightning = cue(0.055, thunder);
  const playFreeze = cue(0.09, (t, p) => {
    rush(t, 380, 1240, 0.52, 0.3, 0.11, 1.4);
    rush(t, 194 * p, 110, 0.68, 1.2, 0.08, 1.6);
    fracture(t + 0.115, p);
  });
  const playVortex = cue(0.13, (t, p) => {
    spin(t, p);
    rush(t + 0.31, 94 * p, 67, 0.98, 1.38, 0.16);
  });
  const playFirestorm = cue(0.09, (t, p) => {
    strike(t, 78 * p, 0.45, 0.25);
    rush(t, 270, 990 * p, 0.48, 0.58, 0.075);
    rush(t + 0.045, 455, 142, 1.02, 1.27, 0.09, 0, 'lowpass');
  });
  const playTikiParty = cue(0.12, (t, p) => {
    drum(t, 87 * p, 0.25);
    drum(t + 0.105, 124 * p, 0.14);
    drum(t + 0.27, 65 * p, 0.29);
  });

  const playFirenado = cue(0.18, (t, p) => {
    spin(t, p);
    boom(t + 0.16, 1.15 * p, 0.34);
    rush(t + 0.22, 360, 1470, 0.73, 0.44, 0.16);
  }, 44);
  const playThundernado = cue(0.18, (t, p) => {
    spin(t, p);
    thunder(t + 0.095, p);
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
    strike(t, 92 * p, 0.39, 0.24);
    fracture(t, p);
    rush(t + 0.1, 2450, 920, 0.45, 0.21, 0.04, 1.7);
  }, 44);
  const playRaveDrop = cue(0.22, (t, p) => {
    rush(t, 640, 150, 0.28, 0.72, 0.09);
    boom(t + 0.105, 0.94 * p, 0.48);
    drum(t + 0.34, 73, 0.24);
  }, 44);
  const playSteamQuench = cue(0.1, (t, p) => {
    rush(t, 310 * p, 116, 0.64, 1.22, 0.021, 0.8);
    rush(t, 2000, 740, 0.88, 0.29, 0.058, 0.65);
    rush(t + 0.094, 3600, 1800, 0.6, 0.12, 0.11);
  }, 44);

  const playSelectPower = cue(0.038, (t, p) => {
    strike(t, 155 * p, 0.107, 0.12, 0.002);
    rush(t, 930, 530, 0.046, 0.16, 0.002);
  }, 44);

  function playReset() {
    fadeOut();
    living = -1;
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
  }, Infinity);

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
        layer.gain.setTargetAtTime(0, t, 0.026);
        layer.source.stop(t + 0.18);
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
        if (step % 2 === 0) drum(nextBeat, 54, level * 1.65);
        else if (step === 3 || step === 7) drum(nextBeat, 102, level * 0.78);
        else rush(nextBeat, 2100, 1040, 0.092, 0.12, 0.007);
      } else if (step === 0 || step === 3 || step === 4 || step === 6) {
        drum(nextBeat, step % 4 === 0 ? 75 : 117, level);
      } else {
        rush(nextBeat, 1450, 810, 0.12, 0.11, 0.013);
      }
    }
    nextBeat += interval;
    step = (step + 1) % 8;
  }

  // A single accent for each kind of loss per tick, even for mass kills.
  function losses(t, water, heat, hit) {
    if (sources.size >= 23) return;
    if (water > 0) {
      rush(t, 410 + random() * 180, 142, 0.23, Math.min(0.46, 0.15 + water * 0.009), 0.022);
      if (water > 15) rush(t + 0.018, 1430, 690, 0.28, 0.14, 0.046);
    }
    if (heat > 0) rush(t + 0.016, 1540, 480, 0.15, Math.min(0.22, 0.07 + heat * 0.004));
    if (hit > 0) rush(t, 290 + random() * 105, 130, 0.145, Math.min(0.57, 0.18 + hit * 0.008));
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
        rush(t, 910 + random() * 1850, 420, 0.072, 0.11, 0.002);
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
    isEnabled: () => enabled, setEnabled, update,
    playMeteorLaunch, playMeteorImpact, playLightning, playFreeze, playVortex,
    playFirestorm, playTikiParty, playReset, playFirenado, playThundernado,
    playBlizzardnado, playVolcanoEruption, playIceShatter, playRaveDrop,
    playSteamQuench, playFinalKillSlowMo, playVictory, playTop10Celebration, playSelectPower,
  };
}

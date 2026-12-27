const CLIPS = [
  'meteor-launch', 'meteor-impact', 'lightning',
  'tornado-cast', 'tornado-loop', 'tornado-end', 'firestorm', 'volcano', 'party',
  'rave-drop', 'void-open', 'void-loop', 'void-implode',
  'deathray', 'beam-loop', 'beam-end', 'prism', 'blood-burst',
  'slowmo-drop', 'title-slam', 'victory', 'splash', 'select',
];
const MAX_VOICES = 20;

function vary(center, spread) {
  return center + (Math.random() * 2 - 1) * spread;
}

export function createBattleAudio() {
  const host = globalThis.window;
  const Audio = host?.AudioContext || host?.webkitAudioContext;
  const gestures = ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'keydown', 'click'];
  const SILENT_WAV = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
  const buffers = new Map();
  const loading = new Set();
  const retryAfter = new Map();
  const voices = new Set();
  const fading = new Set();
  const loops = new Map();
  let enabled = false, finished = false;
  let ctx, limiter, unlockEl, iosSessionUnlocked = false, listening = false;
  let windLevel = 0, hadWind = false, partyRate = 0, voidLevel = 0, voidRate = 0.85, drowned;
  let beamActive = false, beamStartedAt = 0, beamHoldUntil = 0;
  let nextSplash = 0;

  function listen(on) {
    if (!Audio || on === listening) return;
    listening = on;
    for (const event of gestures) {
      if (on) host.addEventListener(event, unlock, { capture: true, passive: true });
      else host.removeEventListener(event, unlock, true);
    }
  }

  function syncState() {
    if (ctx && (ctx.state === 'interrupted' || ctx.state === 'suspended')) {
      iosSessionUnlocked = false;
    }
    if (ctx?.state === 'running') syncLoops();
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
            syncState();
          }, () => {});
        } else {
          iosSessionUnlocked = true;
        }
      }
    } catch {}
  }

  function createMixer() {
    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 12;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.16;
    const master = ctx.createGain();
    master.gain.value = 0.88;
    limiter.connect(master);
    master.connect(ctx.destination);
  }

  async function loadClip(key) {
    if (!enabled || !ctx || loading.has(key) || buffers.has(key)) return;
    loading.add(key);
    try {
      const response = await fetch(`./sfx/${key}.mp3?v=4`);
      if (!response.ok) {
        retryAfter.set(key, Date.now() + 5000);
        return;
      }
      const bytes = await response.arrayBuffer();
      // Older Safari only supports the callback form.
      const buffer = await new Promise((resolve, reject) => {
        ctx.decodeAudioData(bytes, resolve, reject)?.then(resolve, reject);
      });
      retryAfter.delete(key);
      buffers.set(key, buffer);
      if (key === 'party' || key === 'tornado-loop' || key === 'beam-loop' || key === 'void-loop') syncLoops();
    } catch {
      // Retry after a short cooldown on a subsequent cast or unlock.
      retryAfter.set(key, Date.now() + 5000);
    } finally {
      loading.delete(key);
    }
  }

  function unlock(event) {
    if (!enabled || !Audio || event?.isTrusted === false) return;
    if (event?.type === 'keydown' && host.navigator?.userActivation?.isActive === false) return;
    unlockIosPlayback();
    try {
      if (!ctx || ctx.state === 'closed') {
        if (ctx) clear();
        try {
          ctx = new Audio({ latencyHint: 'interactive' });
        } catch {
          ctx = new Audio();
        }
        ctx.onstatechange = syncState;
        createMixer();
      }
      if (ctx.state !== 'running') ctx.resume().then(syncState, syncState);
      for (const key of CLIPS) loadClip(key);
      if (ctx.state === 'running' && iosSessionUnlocked) listen(false);
    } catch {
      // A blocked context can be retried on the next eligible gesture.
      listen(enabled);
    }
  }

  function setEnabled(value, fromGesture = true) {
    enabled = Boolean(value);
    if (!enabled) fadeOut();
    listen(enabled && (ctx?.state !== 'running' || !iosSessionUnlocked));
    if (enabled && fromGesture) unlock();
  }

  function retire(voice) {
    voices.delete(voice);
    if (loops.get(voice.key) === voice) loops.delete(voice.key);
  }

  function dispose(voice) {
    retire(voice);
    fading.delete(voice);
    voice.source.onended = null;
    voice.source.disconnect();
    voice.volume.disconnect();
    voice.panner?.disconnect();
  }

  function fade(voice, duration) {
    retire(voice);
    if (ctx?.state !== 'running') {
      try { voice.source.stop(); } catch {}
      dispose(voice);
      return;
    }
    fading.add(voice);
    try {
      const now = ctx.currentTime;
      const gain = voice.volume.gain;
      if (typeof gain.cancelAndHoldAtTime === 'function') {
        gain.cancelAndHoldAtTime(now);
      } else {
        const cur = Number.isFinite(gain.value) ? gain.value : (voice.level || 0);
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(cur, now);
      }
      const d = Math.max(0.015, duration);
      gain.linearRampToValueAtTime(0, now + d);
      // Stop slightly AFTER gain reaches true 0.0 so the waveform never hard-chops.
      voice.source.stop(now + d + 0.025);
    } catch {
      try { voice.source.stop(); } catch {}
      dispose(voice);
    }
  }

  function fadeOut() {
    windLevel = partyRate = voidLevel = nextSplash = 0;
    hadWind = false;
    beamActive = false;
    beamStartedAt = beamHoldUntil = 0;
    // Each voice has its own gain so an immediate unmute can't revive old tails.
    try {
      for (const voice of [...voices]) fade(voice, 0.04);
      if (ctx?.state !== 'running') {
        for (const voice of [...fading]) {
          try { voice.source.stop(); } catch {}
          dispose(voice);
        }
      }
    } catch {}
  }

  function clear() {
    fadeOut();
    drowned = undefined;
    finished = false;
  }

  function makeRoom() {
    if (voices.size >= MAX_VOICES) {
      // Keep the two background loops stable and protect finale hits.
      for (const voice of voices) {
        if (!voice.finale && !voice.source.loop) {
          fade(voice, 0.012);
          break;
        }
      }
      if (voices.size >= MAX_VOICES) return false;
    }
    // Bound even the short release tails during same-frame bursts.
    if (voices.size + fading.size >= MAX_VOICES + 3) {
      const oldest = fading.values().next().value;
      try { oldest.source.stop(); } catch {}
      dispose(oldest);
    }
    return true;
  }

  function play(key, level, { rate = vary(1, 0.06), pan = vary(0, 0.19), loop = false, finale = false } = {}) {
    const buffer = buffers.get(key);
    if (!buffer) {
      if (enabled && ctx?.state === 'running' && !loading.has(key) && Date.now() >= (retryAfter.get(key) || 0)) {
        loadClip(key);
      }
      return;
    }
    if (!enabled || ctx?.state !== 'running' || !makeRoom()) return;
    const source = ctx.createBufferSource();
    const volume = ctx.createGain();
    source.buffer = buffer;
    source.loop = loop;
    source.playbackRate.value = rate;
    volume.gain.value = loop ? 0 : level;
    source.connect(volume);
    let panner;
    if (pan && ctx.createStereoPanner) {
      try {
        panner = ctx.createStereoPanner();
        panner.pan.value = pan;
      } catch {
        panner = null;
      }
    }
    if (panner) volume.connect(panner);
    (panner || volume).connect(limiter);
    const voice = { key, source, volume, panner, finale, rate };
    source.onended = () => dispose(voice);
    voices.add(voice);
    source.start();
    return voice;
  }

  function setLoop(key, level, rate, fadeOutDur = 0.22, gainTau = 0.065) {
    let voice = loops.get(key);
    if (!level) {
      if (voice) fade(voice, fadeOutDur);
      return;
    }
    if (!voice) {
      voice = play(key, level, { rate, pan: 0, loop: true });
      if (!voice) return;
      loops.set(key, voice);
    }
    if (voice.level !== level) {
      voice.volume.gain.setTargetAtTime(level, ctx.currentTime, gainTau);
      voice.level = level;
    }
    if (voice.rate !== rate) {
      voice.source.playbackRate.setTargetAtTime(rate, ctx.currentTime, 0.045);
      voice.rate = rate;
    }
  }

  function syncLoops() {
    if (!enabled || ctx?.state !== 'running') return;
    setLoop('tornado-loop', windLevel, 1, 0.22, 0.065);
    setLoop('party', partyRate ? 0.15 : 0, partyRate, 0.22, 0.065);
    setLoop('void-loop', voidLevel, voidRate, 0.06, 0.05);
    setLoop('beam-loop', beamActive ? 0.34 : 0, 1, 0.09, 0.035);
  }

  function stopDeathRay(immediate = false) {
    if (!beamActive) return;
    if (!immediate && ctx?.state === 'running' && (ctx.currentTime - beamStartedAt) < 0.20) {
      beamHoldUntil = beamStartedAt + 0.20;
      return;
    }
    beamActive = false;
    beamHoldUntil = 0;
    setLoop('beam-loop', 0, 1, 0.08, 0.03);
    if (enabled && !finished) {
      play('beam-end', 0.56, { rate: vary(1, 0.04), pan: 0 });
    }
  }

  function keepDeathRayAlive() {
    if (!beamActive || ctx?.state !== 'running') return;
    beamHoldUntil = Math.max(beamHoldUntil, ctx.currentTime + 0.24);
  }

  function update(meta) {
    // Copy scalars even while muted. The simulation reuses its typed array.
    const water = meta[13];
    const deltaWater = water - (drowned ?? water);
    drowned = water;
    if (!enabled || finished) return;

    // Auto-release continuous Beam loop after a quick tap or replay sweep ends.
    if (beamActive && ctx?.state === 'running' && ctx.currentTime >= beamHoldUntil) {
      stopDeathRay(true);
    }

    // meta[20] is the longest tornado timer. Count live slots for the wind level,
    // and play the wind exhale exit clip when the last tornado dissipates.
    const prevHadWind = hadWind;
    windLevel = 0;
    if (meta[20] > 0) {
      let count = 0;
      for (let i = 32; i < 32 + 128 * 3 && count < 6; i += 3) {
        if (meta[i] & 0x1ff) count++;
      }
      windLevel = 0.14 + 0.05 * Math.sqrt(Math.max(1, count));
      hadWind = true;
    } else {
      hadWind = false;
    }

    // meta[25]: active Black Hole timer (bits 0..8, counts 75 -> 0) + charged flag (bits 9..11).
    const holeRaw = meta[25] >>> 0;
    const holeTimer = holeRaw & 511;
    if (holeTimer > 0) {
      const charged = ((holeRaw >>> 9) & 7) === 1;
      const u = Math.max(0, Math.min(1, 1 - holeTimer / 75));
      voidLevel = (charged ? 0.34 : 0.24) + u * (charged ? 0.24 : 0.18);
      voidRate = (charged ? 1.05 : 0.85) + u * (charged ? 0.50 : 0.42);
    } else {
      voidLevel = 0;
    }

    const parties = meta[8];
    partyRate = (parties & 0xfff) ? (parties & 0x1000 ? 1.12 : 1) : 0;
    syncLoops();
    if (prevHadWind && !hadWind) {
      play('tornado-end', 0.42, { rate: vary(1, 0.05), pan: 0 });
    }
    if (deltaWater >= 6 && ctx?.state === 'running' && ctx.currentTime >= nextSplash) {
      if (play('splash', Math.min(0.28, 0.16 + (deltaWater - 6) * 0.005))) {
        nextSplash = ctx.currentTime + 0.5;
      }
    }
  }

  function playTikiParty() {
    // Start on the cast itself. Subsequent ticks take over the same beat.
    if (!enabled || finished || partyRate) return;
    partyRate = 1;
    syncLoops();
  }

  function playBlackHole() {
    if (!enabled || finished) return;
    play('void-open', 0.78);
    voidLevel = 0.24;
    voidRate = 0.85;
    syncLoops();
  }

  function playDeathRay() {
    if (!enabled || finished || ctx?.state !== 'running') return;
    const now = ctx.currentTime;
    if (!beamActive) {
      beamActive = true;
      beamStartedAt = now;
      play('deathray', 0.58, { rate: vary(1, 0.04), pan: 0 });
      syncLoops();
    }
    beamHoldUntil = Math.max(beamHoldUntil, now + 0.24);
  }

  function playBlackHoleImplode(charged) {
    voidLevel = 0;
    setLoop('void-loop', 0, voidRate, 0.05, 0.03);
    play('void-implode', charged ? 0.97 : 0.78, { rate: vary(charged ? 0.88 : 1, 0.04) });
  }

  function playPrismRefract() {
    play('prism', 0.64, { rate: vary(1.03, 0.09) });
  }

  function playGravityLens() {
    voidLevel = 0;
    setLoop('void-loop', 0, voidRate, 0.05, 0.03);
    play('void-implode', 0.78);
    play('deathray', 0.44, { pan: -0.14 });
    play('prism', 0.4, { pan: 0.14 });
  }

  function tornadoCombo(accent, rate) {
    play('tornado-cast', 0.6, { pan: -0.12 });
    play(accent, 0.68, { rate: vary(rate, 0.05), pan: 0.12 });
  }

  function playReset() {
    clear();
    play('select', 0.24, { rate: 0.76, pan: 0 });
  }

  function finale(key, level = 1, rate = 1) {
    play(key, level, { rate, pan: 0, finale: true });
  }

  function finish(key, level) {
    // The simulation can retain active timers throughout the end sequence.
    finished = true;
    windLevel = partyRate = voidLevel = 0;
    hadWind = false;
    beamActive = false;
    beamStartedAt = beamHoldUntil = 0;
    for (const voice of [...loops.values()]) fade(voice, 0.28);
    finale(key, level);
  }

  return {
    isEnabled: () => enabled, setEnabled, update, clear,
    playMeteorLaunch: () => { play('meteor-launch', 0.56); },
    playMeteorImpact: () => { play('meteor-impact', 0.86); },
    playLightning: () => { play('lightning', 0.8); },
    playVortex: () => { play('tornado-cast', 0.66); },
    playBlackHole,
    playBlackHoleImplode, playDeathRay, keepDeathRayAlive, stopDeathRay,
    playPrismRefract, playGravityLens,
    playTikiParty, playReset,
    playFirenado: () => tornadoCombo('firestorm', 0.89),
    playThundernado: () => tornadoCombo('lightning', 1),
    playVolcanoEruption: () => { play('volcano', 0.94); },
    playRaveDrop: () => { play('rave-drop', 0.89); },
    playFinalKillSlowMo: () => finish('slowmo-drop', 0.94),
    playFinalBloodBurst: () => finale('blood-burst'),
    playTitleSlam: () => finale('title-slam'),
    playVictory: () => finish('victory', 0.89),
    playTop10Celebration() {
      finish('victory', 1);
      finale('prism', 0.25, 1.08);
    },
    playSelectPower: () => { play('select', 0.22, { pan: 0 }); },
  };
}

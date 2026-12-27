const CLIPS = [
  'meteor-launch', 'meteor-impact', 'lightning', 'freeze', 'ice-shatter',
  'tornado-cast', 'tornado-loop', 'firestorm', 'volcano', 'steam', 'party',
  'rave-drop', 'void-open', 'void-implode', 'deathray', 'prism', 'blood-burst',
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
  let windLevel = 0, partyRate = 0, drowned;
  let nextSplash = 0, nextRay = 0;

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
  }

  async function loadClip(key) {
    if (!enabled || !ctx || loading.has(key) || buffers.has(key)) return;
    loading.add(key);
    try {
      const response = await fetch(`./sfx/${key}.mp3?v=1`);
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
      if (key === 'party' || key === 'tornado-loop') syncLoops();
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
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(0, now, duration / 6);
      voice.source.stop(now + duration);
    } catch {
      try { voice.source.stop(); } catch {}
      dispose(voice);
    }
  }

  function fadeOut() {
    windLevel = partyRate = nextRay = nextSplash = 0;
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

  function setLoop(key, level, rate) {
    let voice = loops.get(key);
    if (!level) {
      if (voice) fade(voice, 0.24);
      return;
    }
    if (!voice) {
      voice = play(key, level, { rate, pan: 0, loop: true });
      if (!voice) return;
      loops.set(key, voice);
    }
    if (voice.level !== level) {
      voice.volume.gain.setTargetAtTime(level, ctx.currentTime, 0.065);
      voice.level = level;
    }
    if (voice.rate !== rate) {
      voice.source.playbackRate.setTargetAtTime(rate, ctx.currentTime, 0.04);
      voice.rate = rate;
    }
  }

  function syncLoops() {
    if (!enabled || ctx?.state !== 'running') return;
    setLoop('tornado-loop', windLevel, 1);
    setLoop('party', partyRate ? 0.15 : 0, partyRate);
  }

  function update(meta) {
    // Copy scalars even while muted. The simulation reuses its typed array.
    const water = meta[13];
    const deltaWater = water - (drowned ?? water);
    drowned = water;
    if (!enabled || finished) return;

    // meta[20] is the longest timer. Count live slots for the wind level.
    windLevel = 0;
    if (meta[20] > 0) {
      let count = 0;
      for (let i = 32; i < 32 + 128 * 3 && count < 6; i += 3) {
        if (meta[i] & 0x1ff) count++;
      }
      windLevel = 0.05 + 0.04 * Math.sqrt(Math.max(1, count));
    }
    const parties = meta[8];
    partyRate = (parties & 0xfff) ? (parties & 0x1000 ? 1.12 : 1) : 0;
    syncLoops();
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

  function playDeathRay() {
    if (!enabled || ctx?.state !== 'running' || ctx.currentTime < nextRay) return;
    if (play('deathray', 0.55)) nextRay = ctx.currentTime + 0.16;
  }

  function playBlackHoleImplode(charged) {
    play('void-implode', charged ? 0.97 : 0.78, { rate: vary(charged ? 0.88 : 1, 0.04) });
  }

  function playPrismRefract() {
    play('prism', 0.64, { rate: vary(1.03, 0.09) });
    play('deathray', 0.14, { rate: vary(1.2, 0.05) });
  }

  function playGravityLens() {
    play('void-implode', 0.78);
    play('deathray', 0.48, { pan: -0.14 });
    play('prism', 0.4, { pan: 0.14 });
  }

  function tornadoCombo(accent, rate) {
    play('tornado-cast', 0.6, { pan: -0.12 });
    play(accent, 0.68, { rate: vary(rate, 0.05), pan: 0.12 });
  }

  function playIceShatter() {
    play('ice-shatter', 0.94);
    play('freeze', 0.24, { rate: vary(0.78, 0.04) });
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
    windLevel = partyRate = 0;
    for (const voice of loops.values()) fade(voice, 0.28);
    finale(key, level);
  }

  return {
    isEnabled: () => enabled, setEnabled, update, clear,
    playMeteorLaunch: () => { play('meteor-launch', 0.56); },
    playMeteorImpact: () => { play('meteor-impact', 0.86); },
    playLightning: () => { play('lightning', 0.8); },
    playFreeze: () => { play('freeze', 0.69); },
    playVortex: () => { play('tornado-cast', 0.66); },
    playBlackHole: () => { play('void-open', 0.79); },
    playBlackHoleImplode, playDeathRay, playPrismRefract, playGravityLens,
    playFirestorm: () => { play('firestorm', 0.7); },
    playTikiParty, playReset,
    playFirenado: () => tornadoCombo('firestorm', 0.89),
    playThundernado: () => tornadoCombo('lightning', 1),
    playBlizzardnado: () => tornadoCombo('freeze', 1),
    playVolcanoEruption: () => { play('volcano', 0.94); },
    playIceShatter,
    playRaveDrop: () => { play('rave-drop', 0.89); },
    playSteamQuench: () => { play('steam', 0.64); },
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

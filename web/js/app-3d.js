/**
 * BLOODBATH — 10,000 → 0 3D Island Speedrun Sandbox in Blood WebAssembly
 * Zero live multiplayer environments — pure instant local 120 FPS simulation with
 * elemental combos (Firenado, Thunder Tornado, Blizzardnado, Volcano Eruption, Ice Shatter,
 * Electric Tiki Rave), a hidden Top-10 global speedrun leaderboard, and MASSIVE Top-10 celebrations!
 */
import { loadBattleWasm, AGENT_STRIDE, NUM_AGENTS } from './wasm-battle-bridge.js';
import {
  WORLD_SCALE,
  HEIGHT_SCALE,
  SEA_LEVEL,
  sampleTerrainHeight,
  raycastIsland,
  projectPoint,
} from './engine/math3d.js?v=56';

import { buildIslanderGeometry } from './models/islander-model.js?v=85';
import { buildTikiTotemGeometry } from './models/tiki-totem-model.js';
import { buildCottageGeometry } from './models/cottage-model.js';
import { buildPineTreeGeometry } from './models/pine-tree-model.js';
import { buildOakTreeGeometry } from './models/oak-tree-model.js';
import { buildVolcanoGeometry, createVolcanoSurface, VOLCANO_ORIGIN } from './models/volcano-model.js?v=64';
import { buildRockGeometry } from './models/rock-cliff-model.js';
import { buildSailboatGeometry } from './models/dock-boat-model.js';
import { buildCloudGeometry } from './models/cloud-model.js';
import { buildMeteorGeometry } from './models/meteor-model.js';
import { buildBannerGeometry } from './models/banner-flag-model.js';

import { createSharedNoiseTexture } from './engine/noise-tex.js?v=73';
import { createTerrain3D } from './engine/terrain-3d.js?v=73';
import { createWaterSky3D } from './engine/water-sky-3d.js?v=75';
import { createWarriors3D } from './engine/warriors-3d.js?v=85';
import { createProps3D } from './engine/props-3d.js?v=73';
import { createCamera3D } from './engine/camera-3d.js?v=78';

import { createPlasmaBatch } from './vfx/plasma-batch.js?v=73';
import { createBlackHoleVfx } from './vfx/blackhole-vfx.js?v=73';
import { createDeathRayVfx } from './vfx/deathray-vfx.js?v=73';
import { createMeteorVfx } from './vfx/meteor-vfx.js?v=75';
import { createVortexVfx } from './vfx/vortex-vfx.js?v=75';
import { createLightningVfx } from './vfx/lightning-vfx.js?v=73';
import { createFirestormVfx } from './vfx/firestorm-vfx.js?v=75';
import { createReinforceVfx } from './vfx/reinforce-vfx.js?v=75';
import { createCombatSparksVfx } from './vfx/combat-sparks-vfx.js?v=75';
import { createTargetReticle } from './vfx/target-reticle.js?v=73';

import { createBattleAudio } from './audio/battle-audio.js?v=79';
import { createPowerDock3D } from './ui/power-dock-3d.js?v=77';
import { createCelebrationFx } from './ui/celebration-fx.js?v=68';
import { createAnnihilatedFx } from './ui/annihilated-fx.js?v=75';
import { createLeaderboardUI, formatRunTime } from './ui/leaderboard-ui.js?v=80';

const TITLE_START_MS = 2350;
const POWER_RADIUS = {
  1: 4.5,  // Spawn islanders
  2: 6.5,  // Lightning zap
  3: 6.2,  // Meteor blast
  5: 7.5,  // Tornado funnel
  7: 7.5,  // Tiki Party magnet
  9: 12.5, // Gravitational pull
  10: 3.54, // Beam core
};

const POWER_COLORS_RGB = {
  1: [0.16, 0.86, 0.56],
  2: [1.0, 0.85, 0.25],
  3: [1.0, 0.45, 0.14],
  5: [0.68, 0.56, 1.0],
  7: [0.98, 0.36, 0.66],
  9: [0.64, 0.22, 1.0],
  10: [1.0, 0.08, 0.29],
};

// Terrain vertices use UV = grid / 64, with texture samples at cell centers.
const TERRAIN_TEXEL_OFFSET = -0.5;

function volcanoTargets(grid) {
  const targets = [];
  const sector = 2 * Math.PI / 5;
  const base = Math.random() * 2 * Math.PI;
  for (let i = 0; i < 5; i++) {
    const angle = base + (i + (Math.random() - 0.5) * 0.34) * sector;
    const radius = 12 + Math.random() * 10;
    const x = 32 + Math.cos(angle) * radius;
    const y = 32 + Math.sin(angle) * radius;

    // Snap coastal shots to the nearest dry tile. Stay well outside the
    // simulation's volcano trigger (distance squared < 56), even on fallback.
    let best = Infinity;
    let tx, ty;
    for (let gy = 5; gy < 60; gy++) {
      for (let gx = 5; gx < 60; gx++) {
        const d2 = (gx - x) ** 2 + (gy - y) ** 2;
        if (d2 >= best || (gx - 32) ** 2 + (gy - 32) ** 2 < 10.5 ** 2) continue;
        if (sampleTerrainHeight(grid, gx, gy) <= 0.30) continue;
        if (sampleTerrainHeight(grid, gx + TERRAIN_TEXEL_OFFSET, gy + TERRAIN_TEXEL_OFFSET) <= 0.30) continue;
        if (targets.some(t => t.tx === gx && t.ty === gy)) continue;
        best = d2;
        tx = gx;
        ty = gy;
      }
    }
    if (best < Infinity) targets.push({ tx, ty });
  }
  // Shuffle the firing order so the volley doesn't sweep clockwise.
  for (let i = targets.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [targets[i], targets[j]] = [targets[j], targets[i]];
  }
  return targets;
}

function showFatalFallback(titleText, msgText) {
  if (document.querySelector('.pb-fatal-fallback')) return;
  const wrap = document.createElement('div');
  wrap.className = 'pb-fatal-fallback';
  wrap.setAttribute('role', 'alertdialog');
  wrap.setAttribute('aria-modal', 'true');
  const card = document.createElement('div');
  card.className = 'pb-fatal-card';
  const heading = document.createElement('div');
  heading.className = 'pb-fatal-title';
  heading.textContent = titleText;
  const msg = document.createElement('div');
  msg.className = 'pb-fatal-msg';
  msg.textContent = msgText;
  const btn = document.createElement('button');
  btn.className = 'pb-fatal-btn';
  btn.type = 'button';
  btn.textContent = 'Reload';
  btn.addEventListener('click', () => window.location.reload());
  card.append(heading, msg, btn);
  wrap.appendChild(card);
  document.body.appendChild(wrap);
}

async function main() {
  const glCanvas = document.getElementById('gl-canvas');
  const fxCanvas = document.getElementById('fx-canvas');
  const gl = glCanvas.getContext('webgl2', {
    alpha: false,
    antialias: true,
    stencil: false,
    powerPreference: 'high-performance',
  });
  if (!gl) {
    showFatalFallback(
      'WebGL2 Unavailable',
      'Bloodbath requires a browser with WebGL2 enabled to render the 3D island.',
    );
    return;
  }
  glCanvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    showFatalFallback(
      'Graphics Context Lost',
      'The browser paused 3D rendering. Reload to jump back in.',
    );
  });

  async function fetchRunToken() {
    try {
      const resp = await fetch('/api/run/start', { cache: 'no-store' });
      if (!resp.ok) return null;
      const data = await resp.json();
      if (data?.ok && data.token && Number.isInteger(data.token.seed)) return data.token;
    } catch {}
    return null;
  }

  // 1. Load Blood WebAssembly Engine + Initial Signed Run Token in Parallel (0ms added latency!)
  let sim;
  let initialToken = null;
  try {
    [sim, initialToken] = await Promise.all([
      loadBattleWasm('./civ.wasm?v=84'),
      fetchRunToken(),
    ]);
  } catch {
    showFatalFallback(
      'Failed to Load',
      'Could not start the island simulation. Check your connection and reload.',
    );
    return;
  }
  let currentRunToken = initialToken;
  let runTokenSubmitted = false;
  const prefetchedTokens = [];
  let tokenFetchesInFlight = 0;
  let currentRunSeed = currentRunToken?.seed || 7331;
  sim.init(currentRunSeed);

  function popFreshPrefetchedToken() {
    const now = Date.now();
    while (prefetchedTokens.length > 0) {
      const tok = prefetchedTokens.shift();
      if (tok && (now - tok.issuedAt) <= 1_500_000) return tok;
    }
    return null;
  }

  function ensureTokenPrefetch(targetCount = 1) {
    const needed = Math.min(2, targetCount) - (prefetchedTokens.length + tokenFetchesInFlight);
    for (let i = 0; i < needed; i++) {
      tokenFetchesInFlight += 1;
      fetchRunToken().then((tok) => {
        if (!tok) return;
        // If we are still idle without a valid server token (e.g. rapid reset), immediately adopt it
        if (!currentRunToken && runState === 'ready' && !replayState) {
          currentRunToken = tok;
          runTokenSubmitted = false;
          currentRunSeed = tok.seed;
          sim.init(currentRunSeed);
          const { meta, grid, agents } = sim.views();
          lastResetGen = meta[16];
          lastComboSeq = 0;
          syncAllVisualsFromSim(meta, grid, agents, 0);
          return;
        }
        if (prefetchedTokens.length < 2) {
          prefetchedTokens.push(tok);
        }
      }).finally(() => {
        tokenFetchesInFlight = Math.max(0, tokenFetchesInFlight - 1);
      });
    }
  }

  // 2. Build Handcrafted Procedural Low-Poly 3D Models
  const models = {
    islander: buildIslanderGeometry(),
    tiki: buildTikiTotemGeometry(),
    cottage: buildCottageGeometry(),
    pine: buildPineTreeGeometry(),
    oak: buildOakTreeGeometry(),
    rock: buildRockGeometry(),
    volcano: buildVolcanoGeometry(),
    sailboat: buildSailboatGeometry(),
    cloud: buildCloudGeometry(),
    meteor: buildMeteorGeometry(),
    banner: buildBannerGeometry(),
  };

  // 3. Initialize Core WebGL2 3D Engine & All 3D VFX Systems
  const sharedNoiseTex = createSharedNoiseTexture(gl);
  const terrain = createTerrain3D(gl, sharedNoiseTex);
  const waterSky = createWaterSky3D(gl, sharedNoiseTex);
  const volcano = createVolcanoSurface(gl, models.volcano);
  const islanders = createWarriors3D(gl, models.islander, volcano.texture);
  const props = createProps3D(gl, models);

  const plasma = createPlasmaBatch(gl, volcano.texture);
  const blackholeVfx = createBlackHoleVfx(gl, plasma);
  const deathrayVfx = createDeathRayVfx(plasma, (wx, wz) => {
    const h = sampleTerrainHeight(sim.views().grid, wx / WORLD_SCALE + 31.5, wz / WORLD_SCALE + 31.5);
    return Math.max(Math.max(h, SEA_LEVEL) * HEIGHT_SCALE, volcano.heightAt(wx, wz));
  });
  const meteorVfx = createMeteorVfx(gl, models.meteor);
  const vortexVfx = createVortexVfx(gl);
  const lightningVfx = createLightningVfx(gl);
  const firestormVfx = createFirestormVfx(gl, volcano);
  const spawnBeamVfx = createReinforceVfx(gl, models.banner);
  const popSparks = createCombatSparksVfx(gl, volcano);
  const targetReticle = createTargetReticle(gl, volcano.texture);

  const celebrationFx = createCelebrationFx(fxCanvas);
  const audio = createBattleAudio();

  // 4. Lightweight Speedrun HUD Wiring
  const aliveEl = document.getElementById('pg-alive');
  const timerEl = document.getElementById('pg-timer');
  const leaderboardBtn = document.getElementById('btn-leaderboard');
  const soundBtn = document.getElementById('btn-sound');
  const resetBtn = document.getElementById('btn-reset-island');
  const worldKillLayer = document.getElementById('world-kill-layer');
  const techStats = document.getElementById('tech-stats');
  const finishBannerEl = document.getElementById('finish-banner');
  const title = createAnnihilatedFx(finishBannerEl);
  const comboToastHost = document.getElementById('combo-toast-host');
  const controlHintEl = document.getElementById('control-hint');

  const COMBO_STORAGE_KEY = 'bloodbath_combos_v1';
  const COMBO_CALLOUTS = {
    1:  { title: 'FIRENADO',        sub: 'BLAZING VORTEX',    accent: '#fb923c' },
    2:  { title: 'THUNDERNADO',     sub: 'LIGHTNING VORTEX',  accent: '#38bdf8' },
    4:  { title: 'ERUPTION',        sub: '5 LAVA METEORS',    accent: '#f97316' },
    6:  { title: 'ELECTRIC RAVE',   sub: 'CROWD MAGNET',      accent: '#f472b6' },
    8:  { title: 'PRISM BEAM',      sub: '5× REFRACTED RAYS', accent: '#ff2e63' },
    9:  { title: 'PLASMA COLLAPSE', sub: 'SUPERCHARGED VOID', accent: '#c084fc' },
    10: { title: 'GRAVITY LENS',    sub: 'VOID DETONATION',   accent: '#e879f9' },
  };
  const TOTAL_COMBOS = Object.keys(COMBO_CALLOUTS).length;
  const discoveredCombos = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(COMBO_STORAGE_KEY) || '[]');
    if (Array.isArray(saved)) {
      for (const id of saved) {
        const n = Number(id);
        if (Number.isInteger(n) && COMBO_CALLOUTS[n]) discoveredCombos.add(n);
      }
    }
  } catch {}
  const lastComboToastAt = new Map();

  function recordDiscoveredCombo(comboId) {
    if (replayState || !COMBO_CALLOUTS[comboId]) return;
    if (!discoveredCombos.has(comboId)) {
      discoveredCombos.add(comboId);
      try {
        localStorage.setItem(COMBO_STORAGE_KEY, JSON.stringify([...discoveredCombos]));
      } catch {}
    }
  }

  function clearComboToasts() {
    if (!comboToastHost) return;
    comboToastHost.innerHTML = '';
    lastComboToastAt.clear();
  }

  function showComboCallout(comboId) {
    const info = COMBO_CALLOUTS[comboId];
    if (!info || !comboToastHost || finishState) return;
    const now = performance.now();
    const prevAt = lastComboToastAt.get(comboId) || 0;
    if (now - prevAt < 1200) return;
    lastComboToastAt.set(comboId, now);

    while (comboToastHost.children.length >= 2) {
      comboToastHost.firstElementChild?.remove();
    }
    const toast = document.createElement('div');
    toast.className = 'pb-combo-toast';
    toast.style.borderLeftColor = info.accent;
    const titleSpan = document.createElement('span');
    titleSpan.className = 'pb-combo-title';
    titleSpan.style.color = info.accent;
    titleSpan.textContent = info.title;
    const sepSpan = document.createElement('span');
    sepSpan.className = 'pb-combo-sep';
    sepSpan.setAttribute('aria-hidden', 'true');
    sepSpan.textContent = '·';
    const subSpan = document.createElement('span');
    subSpan.className = 'pb-combo-sub';
    subSpan.textContent = info.sub;
    toast.append(titleSpan, sepSpan, subSpan);
    comboToastHost.appendChild(toast);

    setTimeout(() => {
      if (toast.isConnected) toast.classList.add('is-exiting');
    }, 1750);
    setTimeout(() => {
      if (toast.isConnected) toast.remove();
    }, 2020);
  }

  function getRunSummary() {
    return { discoveredCount: discoveredCombos.size, totalCombos: TOTAL_COMBOS };
  }

  let controlHintTimer = 0;
  let beamHintShown = false;
  function showControlHint(text, autoHideMs = 0) {
    if (!controlHintEl || !text) return;
    if (controlHintTimer) {
      clearTimeout(controlHintTimer);
      controlHintTimer = 0;
    }
    controlHintEl.textContent = text;
    controlHintEl.classList.add('is-visible');
    controlHintEl.setAttribute('aria-hidden', 'false');
    if (autoHideMs > 0) {
      controlHintTimer = setTimeout(() => {
        controlHintTimer = 0;
        hideControlHint();
      }, autoHideMs);
    }
  }
  function hideControlHint() {
    if (controlHintTimer) {
      clearTimeout(controlHintTimer);
      controlHintTimer = 0;
    }
    if (!controlHintEl) return;
    controlHintEl.classList.remove('is-visible');
    controlHintEl.setAttribute('aria-hidden', 'true');
  }

  // Speedrun 10,000 -> 0 Run State & Zero-Lag Local Telemetry Collector
  const POWER_METRIC_KEY = {
    7: 'party',
    2: 'zap',
    3: 'meteor',
    5: 'tornado',
    9: 'blackhole',
    10: 'deathray',
  };
  const COMBO_METRIC_KEY = {
    1: 'firenado',
    2: 'thundernado',
    4: 'volcano',
    6: 'rave',
    8: 'prism',
    9: 'collapse',
    10: 'lens',
  };
  const DEVICE_KIND = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ? 'mobile' : 'desktop';

  let runState = 'ready'; // 'ready' | 'running' | 'finishing' | 'done'
  let runStartMs = 0;
  let runFinalMs = 0;
  let runPowersUsed = 0;
  let runStartTick = 0;
  let runIdleTicks = 0;
  let runReplayMoves = [];
  let runReplayOverflowed = false;
  let replayState = null; // active Top-10 replay playback state
  let finishState = null; // active slow-mo finale state
  let finishSavedCam = null; // preserved across reveal so Play Again / Replay restores framing
  let finishRevealTimer = 0;
  let pendingDeepLinkReplay = false;
  const lastVictim = new Float32Array(AGENT_STRIDE);
  let hasVictim = false;
  let slowMoScale = 1.0;
  let worldTimeSec = 0;
  let localResetSeq = 0;
  const volcanoVolleys = [];
  const MAX_RECORDED_MOVES = 1200;
  const MAX_REPLAY_IDLE_TICKS = 900;
  const SKY_LEAD_TICKS = 8;
  const VOLCANO_LEAD_TICKS = 26;
  const MAX_VORTICES = 2;
  const VORTEX_META_BASE = 32;
  const MAX_PARTIES = 32;
  const PARTY_META_BASE = 416;
  const vortexSmoothArr = new Float32Array(MAX_VORTICES);
  const vortexElemArr = new Uint8Array(MAX_VORTICES);
  const vortexGenArr = new Uint32Array(MAX_VORTICES);
  let vortexGenSeq = 0;
  let lastPropSyncTick = 0;
  let lastTerrainSyncTick = 0;
  let lastFirestormSyncTick = 0;
  let runTelemetryFlushed = false;
  let runBaseDrowned = 0;
  let runBaseBurned = 0;
  let runBaseDirect = 0;
  const emptyCounts = keys => Object.fromEntries(Object.values(keys).map(key => [key, 0]));
  let runPowerCounts = emptyCounts(POWER_METRIC_KEY);
  let runComboCounts = emptyCounts(COMBO_METRIC_KEY);

  function resetTelemetryCounters() {
    const m = sim.views().meta;
    runTelemetryFlushed = false;
    runBaseDrowned = m[13] >>> 0;
    runBaseBurned = m[14] >>> 0;
    runBaseDirect = m[15] >>> 0;
    runPowerCounts = emptyCounts(POWER_METRIC_KEY);
    runComboCounts = emptyCounts(COMBO_METRIC_KEY);
  }

  function flushRunTelemetry(completed, useBeacon = false) {
    if (runTelemetryFlushed || runPowersUsed <= 0) return;
    runTelemetryFlushed = true;
    const m = sim.views().meta;
    const aliveNow = m[3] >>> 0;
    const drowned = Math.max(0, (m[13] >>> 0) - runBaseDrowned);
    const burned = Math.max(0, (m[14] >>> 0) - runBaseBurned);
    const direct = Math.max(0, (m[15] >>> 0) - runBaseDirect);
    const durationMs = completed
      ? runFinalMs
      : (runStartMs > 0 ? Math.max(0, Math.round(performance.now() - runStartMs)) : 0);
    const payload = JSON.stringify({
      playerId: leaderboard.getProfile().playerId,
      completed: Boolean(completed),
      durationMs,
      kills: completed ? NUM_AGENTS : Math.max(0, NUM_AGENTS - aliveNow),
      drowned,
      burned,
      direct,
      powers: { ...runPowerCounts },
      combos: { ...runComboCounts },
      device: DEVICE_KIND,
    });
    try {
      const sentByBeacon = useBeacon
        && typeof navigator !== 'undefined'
        && typeof navigator.sendBeacon === 'function'
        && navigator.sendBeacon('/api/telemetry', new Blob([payload], { type: 'application/json' }));
      if (!sentByBeacon) {
        fetch('/api/telemetry', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true,
        }).catch(() => {});
      }
    } catch {}
  }

  function resetRunState() {
    runState = 'ready';
    runStartMs = 0;
    runFinalMs = 0;
    runPowersUsed = 0;
    runStartTick = 0;
    runIdleTicks = 0;
    runReplayMoves = [];
    runReplayOverflowed = false;
    resetTelemetryCounters();
    celebrationFx.stop();
    if (timerEl) {
      timerEl.classList.remove('is-running', 'is-done');
      timerEl.textContent = '0.00s';
    }
  }

  function startRunIfNeeded(powerId) {
    if (powerId === 8 || replayState) return;
    hideControlHint();
    if (runState === 'ready') {
      // If the player idled >30s or the run token expired (>25m), smoothly re-anchor at tick 0
      const nowWall = Date.now();
      const tokenStale = !currentRunToken || runTokenSubmitted || (nowWall - currentRunToken.issuedAt) > 1_500_000;
      let curTick = sim.views().meta[0] >>> 0;
      if (tokenStale) {
        const nextTok = popFreshPrefetchedToken();
        if (nextTok) {
          currentRunToken = nextTok;
          runTokenSubmitted = false;
          currentRunSeed = currentRunToken.seed;
          sim.init(currentRunSeed);
          const v = sim.views();
          lastResetGen = v.meta[16];
          lastComboSeq = 0;
          syncAllVisualsFromSim(v.meta, v.grid, v.agents, 0);
          curTick = 0;
        }
      }
      if (curTick > MAX_REPLAY_IDLE_TICKS) {
        sim.init(currentRunSeed);
        const v = sim.views();
        lastResetGen = v.meta[16];
        lastComboSeq = 0;
        syncAllVisualsFromSim(v.meta, v.grid, v.agents, 0);
        curTick = 0;
      }
      runState = 'running';
      runStartMs = performance.now();
      runPowersUsed = 0;
      runStartTick = curTick;
      runIdleTicks = curTick;
      runReplayMoves = [];
      runReplayOverflowed = false;
      resetTelemetryCounters();
      ensureTokenPrefetch(2);
      if (timerEl) {
        timerEl.classList.remove('is-done');
        timerEl.classList.add('is-running');
      }
    }
    if (runState === 'running') {
      runPowersUsed += 1;
      const pk = POWER_METRIC_KEY[powerId];
      if (pk) runPowerCounts[pk] += 1;
    }
  }

  function buildReplayPayload() {
    if (runReplayOverflowed || runReplayMoves.length === 0 || runReplayMoves.length > MAX_RECORDED_MOVES) return null;
    if (runIdleTicks < 0 || runIdleTicks > MAX_REPLAY_IDLE_TICKS) return null;
    return {
      v: 1,
      seed: currentRunSeed >>> 0,
      idle: runIdleTicks,
      moves: runReplayMoves,
    };
  }

  function worldCoordsForGrid(gx, gy, sampleOffset = 0) {
    const { grid } = sim.views();
    const h = Math.max(sampleTerrainHeight(grid, gx + sampleOffset, gy + sampleOffset), SEA_LEVEL);
    const wx = (gx - 32) * WORLD_SCALE, wz = (gy - 32) * WORLD_SCALE;
    return { wx, wy: Math.max(h * HEIGHT_SCALE, volcano.heightAt(wx, wz)), wz };
  }

  function writeWorldCoords(out, grid, gx, gy) {
    const h = Math.max(sampleTerrainHeight(grid, gx, gy), SEA_LEVEL);
    const wx = (gx - 32) * WORLD_SCALE;
    const wz = (gy - 32) * WORLD_SCALE;
    out.wx = wx;
    out.wy = Math.max(h * HEIGHT_SCALE, volcano.heightAt(wx, wz));
    out.wz = wz;
    return out;
  }

  function fire3DCelebrationBeams() {
    const spots = [
      [32, 32, 2], [20, 22, 0], [44, 22, 1], [44, 42, 3], [20, 42, 2],
    ];
    spots.forEach(([gx, gy, col], idx) => {
      setTimeout(() => {
        const pos = worldCoordsForGrid(gx, gy);
        spawnBeamVfx.trigger(pos.wx, pos.wy, pos.wz, col);
      }, idx * 140);
    });
  }

  const dockHostEl = document.getElementById('power-dock-host');
  const replayBarEl = document.createElement('div');
  replayBarEl.className = 'pb-replay-bar';
  replayBarEl.setAttribute('aria-hidden', 'true');
  document.body.appendChild(replayBarEl);

  function renderReplayBar() {
    if (!replayState) {
      if (replayBarEl.contains(document.activeElement)) resetBtn?.focus({ preventScroll: true });
      replayBarEl.classList.remove('is-open');
      replayBarEl.setAttribute('aria-hidden', 'true');
      dockHostEl?.classList.remove('is-replay-watching');
      document.body.classList.remove('is-replay-watching');
      return;
    }
    dockHostEl?.classList.add('is-replay-watching');
    document.body.classList.add('is-replay-watching');
    replayBarEl.classList.add('is-open');
    replayBarEl.setAttribute('aria-hidden', 'false');
    const safeName = String(replayState.name || 'Runner')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const statusLabel = replayState.done
      ? 'FINISHED'
      : (replayState.warmingTicksLeft > 0 ? 'LOADING' : (replayState.paused ? 'PAUSED' : 'REPLAY'));
    const pauseDisabled = replayState.done || replayState.warmingTicksLeft > 0 ? ' disabled' : '';
    const exitLabel = (replayState.fromDeepLink || replayState.done)
      ? `Beat ${formatRunTime(replayState.timeMs)} →`
      : 'Exit';
    replayBarEl.innerHTML = `
      <span class="pb-replay-pill${replayState.done ? ' is-done' : ''}"><span class="pb-replay-dot"></span>${statusLabel}</span>
      <span class="pb-replay-meta"><strong>#${replayState.rank} ${safeName}</strong> · ${formatRunTime(replayState.timeMs)}</span>
      <div class="pb-replay-actions">
        <button class="pb-replay-btn" type="button" data-action="pause" title="${replayState.paused ? 'Resume' : 'Pause'}" aria-label="${replayState.paused ? 'Resume replay' : 'Pause replay'}"${pauseDisabled}>${replayState.paused ? '▶' : '⏸'}</button>
        <button class="pb-replay-btn" type="button" data-action="speed" title="Toggle speed">${replayState.speed}×</button>
        <button class="pb-replay-btn" type="button" data-action="restart" title="Watch again" aria-label="Restart replay">↻</button>
        <button class="pb-replay-btn pb-replay-exit" type="button" data-action="exit">${exitLabel}</button>
      </div>
    `;
  }

  function finishReplayWarmup() {
    if (!replayState) return;
    const { meta, grid, agents } = sim.views();
    replayState.startTick = meta[0] >>> 0;
    lastResetGen = meta[16];
    lastComboSeq = meta[28] >>> 8;
    vortexSmoothArr.fill(0);
    vortexGenArr.fill(0);
    syncAllVisualsFromSim(meta, grid, agents, meta[0] >>> 0);
    accLocal = 0;
    renderReplayBar();
  }

  function stepReplayWarmup(budgetMs = 10) {
    if (!replayState || replayState.warmingTicksLeft <= 0) return;
    const deadline = performance.now() + budgetMs;
    while (replayState.warmingTicksLeft > 0) {
      sim.step();
      replayState.warmingTicksLeft -= 1;
      if (performance.now() >= deadline) break;
    }
    if (replayState.warmingTicksLeft <= 0) {
      finishReplayWarmup();
    }
  }

  replayBarEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn || !replayState) return;
    const act = btn.dataset.action;
    if (act === 'pause') {
      if (replayState.done || replayState.warmingTicksLeft > 0) return;
      replayState.paused = !replayState.paused;
      if (replayState.paused) audio.clear();
      renderReplayBar();
    } else if (act === 'speed') {
      replayState.speed = replayState.speed === 1 ? 2 : 1;
      renderReplayBar();
    } else if (act === 'restart') {
      startReplay(replayState.entry, replayState.replay, replayState.speed, replayState.fromDeepLink);
    } else if (act === 'exit') {
      exitReplay();
    }
  });

  function startReplay(entry, replay, speed = 1, fromDeepLink = false) {
    if (!replay || !Array.isArray(replay.moves) || replay.moves.length === 0) return;
    const isDeepLink = Boolean(fromDeepLink || pendingDeepLinkReplay);
    pendingDeepLinkReplay = false;
    hideControlHint();
    audio.clear();
    localResetSeq += 1;
    clearFinishSequence();
    clearComboToasts();
    volcanoVolleys.length = 0;
    meteorVfx.reset();
    blackholeVfx.reset();
    deathrayVfx.reset();
    camera.cancelCarve();
    lastRayCast = lastRayTick = -Infinity;
    vortexSmoothArr.fill(0);
    vortexGenArr.fill(0);
    clearWorldKillPoppers();
    celebrationFx.stop();
    if (runState === 'running' && runPowersUsed > 0 && !replayState) {
      flushRunTelemetry(false, true);
    }
    resetRunState();
    terrain.clearBlood();

    const seed = (Number(replay.seed) >>> 0) || 1;
    const idle = Math.max(0, Math.min(MAX_REPLAY_IDLE_TICKS, Math.trunc(Number(replay.idle) || 0)));
    sim.init(seed);
    const { meta, grid, agents } = sim.views();
    lastResetGen = meta[16];
    lastComboSeq = meta[28] >>> 8;
    syncAllVisualsFromSim(meta, grid, agents, 0);
    accLocal = 0;
    hoverHit = null;

    replayState = {
      entry,
      replay,
      rank: Math.max(1, Math.trunc(Number(entry?.rank) || 1)),
      name: String(entry?.name || 'Runner'),
      timeMs: Math.max(0, Number(entry?.timeMs) || 0),
      moves: replay.moves,
      execIdx: 0,
      visualSpawned: new Uint8Array(replay.moves.length),
      volcanoFirstShown: false,
      startTick: 0,
      warmingTicksLeft: idle,
      speed: speed === 2 ? 2 : 1,
      paused: false,
      fromDeepLink: isDeepLink,
      done: false,
    };

    if (timerEl) {
      timerEl.classList.remove('is-done');
      timerEl.classList.add('is-running');
      timerEl.textContent = '0.00s';
    }
    if (idle > 0) {
      stepReplayWarmup(10);
      if (replayState && replayState.warmingTicksLeft > 0) renderReplayBar();
    } else {
      finishReplayWarmup();
    }
  }

  function exitReplay() {
    if (!replayState) return;
    replayState = null;
    renderReplayBar();
    powerDock.setActivePower(activePower);
    resetIslandRun();
  }

  const leaderboard = createLeaderboardUI({
    onPlayAgain: () => resetIslandRun(),
    onWatchReplay: (entry, replay) => startReplay(entry, replay, 1),
    onTop10Celebrate: () => {
      celebrationFx.launchTop10();
      fire3DCelebrationBeams();
      audio.playTop10Celebration();
    },
  });

  // ── Fortnite-Style 3D World-Anchored Kill Poppers ─────────────────────────
  const KILL_POWER_META = {
    2: { icon: '⚡', label: 'LIGHTNING', accent: '#fbbf24' },
    3: { icon: '☄️', label: 'METEOR', accent: '#fb923c' },
    5: { icon: '🌪️', label: 'TORNADO', accent: '#a78bfa' },
    9: { icon: '✦', label: 'VOID', accent: '#a855f7' },
    10: { icon: '✴️', label: 'BEAM', accent: '#ff1757' },
  };

  const MAX_WORLD_POPPERS = 6;
  const worldPoppers = [];
  let activeKillPopper = null;

  function findNewestVortexSlot(meta, gx, gy) {
    let bestSlot = -1;
    let bestScore = -1e9;
    for (let k = 0; k < 128; k++) {
      const base = 32 + k * 3;
      const vt = (meta[base] >>> 0) & 0x1ff;
      if (vt === 0) continue;
      const vx = meta[base + 1] * 0.01;
      const vy = meta[base + 2] * 0.01;
      const d = Math.hypot(vx - gx, vy - gy);
      const score = vt - d * 18;
      if (score > bestScore) {
        bestScore = score;
        bestSlot = k;
      }
    }
    return bestSlot;
  }

  function clearWorldKillPoppers() {
    activeKillPopper = null;
    for (const p of worldPoppers) {
      if (p.bumpTimer) clearTimeout(p.bumpTimer);
      p.el.remove();
    }
    worldPoppers.length = 0;
  }

  function applyKillMagnitudeClass(popper, total) {
    popper.el.classList.toggle('is-big', total >= 80 && total < 220);
    popper.el.classList.toggle('is-mega', total >= 220);
  }

  function triggerPopperBump(popper) {
    popper.el.classList.add('is-bump');
    if (popper.bumpTimer) clearTimeout(popper.bumpTimer);
    popper.bumpTimer = setTimeout(() => {
      popper.el.classList.remove('is-bump');
      popper.bumpTimer = 0;
    }, 150);
  }

  function spawnMiniTickFloater(popper, delta, kind) {
    if (delta <= 0 || !popper.bodyEl) return;
    const tickEl = document.createElement('span');
    tickEl.className = `fn-tick ${kind === 'drown' ? 'fn-tick-drown' : 'fn-tick-burn'}`;
    tickEl.textContent = kind === 'drown' ? `+${delta} 🌊` : `+${delta} 🔥`;
    const spread = (Math.random() - 0.35) * 28;
    tickEl.style.setProperty('--dx0', `${Math.round(spread * 0.25)}px`);
    tickEl.style.setProperty('--dx1', `${Math.round(spread * 0.65 + 8)}px`);
    tickEl.style.setProperty('--dx2', `${Math.round(spread + 18)}px`);
    popper.bodyEl.appendChild(tickEl);
    setTimeout(() => tickEl.remove(), 540);
  }

  function renderPopperAdds(popper) {
    const key = `${popper.initial}|${popper.drowned}|${popper.burned}`;
    if (popper.lastAddsKey === key) return;
    popper.lastAddsKey = key;
    const parts = [];
    if (popper.drowned > 0) {
      parts.push(`<span class="fn-chip fn-chip-drown">+${popper.drowned.toLocaleString('en-US')} 🌊</span>`);
    }
    if (popper.burned > 0) {
      parts.push(`<span class="fn-chip fn-chip-burn">+${popper.burned.toLocaleString('en-US')} 🔥</span>`);
    }
    popper.addsEl.innerHTML = parts.join('');
  }

  function spawnWorldKillPopper(powerId, wx, wy, wz, gx, gy, initialKills, baseDrowned, baseBurned, resetGen, meta) {
    const info = KILL_POWER_META[powerId];
    if (!info || !worldKillLayer) return;
    const now = performance.now();

    if (activeKillPopper) {
      const prev = activeKillPopper;
      // A continuous sweep has one rolling total. Let the ordinary counter
      // update pick up the new direct kills and any delayed fire/drown ticks.
      if (powerId === 10 && prev.powerId === 10 && now - prev.lastCastAt < 230) {
        prev.initial += initialKills;
        prev.lastCastAt = now;
        prev.expiresAt = now + 1150;
        prev.wx = wx;
        prev.wy = wy;
        prev.wz = wz;
        return;
      }
      activeKillPopper = null;
      if (prev.waitingForKill || (powerId === 10 && prev.powerId === 5 &&
          Math.hypot(prev.wx - wx, prev.wz - wz) < 16.5)) {
        if (prev.bumpTimer) clearTimeout(prev.bumpTimer);
        prev.el.remove();
        const idx = worldPoppers.indexOf(prev);
        if (idx >= 0) worldPoppers.splice(idx, 1);
      } else {
        prev.frozen = true;
        if (prev.displayTotal < prev.targetTotal) {
          prev.displayTotal = prev.targetTotal;
          prev.countEl.textContent = prev.targetTotal.toLocaleString('en-US');
        }
        prev.expiresAt = Math.min(prev.expiresAt, now + 450);
      }
    }

    while (worldPoppers.length >= MAX_WORLD_POPPERS) {
      const oldest = worldPoppers.shift();
      if (oldest.bumpTimer) clearTimeout(oldest.bumpTimer);
      oldest.el.remove();
    }

    const el = document.createElement('div');
    el.className = initialKills > 0 ? 'fn-kill' : 'fn-kill is-waiting';
    el.style.setProperty('--fn-accent', info.accent);
    el.innerHTML = `
      <div class="fn-kill-body">
        <div class="fn-main">
          <span class="fn-icon">${info.icon}</span>
          <span class="fn-count">${initialKills.toLocaleString('en-US')}</span>
        </div>
        <div class="fn-adds"></div>
      </div>
    `;
    worldKillLayer.appendChild(el);

    const popper = {
      el,
      bodyEl: el.querySelector('.fn-kill-body'),
      countEl: el.querySelector('.fn-count'),
      addsEl: el.querySelector('.fn-adds'),
      powerId,
      icon: info.icon,
      label: info.label,
      wx,
      wy,
      wz,
      vortexSlot: powerId === 5 ? findNewestVortexSlot(meta, gx, gy) : -1,
      initial: initialKills,
      baseDrowned,
      baseBurned,
      resetGen,
      drowned: 0,
      burned: 0,
      pendingDrownFloater: 0,
      pendingBurnFloater: 0,
      lastFloaterAt: now,
      displayTotal: initialKills,
      targetTotal: initialKills,
      createdAt: now,
      lastCastAt: now,
      side: 1,
      expiresAt: now + (initialKills > 0 ? 1150 : 2200),
      fadeStartedAt: 0,
      frozen: false,
      waitingForKill: initialKills === 0,
      shatter: false,
      lastAddsKey: '',
      lastTickRollAt: now,
      bumpTimer: 0,
      screenX: -999,
      screenY: -999,
    };

    applyKillMagnitudeClass(popper, initialKills);
    renderPopperAdds(popper);
    if (initialKills > 0) triggerPopperBump(popper);
    if (lastMatrices) positionWorldPopper(popper, lastMatrices.viewProj, now);

    worldPoppers.push(popper);
    activeKillPopper = popper;
  }

  function positionWorldPopper(popper, vp, now) {
    const ageSec = Math.max(0, (now - popper.createdAt) * 0.001);
    const liftY = (popper.powerId === 5 || popper.powerId >= 9 ? 9.5 : 3.2) + Math.min(2.4, ageSec * 1.15);
    const p = projectPoint(vp, popper.wx, popper.wy + liftY, popper.wz, viewW, viewH);
    if (!p || p.w <= 1e-4) {
      if (popper.lastOp !== 0) {
        popper.lastOp = 0;
        popper.el.style.opacity = '0';
      }
      return;
    }
    const padX = Math.min(72, viewW * 0.16);
    const minY = viewW <= 720 ? 172 : 148;
    let offset = 0;
    if (popper.powerId === 10) {
      // Switch shoulders only at a screen edge to avoid flicker near center.
      const room = Math.min(113, viewW * .26);
      if (p.x > viewW - padX - room) popper.side = -1;
      else if (p.x < padX + room) popper.side = 1;
      offset = popper.side * room;
    }
    const sx = Math.round(Math.max(padX, Math.min(viewW - padX, p.x + offset)) * 2) * 0.5;
    const sy = Math.round(Math.max(minY, Math.min(viewH - (viewW <= 560 ? 168 : 134), p.y)) * 2) * 0.5;
    popper.screenX = sx;
    popper.screenY = sy;
    if (popper.lastOp !== 1) {
      popper.lastOp = 1;
      popper.el.style.opacity = '1';
    }
    if (popper.lastTx !== sx || popper.lastTy !== sy) {
      popper.lastTx = sx;
      popper.lastTy = sy;
      popper.el.style.transform = `translate3d(${sx}px, ${sy}px, 0)`;
    }
  }

  function updateWorldKillPoppers(meta, grid, vp, now) {
    if (worldPoppers.length === 0) return;

    if (activeKillPopper) {
      const p = activeKillPopper;
      if (meta[16] !== p.resetGen) {
        clearWorldKillPoppers();
        return;
      }

      if (p.vortexSlot >= 0) {
        const vb = 32 + p.vortexSlot * 3;
        if (((meta[vb] >>> 0) & 0x1ff) > 0) {
          const vgx = meta[vb + 1] * 0.01;
          const vgy = meta[vb + 2] * 0.01;
          const vh = Math.max(sampleTerrainHeight(grid, vgx, vgy), SEA_LEVEL);
          p.wx = (vgx - 32) * WORLD_SCALE;
          p.wz = (vgy - 32) * WORLD_SCALE;
          p.wy = Math.max(vh * HEIGHT_SCALE, volcano.heightAt(p.wx, p.wz));
        }
      }

      const curDrowned = meta[13] >>> 0;
      const curBurned = meta[14] >>> 0;
      const drowned = curDrowned >= p.baseDrowned ? (curDrowned - p.baseDrowned) : 0;
      const burned = curBurned >= p.baseBurned ? (curBurned - p.baseBurned) : 0;
      const deltaDrown = drowned - p.drowned;
      const deltaBurn = burned - p.burned;
      const nextTarget = p.initial + drowned + burned;

      if (nextTarget > p.targetTotal) {
        const wasWaiting = p.waitingForKill;
        if (wasWaiting) {
          p.waitingForKill = false;
          p.createdAt = now;
          p.expiresAt = now + 1150;
          p.displayTotal = nextTarget;
          p.countEl.textContent = nextTarget.toLocaleString('en-US');
          p.el.classList.remove('is-waiting');
        }
        p.drowned = drowned;
        p.burned = burned;
        p.targetTotal = nextTarget;
        if (!wasWaiting && deltaDrown > 0) p.pendingDrownFloater += deltaDrown;
        if (!wasWaiting && deltaBurn > 0) p.pendingBurnFloater += deltaBurn;
        renderPopperAdds(p);
        applyKillMagnitudeClass(p, nextTarget);
        triggerPopperBump(p);
      }

      if ((p.pendingDrownFloater > 0 || p.pendingBurnFloater > 0) && (now - p.lastFloaterAt) >= 90) {
        if (p.pendingDrownFloater > 0) {
          spawnMiniTickFloater(p, p.pendingDrownFloater, 'drown');
          p.pendingDrownFloater = 0;
        }
        if (p.pendingBurnFloater > 0) {
          spawnMiniTickFloater(p, p.pendingBurnFloater, 'burn');
          p.pendingBurnFloater = 0;
        }
        p.lastFloaterAt = now;
      }

      if (p.displayTotal < p.targetTotal && (now - p.lastTickRollAt) >= 16) {
        const diff = p.targetTotal - p.displayTotal;
        const inc = diff <= 4 ? 1 : Math.ceil(diff * 0.45);
        p.displayTotal = Math.min(p.targetTotal, p.displayTotal + inc);
        p.lastTickRollAt = now;
        p.countEl.textContent = p.displayTotal.toLocaleString('en-US');
      }
    }

    for (let i = worldPoppers.length - 1; i >= 0; i--) {
      const p = worldPoppers[i];
      positionWorldPopper(p, vp, now);
      if (!p.fadeStartedAt && now >= p.expiresAt) {
        if (p.waitingForKill) {
          if (p.bumpTimer) clearTimeout(p.bumpTimer);
          p.el.remove();
          worldPoppers.splice(i, 1);
          if (activeKillPopper === p) activeKillPopper = null;
          continue;
        }
        if (p.displayTotal < p.targetTotal) {
          p.displayTotal = p.targetTotal;
          p.countEl.textContent = p.targetTotal.toLocaleString('en-US');
        }
        p.fadeStartedAt = now;
        p.el.classList.add('is-fading');
        if (activeKillPopper === p) activeKillPopper = null;
      }
      if (p.fadeStartedAt && (now - p.fadeStartedAt) >= 260) {
        if (p.bumpTimer) clearTimeout(p.bumpTimer);
        p.el.remove();
        worldPoppers.splice(i, 1);
      }
    }
  }

  let lastAliveStr = '';
  let lastTimerStr = '';
  let lastTechStr = '';
  function updateHud(meta, stepMs, fps, now) {
    const alive = meta[3] >>> 0;
    if (aliveEl) {
      const aliveStr = alive.toLocaleString('en-US');
      if (aliveStr !== lastAliveStr) {
        lastAliveStr = aliveStr;
        aliveEl.textContent = aliveStr;
      }
    }
    if (timerEl) {
      let nextTimer = null;
      if (replayState) {
        if (replayState.done) {
          nextTimer = formatRunTime(replayState.timeMs);
        } else if (replayState.warmingTicksLeft > 0) {
          nextTimer = '0.00s';
        } else {
          const relTicks = Math.max(0, (meta[0] >>> 0) - replayState.startTick);
          const ms = Math.min(replayState.timeMs || Infinity, Math.round((relTicks / 30) * 1000));
          nextTimer = formatRunTime(ms);
        }
      } else if (runState === 'running') {
        const relTicks = Math.max(0, (meta[0] >>> 0) - runStartTick);
        nextTimer = formatRunTime(Math.round((relTicks / 30) * 1000));
      }
      if (nextTimer !== null && nextTimer !== lastTimerStr) {
        lastTimerStr = nextTimer;
        timerEl.textContent = nextTimer;
      }
    }
    if (techStats && viewW > 1320) {
      const techStr = `${lastAliveStr || alive.toLocaleString('en-US')} · ${stepMs.toFixed(2)}ms · ${Math.round(fps)}fps · 18KB`;
      if (techStr !== lastTechStr) {
        lastTechStr = techStr;
        techStats.textContent = techStr;
      }
    }
  }

  // 5. State, Hover Reticle & Responsive Canvas
  let activePower = 3; // Start with Meteor armed so players immediately blast islanders!
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  const MAX_DPR = DEVICE_KIND === 'mobile' ? 1.5 : 1.75;
  let dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  let canvasRect = { left: 0, top: 0, width: viewW, height: viewH };
  let lastMatrices = null;
  let hoverHit = null;
  let terrainDirty = true;
  let propsDirty = true;
  let pendingTerrainUpload = 0;
  let pendingFirestormSync = 0;
  let pendingPropSync = 0;
  let pendingHudSync = 0;
  let prevTerrainFxActive = false;
  let prevBurningCount = 0;
  let lastResetGen = 0;

  function syncAllVisualsFromSim(meta, grid, agents, tickVal) {
    lastTerrainSyncTick = tickVal;
    lastFirestormSyncTick = tickVal;
    lastPropSyncTick = tickVal;
    terrain.updateTextures(grid);
    firestormVfx.syncFromGrid(grid);
    props.syncFromGrid(grid, tickVal);
    islanders.syncAgents(agents, NUM_AGENTS, true);
    popSparks.reset(agents, NUM_AGENTS);
    terrainDirty = false;
    propsDirty = false;
    pendingTerrainUpload = 0;
    pendingFirestormSync = 0;
    pendingPropSync = 0;
    prevBurningCount = meta ? (meta[17] >>> 0) : 0;
    prevTerrainFxActive = Boolean(meta && ((meta[17] >>> 0) > 0 || (meta[18] >>> 0) > 0));
    lastAliveStr = '';
    lastTimerStr = '';
  }

  let resizeRaf = 0;
  let resizeSettleTimer = 0;
  let matricesViewportDirty = false;
  function syncViewportSize(force = false) {
    const r = glCanvas.getBoundingClientRect();
    const w = r.width > 0 ? r.width : window.innerWidth;
    const h = r.height > 0 ? r.height : window.innerHeight;
    const nextDpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const pw = Math.max(1, Math.round(w * nextDpr));
    const ph = Math.max(1, Math.round(h * nextDpr));
    canvasRect = { left: r.left, top: r.top, width: w, height: h };
    if (
      !force &&
      glCanvas.width === pw &&
      glCanvas.height === ph &&
      Math.abs(viewW - w) < 0.5 &&
      Math.abs(viewH - h) < 0.5 &&
      dpr === nextDpr
    ) {
      return false;
    }
    viewW = w;
    viewH = h;
    dpr = nextDpr;
    glCanvas.width = pw;
    glCanvas.height = ph;
    fxCanvas.width = pw;
    fxCanvas.height = ph;
    matricesViewportDirty = true;
    return true;
  }
  function scheduleResizeSync() {
    syncViewportSize();
    if (!resizeRaf) {
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        syncViewportSize();
      });
    }
    if (resizeSettleTimer) clearTimeout(resizeSettleTimer);
    // Catch delayed WebKit layout settles after fold/unfold or orientation animations.
    resizeSettleTimer = setTimeout(() => {
      resizeSettleTimer = 0;
      syncViewportSize();
    }, 220);
  }
  window.addEventListener('resize', scheduleResizeSync);
  window.addEventListener('orientationchange', scheduleResizeSync);
  window.addEventListener('pageshow', scheduleResizeSync);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', scheduleResizeSync);
    window.visualViewport.addEventListener('scroll', scheduleResizeSync);
  }
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(scheduleResizeSync);
    ro.observe(glCanvas);
  }
  syncViewportSize(true);

  function firePowerVisualsAndSim(powerId, arg, gx, gy, pulseDock = true, isVolcanoBomb = false, isReplay = false) {
    const qx10 = Math.max(30, Math.min(610, Math.round(gx * 10)));
    const qy10 = Math.max(30, Math.min(610, Math.round(gy * 10)));
    const qx = qx10 / 10;
    const qy = qy10 / 10;
    const point = worldCoordsForGrid(qx, qy, powerId >= 9 ? TERRAIN_TEXEL_OFFSET : 0);
    const { wx, wy, wz } = point;

    const preMeta = sim.views().meta;
    if (!isReplay && runState === 'running' && POWER_METRIC_KEY[powerId]) {
      if (runReplayMoves.length < MAX_RECORDED_MOVES) {
        const relTick = Math.max(0, (preMeta[0] >>> 0) - runStartTick);
        runReplayMoves.push([relTick, powerId, qx10, qy10, isVolcanoBomb ? 1 : 0]);
      } else {
        runReplayOverflowed = true;
      }
    }
    const preDirect = preMeta[15] >>> 0;
    const preDrowned = preMeta[13] >>> 0;
    const preBurned = preMeta[14] >>> 0;
    const preHole = preMeta[25];
    const preCombo = preMeta[28];
    const volcanoSpent = preMeta[31];
    // Track which tornado slot PWR_VORTEX will occupy (first free, else lowest timer)
    // so reused slots fade in cleanly and get a distinct Prism Beam identity.
    let spawnedVortexSlot = -1;
    if (powerId === 5) {
      let bestSlot = 0;
      let minT = 0xffffffff;
      for (let k = 0; k < MAX_VORTICES; k++) {
        const tCur = preMeta[VORTEX_META_BASE + k * 3] & 511;
        if (tCur === 0) {
          bestSlot = k;
          break;
        }
        if (tCur < minT) {
          minT = tCur;
          bestSlot = k;
        }
      }
      spawnedVortexSlot = bestSlot;
    }
    // Snapshot active tornado slots BEFORE sim.power(10, ...) because Prism Beam
    // drains 60 ticks and may clear a vortex on its final burnout cast.
    let prePrisms = null;
    if (powerId === 10) {
      const f = Math.fround;
      const px = Math.max(4.5, Math.min(59.5, qx));
      const py = Math.max(4.5, Math.min(59.5, qy));
      for (let k = 0; k < MAX_VORTICES; k++) {
        const base = VORTEX_META_BASE + k * 3;
        if (!(preMeta[base] & 511)) continue;
        const tx = preMeta[base + 1], ty = preMeta[base + 2];
        const dx = f(f(tx * f(.01)) - f(px)), dy = f(f(ty * f(.01)) - f(py));
        if (f(f(dx * dx) + f(dy * dy)) >= 120) continue;
        if (!prePrisms) prePrisms = [];
        prePrisms.push({ slot: vortexGenArr[k] || (k + 1), tx, ty });
        if (prePrisms.length >= 3) break;
      }
    }
    sim.power(powerId, arg, qx, qy);
    if (spawnedVortexSlot >= 0) {
      vortexSmoothArr[spawnedVortexSlot] = 0;
      vortexGenArr[spawnedVortexSlot] = ++vortexGenSeq;
    }
    const postMeta = sim.views().meta;
    terrainDirty = true;
    if (powerId === 3 || powerId === 6 || powerId === 8 || powerId === 10) propsDirty = true;

    if (KILL_POWER_META[powerId] && powerId !== 9) {
      const postDirect = postMeta[15] >>> 0;
      const initialKills = postDirect >= preDirect ? (postDirect - preDirect) : 0;
      if (powerId === 3 && initialKills > 0) {
        terrain.addBloodBlast(qx, qy, initialKills);
      }
      spawnWorldKillPopper(powerId, wx, wy, wz, qx, qy, initialKills, preDrowned, preBurned, postMeta[16], postMeta);
    } else if (powerId === 8) {
      clearWorldKillPoppers();
      resetRunState();
    }

    if (pulseDock && POWER_METRIC_KEY[powerId]) powerDock.pulseButton(powerId);
    if (powerId === 1) {
      spawnBeamVfx.trigger(wx, wy, wz, 3);
    } else if (powerId === 7) {
      spawnBeamVfx.trigger(wx, wy, wz, 2);
      audio.playTikiParty();
    } else if (powerId === 2) {
      lightningVfx.trigger(wx, wy, wz, [1.0, 0.90, 0.35]);
      audio.playLightning();
    } else if (powerId === 3) {
      audio.playMeteorImpact();
    } else if (powerId === 5) {
      audio.playVortex();
    } else if (powerId === 8) {
      audio.playReset();
    } else if (powerId === 9) {
      hoverHit = null;
      const center = worldCoordsForGrid(postMeta[26] * .01, postMeta[27] * .01, TERRAIN_TEXEL_OFFSET);
      blackholeVfx.open(center, ((postMeta[25] >>> 9) & 7) === 1);
      audio.playBlackHole();
    } else if (powerId === 10) {
      const px = Math.max(4.5, Math.min(59.5, qx));
      const py = Math.max(4.5, Math.min(59.5, qy));
      deathrayVfx.fire(worldCoordsForGrid(px, py, TERRAIN_TEXEL_OFFSET));
      audio.playDeathRay();
    }

    // The simulation exposes only the last combo. Resolve all simultaneous
    // refractions and the timer edge before another cast or sim step can
    // move a vortex, replace the singularity, or overwrite the event.
    const combo = preCombo !== postMeta[28] ? postMeta[28] & 255 : 0;
    // Fire emits plasma after eruption, meteor emits it before eruption
    // or shatter. In either order both state changes must be displayed.
    if (combo !== 4 && !volcanoSpent && postMeta[31]) triggerComboCelebration(4, 32, 32);
    if (combo !== 9 && ((preHole >>> 9) & 7) !== 1 && ((postMeta[25] >>> 9) & 7) === 1) {
      triggerComboCelebration(9, postMeta[26] * .01, postMeta[27] * .01);
    }
    if (powerId === 3 && (postMeta[25] & 511)) {
      const { wy } = worldCoordsForGrid(postMeta[26] * .01, postMeta[27] * .01, TERRAIN_TEXEL_OFFSET);
      blackholeVfx.setGround(wy);
    }
    let prisms = 0, lensed = false;
    if (powerId === 10) {
      if (prePrisms) {
        for (let i = 0; i < prePrisms.length; i++) {
          const pr = prePrisms[i];
          triggerComboCelebration(8, pr.tx * .01, pr.ty * .01, pr.slot);
          prisms++;
        }
      }
      if ((preHole & 511) && !(postMeta[25] & 511)) {
        triggerComboCelebration(10, postMeta[26] * .01, postMeta[27] * .01);
        lensed = true;
      }
    }
    if (combo) {
      lastComboSeq = postMeta[28] >>> 8;
      if (!(combo === 8 && prisms) && !(combo === 10 && lensed)) {
        triggerComboCelebration(combo, postMeta[29] * .01, postMeta[30] * .01);
      }
    }
  }

  function triggerPower(powerId, gx, gy, pulseDock = true) {
    if (replayState || runState === 'finishing' || runState === 'done') return;
    if (powerId !== 8 && (gx < 3 || gx > 61 || gy < 3 || gy > 61)) return;
    const qx = Math.round(gx * 10) / 10;
    const qy = Math.round(gy * 10) / 10;
    startRunIfNeeded(powerId);

    if (powerId === 3) {
      const { wx, wy, wz } = worldCoordsForGrid(qx, qy);
      const spawnSeq = localResetSeq;
      audio.playMeteorLaunch();
      powerDock.pulseButton(3);
      meteorVfx.spawn(wx, wy, wz, 0.28, () => {
        if (spawnSeq !== localResetSeq || runState !== 'running' || replayState) return;
        firePowerVisualsAndSim(3, 0, qx, qy, true, false, false);
      });
    } else {
      firePowerVisualsAndSim(powerId, 0, qx, qy, pulseDock, false, false);
    }
  }

  function clearFinishSequence() {
    if (finishRevealTimer) {
      clearTimeout(finishRevealTimer);
      finishRevealTimer = 0;
    }
    if (finishSavedCam) camera.endShot(finishSavedCam);
    finishSavedCam = null;
    finishState = null;
    slowMoScale = 1.0;
    hasVictim = false;
    document.body.classList.remove('is-finishing');
    title.hide();
    celebrationFx.releaseSlowMo();
  }

  // Prefer the player's current heading, unless the volcano or a hillside
  // would stand between the lens and the islander at the low final pitch.
  function killHeading({ wx, wy, wz }) {
    const yaw = camera.state.yaw;
    for (const turn of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8, 2.4, -2.4, Math.PI]) {
      const angle = yaw + turn;
      let clear = true;
      for (let d = 1; d <= 11; d++) {
        const gx = (wx + d * Math.sin(angle)) / WORLD_SCALE + 32;
        const gy = (wz + d * Math.cos(angle)) / WORLD_SCALE + 32;
        if (worldCoordsForGrid(gx, gy, TERRAIN_TEXEL_OFFSET).wy > wy + d * Math.tan(0.32) - 0.24) {
          clear = false;
          break;
        }
      }
      if (clear) return angle;
    }
    return yaw;
  }

  function startFinishSequence(finalMs, powersUsed, replayPayload, runToken) {
    const seq = localResetSeq;
    runState = 'finishing';
    if (runToken) runTokenSubmitted = true;
    hoverHit = null;
    hideControlHint();
    clearComboToasts();
    if (leaderboard.isOpen()) leaderboard.close();

    const startedAt = performance.now();
    // Use the same texel centers as the rendered islander, even on a slope.
    const killPos = worldCoordsForGrid(hasVictim ? lastVictim[0] : 32, hasVictim ? lastVictim[1] : 32, TERRAIN_TEXEL_OFFSET);
    killPos.wy += 0.55; // center of the model and arterial burst
    killPos.yaw = killHeading(killPos);
    finishSavedCam = camera.beginShot(killPos, killPos.yaw, startedAt);
    slowMoScale = 0.03;
    // Hold just the final islander's render instance through the dolly.
    // The simulation, score and replay have already finished.
    if (hasVictim) {
      lastVictim[5] = 4; // tumbling
      lastVictim[6] = 1;
      islanders.syncAgents(lastVictim, 1);
    }
    clearWorldKillPoppers();
    audio.playFinalKillSlowMo();
    document.body.classList.add('is-finishing');
    title.hide();

    const runSummary = getRunSummary();
    const state = {
      startedAt,
      killPos,
      burst: false,
      titleShown: false,
      revealing: false,
      minMs: 4100,
      maxWaitMs: 5600,
      prepared: null,
      settled: false,
      timedOut: false,
      fallbackFinalMs: finalMs,
      powersUsed,
      replayPayload,
      runToken,
      runSummary,
    };
    finishState = state;

    leaderboard.prepareRunComplete(finalMs, powersUsed, replayPayload, runToken, runSummary).then((prepared) => {
      if (seq !== localResetSeq) return;
      state.prepared = prepared;
      state.settled = true;
      if (prepared?.finalTimeMs && Number.isFinite(prepared.finalTimeMs)) {
        const formatted = formatRunTime(prepared.finalTimeMs);
        runFinalMs = prepared.finalTimeMs;
        if (finishState === state && state.titleShown) title.setTime(formatted);
        if (timerEl) timerEl.textContent = formatted;
      }
      // Late settlement after maxWaitMs timeout: seamlessly refresh the still-open completion modal
      if (state.timedOut && runState === 'done' && leaderboard.isOpen()) {
        leaderboard.presentPreparedRunComplete(prepared);
      }
    });
  }

  function revealFinishedRun(state) {
    if (!state || state.revealing) return;
    state.revealing = true;
    const seq = localResetSeq;
    finishState = null;
    runState = 'done';
    title.fadeOut();
    if (finishRevealTimer) clearTimeout(finishRevealTimer);
    finishRevealTimer = setTimeout(() => {
      finishRevealTimer = 0;
      if (seq !== localResetSeq || runState !== 'done') return;
      const prepared = state.prepared;
      if (!prepared) state.timedOut = true;
      popSparks.reset(sim.views().agents, NUM_AGENTS);
      if (finishSavedCam) {
        camera.endShot(finishSavedCam);
        finishSavedCam = null;
      }
      document.body.classList.remove('is-finishing');
      celebrationFx.stop();

      const toPresent = prepared || leaderboard.buildTimeoutFallback(
        state.fallbackFinalMs,
        state.powersUsed,
        state.replayPayload,
        state.runToken,
        state.runSummary,
      );
      const res = leaderboard.presentPreparedRunComplete(toPresent);
      if (!res?.projectedTop10) {
        celebrationFx.launchClear();
        audio.playVictory();
      }
    }, 170);
  }

  function trySkipFinishSequence() {
    if (!finishState || finishState.revealing) return;
    const elapsed = performance.now() - finishState.startedAt;
    if (elapsed < 1350) return;
    if (finishState.settled || elapsed >= 1800) {
      revealFinishedRun(finishState);
    }
  }

  finishBannerEl?.addEventListener('click', trySkipFinishSequence);

  function resetIslandRun() {
    localResetSeq += 1;
    clearFinishSequence();
    clearComboToasts();
    celebrationFx.stop();
    volcanoVolleys.length = 0;
    meteorVfx.reset();
    blackholeVfx.reset();
    deathrayVfx.reset();
    camera.cancelCarve();
    lastRayCast = lastRayTick = -Infinity;
    vortexSmoothArr.fill(0);
    vortexGenArr.fill(0);
    if (replayState) {
      replayState = null;
      renderReplayBar();
      powerDock.setActivePower(activePower);
    }
    if (runState === 'running' && runPowersUsed > 0) {
      flushRunTelemetry(false, true);
    }
    clearWorldKillPoppers();
    resetRunState();
    terrain.clearBlood();
    const freshToken = popFreshPrefetchedToken();
    const canKeepCurrent = Boolean(
      currentRunToken && !runTokenSubmitted && (Date.now() - currentRunToken.issuedAt) <= 1_500_000,
    );
    if (freshToken) {
      currentRunToken = freshToken;
      runTokenSubmitted = false;
      currentRunSeed = currentRunToken.seed;
      ensureTokenPrefetch(2);
    } else if (canKeepCurrent) {
      currentRunSeed = currentRunToken.seed;
      ensureTokenPrefetch(2);
    } else {
      currentRunToken = null;
      runTokenSubmitted = false;
      currentRunSeed = ((Math.random() * 0xffff_fffe) >>> 0) + 1;
      ensureTokenPrefetch(2);
    }
    sim.init(currentRunSeed);
    const { meta, grid, agents } = sim.views();
    lastResetGen = meta[16];
    lastComboSeq = 0;
    syncAllVisualsFromSim(meta, grid, agents, 0);
    audio.playReset();
  }

  window.addEventListener('pagehide', (e) => {
    if (e.persisted) return;
    if (runState === 'running' && runPowersUsed > 0) {
      flushRunTelemetry(false, true);
    }
  });

  // 6. Camera + Buttons + Tactile Vector Toy Dock
  let lastRayCast = -Infinity, lastRayTick = -Infinity;
  function canAim() {
    return lastMatrices && activePower && !leaderboard.isOpen() && !replayState && runState !== 'finishing' && runState !== 'done';
  }
  function aim(cx, cy) {
    if (cx == null || cy == null || !canAim()) return null;
    const r = glCanvas.getBoundingClientRect();
    const rw = r.width > 0 ? r.width : viewW;
    const rh = r.height > 0 ? r.height : viewH;
    const aspectDrift = rh > 0 && Math.abs(lastMatrices.aspect - rw / rh) > 1e-3;
    if (
      matricesViewportDirty ||
      aspectDrift ||
      Math.abs(rw - viewW) > 0.5 ||
      Math.abs(rh - viewH) > 0.5 ||
      Math.abs(r.left - canvasRect.left) > 0.5 ||
      Math.abs(r.top - canvasRect.top) > 0.5
    ) {
      syncViewportSize();
      lastMatrices = camera.getMatrices(viewW, viewH);
      matricesViewportDirty = false;
    }
    return raycastIsland(lastMatrices.invViewProj, cx - r.left, cy - r.top,
      rw, rh, sim.views().grid, models.volcano);
  }
  const camera = createCamera3D(glCanvas, {
    summitY: VOLCANO_ORIGIN.wy,
    onTap(cx, cy) {
      const hit = aim(cx, cy);
      if (hit) triggerPower(activePower, hit.gx, hit.gy);
    },
    onHover(cx, cy) { hoverHit = aim(cx, cy); },
    canCarve: () => activePower === 10 && canAim(),
    onCarveEnd: () => audio.stopDeathRay(),
    onCarve(cx, cy) {
      hoverHit = null;
      hideControlHint();
      const hit = aim(cx, cy);
      if (!hit || hit.gx < 3 || hit.gx > 61 || hit.gy < 3 || hit.gy > 61) return;
      audio.keepDeathRayAlive();
      const now = performance.now();
      // The wall clock sets the feel. The three-tick minimum also keeps
      // holds legal on devices where the simulation falls behind real time.
      if (now - lastRayCast >= 115 && sim.views().meta[0] - lastRayTick >= 3) {
        triggerPower(10, hit.gx, hit.gy, now - lastRayCast > 240);
        lastRayCast = now;
        lastRayTick = sim.views().meta[0];
      }
      const px = Math.max(4.5, Math.min(59.5, hit.gx));
      const py = Math.max(4.5, Math.min(59.5, hit.gy));
      const tracked = worldCoordsForGrid(px, py, TERRAIN_TEXEL_OFFSET);
      deathrayVfx.track(tracked.wx, tracked.wz);
      if (activeKillPopper?.powerId === 10) {
        activeKillPopper.wx = tracked.wx;
        activeKillPopper.wy = tracked.wy;
        activeKillPopper.wz = tracked.wz;
      }
    },
  });
  camera.reset(viewW < viewH);
  camera.setAutoOrbit(false);

  leaderboardBtn?.addEventListener('click', () => {
    if (runState === 'finishing' || runState === 'done') return;
    hideControlHint();
    leaderboard.openLeaderboard();
  });

  const SOUND_STORAGE_KEY = 'bloodbath_sound_v1';
  function syncSoundButton(enabled) {
    if (!soundBtn) return;
    soundBtn.classList.toggle('is-muted', !enabled);
    soundBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    soundBtn.setAttribute('title', enabled ? 'Mute sound' : 'Unmute sound');
  }
  let initialSoundOn = false;
  try {
    initialSoundOn = localStorage.getItem(SOUND_STORAGE_KEY) === '1';
  } catch {}
  audio.setEnabled(initialSoundOn, false);
  syncSoundButton(initialSoundOn);

  soundBtn?.addEventListener('click', () => {
    const next = !audio.isEnabled();
    audio.setEnabled(next, true);
    syncSoundButton(next);
    try {
      localStorage.setItem(SOUND_STORAGE_KEY, next ? '1' : '0');
    } catch {}
    if (next) audio.playSelectPower();
  });

  resetBtn?.addEventListener('click', () => {
    resetIslandRun();
  });

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
    if (finishState && (e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault();
      trySkipFinishSequence();
      return;
    }
    if ((e.key === 'r' || e.key === 'R') && !leaderboard.isOpen() && runState !== 'finishing') {
      e.preventDefault();
      resetIslandRun();
    }
  });

  const powerDock = createPowerDock3D(document.getElementById('power-dock-host'), {
    onSelectPower: (id) => {
      if (runState === 'finishing' || runState === 'done' || replayState) return;
      camera.cancelCarve();
      activePower = id;
      audio.playSelectPower();
      if (id === 10 && !beamHintShown) {
        beamHintShown = true;
        showControlHint('Hold & drag to sweep Beam', 2800);
      }
    },
  });
  powerDock.setActivePower(activePower);

  // Subtle initial onboarding hint or ?replay=<id> deep-link playback
  {
    const urlParams = new URLSearchParams(window.location.search);
    const replayParam = urlParams.get('replay');
    const hasXAuth = urlParams.has('x_auth');
    if (!hasXAuth && replayParam && /^[A-Za-z0-9_-]{4,64}$/.test(replayParam)) {
      pendingDeepLinkReplay = true;
      try {
        window.history.replaceState({}, '', window.location.pathname + window.location.hash);
      } catch {}
      leaderboard.watchReplayById(replayParam).then((ok) => {
        if (!ok) {
          pendingDeepLinkReplay = false;
          if (runState === 'ready' && !leaderboard.isOpen()) {
            showControlHint('Tap island to cast · Drag to orbit');
          }
        }
      });
    } else if (!hasXAuth) {
      showControlHint('Tap island to cast · Drag to orbit');
    }
  }

  // Lightweight frame-time tracking
  const frameMsRing = new Float32Array(120);
  let frameMsIdx = 0;
  let frameMsCount = 0;

  // Sync initial terrain, props & living islanders
  terrain.updateTextures(sim.views().grid);
  props.syncFromGrid(sim.views().grid, 0);
  islanders.syncAgents(sim.views().agents, NUM_AGENTS, true);
  popSparks.reset(sim.views().agents, NUM_AGENTS);
  if (aliveEl) {
    lastAliveStr = (sim.views().meta[3] >>> 0).toLocaleString('en-US');
    aliveEl.textContent = lastAliveStr;
  }
  terrainDirty = false;
  propsDirty = false;
  prevTerrainFxActive = false;
  prevBurningCount = 0;
  lastResetGen = sim.views().meta[16];

  // Eagerly compile & cache ALL VFX GPU pipelines inside a 1x1 scissor box at startup
  // so the first cast of EVERY power runs with ZERO Metal/ANGLE PSO stutter!
  {
    const warmMats = camera.getMatrices(viewW, viewH);
    const warmH = terrain.getHeightTex();
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 1, 1);
    blackholeVfx.warm(warmMats, warmH);
    meteorVfx.warm(warmMats.viewProj, warmMats.right, warmMats.up);
    vortexVfx.warm(warmMats.viewProj, warmMats.right, warmMats.up);
    lightningVfx.warm(warmMats.viewProj, warmMats.right, warmMats.up);
    firestormVfx.warm(warmMats.viewProj, warmMats.right, warmMats.up);
    gl.disable(gl.SCISSOR_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }

  // 7. Silky-Smooth 120fps Master 3D Speedrun Loop
  let lastTs = performance.now();
  let fpsEma = 60;
  let frameNum = 0;
  let accLocal = 0;
  const stormZapSlots = [];
  const activeParties = [];
  const partyPool = Array.from({ length: MAX_PARTIES }, () => ({ wx: 0, wy: 0, wz: 0 }));
  const vortexBatchList = Array.from({ length: MAX_VORTICES }, () => ({ wx: 0, wy: 0, wz: 0, active: 0, time: 0, elem: 0 }));
  const scratchCoord = { wx: 0, wy: 0, wz: 0 };
  let lastComboSeq = (sim.views().meta[28] >>> 8);
  let lastStormZapAt = 0;
  let lastRaveBeamAt = 0;
  let lastRaveZapAt = 0;
  let raveBeamColorIdx = 0;
  let raveSmooth = 0;
  let lastFewSmooth = 0;

  function updateVolcanoVolleys(dt) {
    if (runState !== 'running') {
      volcanoVolleys.length = 0;
      return;
    }
    for (let i = volcanoVolleys.length - 1; i >= 0; i--) {
      const volley = volcanoVolleys[i];
      if (!volley.first) volley.delay -= dt;
      if (volley.delay > 0) continue;

      const { tx, ty } = volley.targets.pop();
      const target = worldCoordsForGrid(tx, ty, TERRAIN_TEXEL_OFFSET);
      const spawnSeq = localResetSeq;
      audio.playMeteorLaunch();
      meteorVfx.spawn(target.wx, target.wy, target.wz, 0.83 + Math.random() * 0.11, () => {
        if (spawnSeq !== localResetSeq || runState !== 'running' || replayState) return;
        firePowerVisualsAndSim(3, 0, tx, ty, false, true, false);
      }, VOLCANO_ORIGIN, volley.first);
      volley.first = false;
      volley.delay += 0.12 + Math.random() * 0.06;
      if (!volley.targets.length) volcanoVolleys.splice(i, 1);
    }
  }

  function triggerComboCelebration(comboId, gx, gy, vortexSlot = -1) {
    const ck = COMBO_METRIC_KEY[comboId];
    if (ck && runState === 'running') runComboCounts[ck] += 1;
    recordDiscoveredCombo(comboId);
    showComboCallout(comboId);
    const { wx, wy, wz } = worldCoordsForGrid(gx, gy);
    if (comboId === 1) {
      audio.playFirenado();
      terrainDirty = true;
    } else if (comboId === 2) {
      lightningVfx.trigger(wx, wy, wz, [0.35, 0.94, 1.0]);
      lightningVfx.trigger(wx + 3.5, wy, wz - 2.5, [1.0, 0.92, 0.32]);
      audio.playThundernado();
    } else if (comboId === 4) {
      audio.playVolcanoEruption();
      terrainDirty = true;
      if (runState === 'running' && !replayState) {
        const targets = volcanoTargets(sim.views().grid);
        if (targets.length) volcanoVolleys.push({ targets, delay: 0, first: true });
      }
    } else if (comboId === 6) {
      spawnBeamVfx.trigger(wx, wy, wz, 2);
      lightningVfx.trigger(wx, wy, wz, [1.0, 0.30, 0.85]);
      lightningVfx.trigger(wx + 4.0, wy, wz - 3.0, [0.25, 0.95, 1.0]);
      lightningVfx.trigger(wx - 4.0, wy, wz + 3.0, [1.0, 0.92, 0.25]);
      audio.playRaveDrop();
    } else if (comboId === 8) {
      const tx = Math.round(gx * 100), ty = Math.round(gy * 100);
      const baseAngle = ((tx * 19 + ty * 31) & 1023) * (6.2831853 / 1024);
      deathrayVfx.refract({ wx, wy, wz }, baseAngle, vortexSlot);
      audio.playPrismRefract();
    } else if (comboId === 9) {
      blackholeVfx.feed();
    } else if (comboId === 10) {
      blackholeVfx.implode(true);
      deathrayVfx.detonate(worldCoordsForGrid(gx, gy, TERRAIN_TEXEL_OFFSET));
      audio.playGravityLens();
    }
  }

  function dispatchReplayMovesAtCurrentTick() {
    if (!replayState || replayState.done) return;
    const moves = replayState.moves;
    const curTick = sim.views().meta[0] >>> 0;
    const relTick = Math.max(0, curTick - replayState.startTick);

    // 1. Spawn visual-only lead-in sky meteors & volcano bombs ahead of their impact tick
    for (let j = replayState.execIdx; j < moves.length; j++) {
      const m = moves[j];
      const mt = m[0];
      if (mt > relTick + VOLCANO_LEAD_TICKS) break;
      if (m[1] !== 3 || replayState.visualSpawned[j]) continue;
      const isVolcano = m[4] === 1;
      const lead = isVolcano ? VOLCANO_LEAD_TICKS : SKY_LEAD_TICKS;
      if (relTick >= mt - lead) {
        replayState.visualSpawned[j] = 1;
        const gx = m[2] / 10;
        const gy = m[3] / 10;
        const flightSec = Math.max(0.05, (mt - relTick) / 30);
        audio.playMeteorLaunch();
        if (isVolcano) {
          const target = worldCoordsForGrid(gx, gy, TERRAIN_TEXEL_OFFSET);
          const first = !replayState.volcanoFirstShown;
          replayState.volcanoFirstShown = true;
          meteorVfx.spawn(target.wx, target.wy, target.wz, flightSec, () => {}, VOLCANO_ORIGIN, first);
        } else {
          const target = worldCoordsForGrid(gx, gy);
          meteorVfx.spawn(target.wx, target.wy, target.wz, flightSec, () => {});
        }
      }
    }

    // 2. Execute exact recorded sim impacts at this exact tick (right before sim.step)
    while (replayState.execIdx < moves.length && moves[replayState.execIdx][0] <= relTick) {
      const m = moves[replayState.execIdx++];
      const isVolcano = m[4] === 1;
      if (!isVolcano && POWER_METRIC_KEY[m[1]]) {
        powerDock.setActivePower(m[1]);
      }
      firePowerVisualsAndSim(m[1], 0, m[2] / 10, m[3] / 10, !isVolcano, isVolcano, true);
    }
  }

  function frame(ts) {
    // Check layout box before any intra-frame DOM writes to avoid mid-frame layout flushes
    const cw = glCanvas.clientWidth;
    const ch = glCanvas.clientHeight;
    const curDpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    if (cw > 0 && ch > 0 && (Math.abs(cw - viewW) > 0.5 || Math.abs(ch - viewH) > 0.5 || curDpr !== dpr)) {
      syncViewportSize();
    }

    const rawDtMs = Math.max(0.5, ts - lastTs);
    if (frameNum > 4 && rawDtMs < 200) {
      frameMsRing[frameMsIdx] = rawDtMs;
      frameMsIdx = (frameMsIdx + 1) % 120;
      if (frameMsCount < 120) frameMsCount++;
    }
    const dt = Math.min(0.05, Math.max(0.001, rawDtMs / 1000));
    lastTs = ts;
    fpsEma = fpsEma * 0.92 + (1 / dt) * 0.08;
    frameNum += 1;

    // Advance Fortnite-style slow-mo time dilation curve during the final-kill zoom
    if (finishState) {
      const elapsed = performance.now() - finishState.startedAt;
      if (elapsed < 120) {
        slowMoScale = 0.03;
      } else if (elapsed < 1150) {
        const u = (elapsed - 120) / 1030;
        slowMoScale = 0.06 + u * 0.06;
      } else if (elapsed < TITLE_START_MS) {
        const u = (elapsed - 1150) / (TITLE_START_MS - 1150);
        slowMoScale = 0.12 + u * u * 0.12;
      } else {
        slowMoScale = 0.24 + Math.min(1, (elapsed - TITLE_START_MS) / 500) * 0.14;
      }
      if (!finishState.burst && elapsed >= 1120) {
        finishState.burst = true;
        islanders.syncAgents(sim.views().agents, NUM_AGENTS, true);
        const { wx, wy, wz } = finishState.killPos;
        const gx = wx / WORLD_SCALE + 32, gy = wz / WORLD_SCALE + 32;
        // The blast only scatters beyond the crater rim. Saturate the four
        // texels under the victim so the pool stays solid across cell edges.
        for (const dx of [-0.5, 0.5]) {
          for (const dy of [-0.5, 0.5]) terrain.addBloodSplat(gx + dx, gy + dy, 255);
        }
        terrain.addBloodBlast(gx, gy, 1);
        popSparks.finalBurst(wx, wy, wz);
        audio.playFinalBloodBurst?.();
        celebrationFx.launchSlowMoKill();
      }
      if (!finishState.titleShown && elapsed >= TITLE_START_MS) {
        finishState.titleShown = true;
        audio.playTitleSlam?.();
        title.show(formatRunTime(runFinalMs));
      }
      if (elapsed >= finishState.minMs && (finishState.settled || elapsed >= finishState.maxWaitMs)) {
        revealFinishedRun(finishState);
      } else if (elapsed > TITLE_START_MS + 230) {
        // The opaque title now covers the entire world. Leave GPU time
        // for the liquid animation, including on high-density displays.
        requestAnimationFrame(frame);
        return;
      }
    } else if (slowMoScale < 0.999) {
      slowMoScale += (1.0 - slowMoScale) * Math.min(1, dt * 5.5);
      if (slowMoScale > 0.998) slowMoScale = 1.0;
    }

    camera.pollCarve();
    const isReplayPaused = Boolean(replayState && replayState.paused);
    let sceneDt = isReplayPaused ? 0 : dt * slowMoScale;
    worldTimeSec += sceneDt;
    const timeSec = worldTimeSec;

    const isReplayWarming = Boolean(replayState && replayState.warmingTicksLeft > 0);
    if (isReplayWarming && !isReplayPaused) {
      stepReplayWarmup(10);
    }

    const simSpeed = replayState && !replayState.done && replayState.warmingTicksLeft <= 0 ? replayState.speed : 1;
    let stepped = false;
    if (!isReplayPaused && (!replayState || replayState.warmingTicksLeft <= 0)) {
      accLocal += sceneDt * 30 * simSpeed;
      let steps = Math.min(replayState ? 4 : 2, Math.floor(accLocal));
      accLocal -= steps;
      while (steps-- > 0) {
        if (replayState && !replayState.done) {
          dispatchReplayMovesAtCurrentTick();
        }
        const before = sim.views().meta;
        const hole = before[25], direct = before[15];
        sim.step();
        if ((hole & 511) === 1) {
          blackholeVfx.implode(false);
          audio.playBlackHoleImplode(((hole >>> 9) & 7) === 1);
          const m = sim.views().meta;
          const gx = m[26] * .01, gy = m[27] * .01;
          const { wx, wy, wz } = worldCoordsForGrid(gx, gy, TERRAIN_TEXEL_OFFSET);
          spawnWorldKillPopper(9, wx, wy, wz, gx, gy, m[15] - direct, m[13], m[14], m[16], m);
        }
        stepped = true;
        if (!replayState && runState === 'running') {
          const { agents, meta, grid } = sim.views();
          if (meta[3] === 0) break;
          // Consume the first tick of a two-step frame separately so a death
          // on that tick can't be mistaken for the kill on the second tick.
          if (steps > 0) popSparks.sampleSim(agents, NUM_AGENTS, grid, (x, y) => terrain.addBloodSplat(x, y, 14));
          if (meta[3] <= 3) {
            // Capture even an intermediate tick on a slow frame. Edge and
            // drowning deaths can disappear without a valid spark position.
            for (let base = agents.length - AGENT_STRIDE; base >= 0; base -= AGENT_STRIDE) {
              if (agents[base + 6] <= 0.5) continue;
              lastVictim.set(agents.subarray(base, base + AGENT_STRIDE));
              hasVictim = true;
              break;
            }
          }
        }
        if (replayState && !replayState.done) {
          const mNow = sim.views().meta;
          const cRaw = mNow[28] >>> 0;
          const cSeq = cRaw >>> 8;
          if (cSeq !== lastComboSeq) {
            lastComboSeq = cSeq;
            const cId = cRaw & 0xff;
            if (cId > 0) triggerComboCelebration(cId, mNow[29] * 0.01, mNow[30] * 0.01);
          }
          if ((mNow[3] >>> 0) === 0) {
            replayState.done = true;
            if (timerEl) {
              timerEl.textContent = formatRunTime(replayState.timeMs);
              timerEl.classList.remove('is-running');
              timerEl.classList.add('is-done');
            }
            celebrationFx.launchClear();
            audio.playVictory();
            renderReplayBar();
            break;
          }
        }
      }
    }
    const subTick = Math.max(0, Math.min(1, accLocal));

    const { meta, grid, agents } = sim.views();
    const tick = meta[0];
    const alive = meta[3] >>> 0;
    const resetGen = meta[16];
    if (resetGen !== lastResetGen) {
      lastResetGen = resetGen;
      // Reset clears the combo counter. A new cast may already have fired since then.
      lastComboSeq = 0;
      terrain.clearBlood();
      firestormVfx.syncFromGrid(grid);
      prevBurningCount = meta[17] >>> 0;
      prevTerrainFxActive = (meta[17] >>> 0) > 0 || (meta[18] >>> 0) > 0;
      pendingTerrainUpload = 0;
      pendingFirestormSync = 0;
      pendingPropSync = 0;
      lastTerrainSyncTick = tick;
      lastFirestormSyncTick = tick;
      lastPropSyncTick = tick;
      terrainDirty = true;
      propsDirty = true;
    }

    const comboRaw = meta[28] >>> 0;
    const comboSeq = comboRaw >>> 8;
    if (comboSeq !== lastComboSeq) {
      lastComboSeq = comboSeq;
      const comboId = comboRaw & 0xff;
      if (comboId > 0) {
        triggerComboCelebration(comboId, meta[29] * 0.01, meta[30] * 0.01);
      }
    }

    if (stepped) {
      // Sparks scan from a rotating cursor. Break simultaneous ties in
      // simulation order, and never replace a survivor with an earlier death.
      let victimBase = -1;
      popSparks.sampleSim(agents, NUM_AGENTS, grid, (ax, ay, base) => {
        if (!alive && runState === 'running' && base > victimBase) victimBase = base;
        terrain.addBloodSplat(ax, ay, 14);
      });
      if (victimBase >= 0) {
        lastVictim.set(agents.subarray(victimBase, victimBase + AGENT_STRIDE));
        hasVictim = true;
      }
      if (!finishState) islanders.syncAgents(agents, NUM_AGENTS);
    }

    // Detect 10,000 -> 0 Speedrun Completion (gated on stepped so Volcano inner-ring
    // kills still run popSparks.sampleSim & match replay-verifier.ts finishRelTick).
    if (stepped && !replayState && runState === 'running' && alive === 0) {
      const finishRelTicks = Math.max(1, (meta[0] >>> 0) - runStartTick);
      runFinalMs = Math.max(1200, Math.round((finishRelTicks / 30) * 1000));
      const replayPayload = buildReplayPayload();
      flushRunTelemetry(true, false);
      if (aliveEl) aliveEl.textContent = '0';
      if (timerEl) {
        timerEl.textContent = formatRunTime(runFinalMs);
        timerEl.classList.remove('is-running');
        timerEl.classList.add('is-done');
      }
      startFinishSequence(runFinalMs, runPowersUsed, replayPayload, currentRunToken);
      sceneDt = dt * slowMoScale;
    }

    // Smooth final-survivor spotlight beacon when <= 25 islanders remain
    const targetLastFew = (alive > 0 && alive <= 25) ? 1.0 : 0.0;
    lastFewSmooth += (targetLastFew - lastFewSmooth) * Math.min(1, dt * 6);

    updateVolcanoVolleys(sceneDt);
    for (let v = 0; v < simSpeed; v++) {
      // Let the blinding part of a strike clear while the victim and
      // airborne blood stay in deep slow motion.
      const impactDt = finishState ? dt : sceneDt;
      meteorVfx.update(impactDt);
      lightningVfx.update(impactDt);
      spawnBeamVfx.update(sceneDt);
      blackholeVfx.update(sceneDt);
      deathrayVfx.update(sceneDt);
      popSparks.update(sceneDt, grid);
    }

    // Sync active Tiki Party Bonfires + Electric Tiki Rave spectacle (zero-GC pooled coords)
    activeParties.length = 0;
    let ravePartyPos = null;
    const partyMeta = meta[8] >>> 0;
    const isRaveActive = (partyMeta & 0x1000) !== 0 && (partyMeta & 0xfff) > 0;
    if ((partyMeta & 0xfff) > 0) {
      for (let k = 0; k < MAX_PARTIES; k++) {
        const pb = PARTY_META_BASE + k * 3;
        const pRaw = meta[pb] >>> 0;
        if ((pRaw & 0xfff) > 0) {
          const pgx = meta[pb + 1] * 0.01;
          const pgy = meta[pb + 2] * 0.01;
          const pt = writeWorldCoords(partyPool[activeParties.length], grid, pgx, pgy);
          activeParties.push(pt);
          if ((pRaw & 0x1000) !== 0) ravePartyPos = pt;
        }
      }
    }
    props.setPartyTotems(activeParties);
    const targetRave = isRaveActive ? 1.0 : 0.0;
    raveSmooth += (targetRave - raveSmooth) * Math.min(1, dt * 6);

    if (ravePartyPos && !finishState && !isReplayPaused) {
      if ((ts - lastRaveBeamAt) >= 560) {
        lastRaveBeamAt = ts;
        raveBeamColorIdx = (raveBeamColorIdx + 1) & 3;
        spawnBeamVfx.trigger(ravePartyPos.wx, ravePartyPos.wy, ravePartyPos.wz, raveBeamColorIdx);
      }
      if ((ts - lastRaveZapAt) >= 440) {
        lastRaveZapAt = ts;
        const a = Math.random() * Math.PI * 2;
        const r = 4.5 + Math.random() * 8.5;
        const neonPalette = [
          [1.0, 0.25, 0.85],
          [0.20, 0.95, 1.0],
          [1.0, 0.92, 0.20],
          [0.25, 1.0, 0.55],
        ];
        lightningVfx.trigger(ravePartyPos.wx + Math.cos(a) * r, ravePartyPos.wy, ravePartyPos.wz + Math.sin(a) * r, neonPalette[(raveBeamColorIdx + 1) & 3]);
      }
    }

    let maxVortexSmooth = 0;
    stormZapSlots.length = 0;
    for (let k = 0; k < MAX_VORTICES; k++) {
      const rawV = meta[VORTEX_META_BASE + k * 3] >>> 0;
      const vt = rawV & 0x1ff;
      if (vt > 0) {
        vortexElemArr[k] = (rawV >>> 9) & 0x7;
        if (vortexElemArr[k] === 2) stormZapSlots.push(k);
      }
      const targetRatio = vt > 0 ? Math.min(1, vt / 18) : 0;
      vortexSmoothArr[k] += (targetRatio - vortexSmoothArr[k]) * Math.min(1, dt * 8);
      if (vortexSmoothArr[k] > maxVortexSmooth) maxVortexSmooth = vortexSmoothArr[k];
    }

    // EVERY active Thunder Tornado discharges simultaneous 3D lightning bolts (up to 200 live strikes!)
    if (!finishState && !isReplayPaused && stormZapSlots.length > 0 && (ts - lastStormZapAt) >= 220) {
      lastStormZapAt = ts;
      const boltsPerStorm = stormZapSlots.length <= 8 ? 2 : 1;
      for (let i = 0; i < stormZapSlots.length; i++) {
        const sb = VORTEX_META_BASE + stormZapSlots[i] * 3;
        const cx = meta[sb + 1] * 0.01;
        const cy = meta[sb + 2] * 0.01;
        for (let b = 0; b < boltsPerStorm; b++) {
          const sgx = cx + (Math.random() - 0.5) * 9;
          const sgy = cy + (Math.random() - 0.5) * 9;
          const sp = worldCoordsForGrid(sgx, sgy);
          lightningVfx.trigger(sp.wx, sp.wy, sp.wz, b === 0 ? [0.22, 0.95, 1.0] : [1.0, 0.92, 0.30]);
        }
      }
    }

    const totalShake = Math.min(1.5, meteorVfx.getShake() + lightningVfx.getShake() * 0.65
      + maxVortexSmooth * 0.14 + Math.max(blackholeVfx.getShake(), deathrayVfx.getShake()));
    const flashAmt = Math.max(lightningVfx.getFlash(), blackholeVfx.getFlash(), deathrayVfx.getFlash());

    camera.update(dt, totalShake);
    lastMatrices = camera.getMatrices(viewW, viewH);
    matricesViewportDirty = false;
    const { viewProj: vp, eye, right: camRight, up: camUp } = lastMatrices;

    const burningCount = meta[17] >>> 0;
    const frozenCount = meta[18] >>> 0;
    const terrainFxActive = burningCount > 0 || frozenCount > 0;
    const fireJustStarted = burningCount > 0 && prevBurningCount === 0;
    const fireJustEnded = burningCount === 0 && prevBurningCount > 0;
    // Queue periodic GPU syncs using tick deltas (never parity, so 2-step frames never starve!)
    // and stagger routine syncs onto non-stepped frames with a 2-step ceiling for 30Hz displays.
    if (stepped) {
      if ((terrainFxActive || prevTerrainFxActive) && (tick - lastTerrainSyncTick >= 2 || terrainFxActive !== prevTerrainFxActive)) {
        pendingTerrainUpload++;
      }
      if (burningCount > 0 && tick - lastFirestormSyncTick >= 2) {
        pendingFirestormSync++;
      }
      if (burningCount > 0 && tick - lastPropSyncTick >= 30) {
        pendingPropSync++;
      }
    }
    prevBurningCount = burningCount;

    let syncedHeavyThisFrame = false;
    if (terrainDirty || pendingTerrainUpload > 1 || (pendingTerrainUpload > 0 && !stepped)) {
      terrain.updateTextures(grid);
      lastTerrainSyncTick = tick;
      terrainDirty = false;
      pendingTerrainUpload = 0;
      prevTerrainFxActive = terrainFxActive;
      syncedHeavyThisFrame = true;
    }
    if (fireJustStarted || fireJustEnded || pendingFirestormSync > 1 || (pendingFirestormSync > 0 && !stepped && !syncedHeavyThisFrame)) {
      firestormVfx.syncFromGrid(grid);
      lastFirestormSyncTick = tick;
      pendingFirestormSync = 0;
      syncedHeavyThisFrame = true;
    }
    if (propsDirty || pendingPropSync > 1 || (pendingPropSync > 0 && !stepped && !syncedHeavyThisFrame)) {
      props.syncFromGrid(grid, tick);
      lastPropSyncTick = tick;
      propsDirty = false;
      pendingPropSync = 0;
    }
    const heightTex = terrain.getHeightTex();
    const surfaceTex = terrain.getSurfaceTex();

    // ── WebGL2 3D Render Passes ─────────────────────────────────────────────
    gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    // Opaque terrain & props write depth first so Early-Z skips ~60% of sky pixels!
    terrain.render(vp, eye, timeSec, flashAmt);
    props.render(vp, eye, timeSec, meta[31] !== 0, finishState?.killPos);
    waterSky.renderSky(timeSec, flashAmt);
    waterSky.renderWater(vp, eye, heightTex, surfaceTex, timeSec);
    if (alive) {
      islanders.render(vp, eye, heightTex, surfaceTex, agents, NUM_AGENTS, timeSec, subTick, camera.state.dist, raveSmooth, lastFewSmooth);
    }

    if (activePower > 0 && hoverHit) {
      const rCol = POWER_COLORS_RGB[activePower] || [1, 1, 1];
      targetReticle.render(vp, heightTex, hoverHit.gx, hoverHit.gy, POWER_RADIUS[activePower] || 5, rCol, timeSec, true);
    }

    if (!finishState) popSparks.render(vp, camRight, camUp, eye);
    if (burningCount > 0) {
      firestormVfx.render(vp, camRight, camUp, timeSec, finishState?.killPos);
    }
    spawnBeamVfx.render(vp, camRight, camUp, timeSec);

    let activeVortexCount = 0;
    for (let k = 0; k < MAX_VORTICES; k++) {
      const vr = vortexSmoothArr[k];
      if (vr > 0.01) {
        const base = VORTEX_META_BASE + k * 3;
        const slot = vortexBatchList[activeVortexCount++];
        writeWorldCoords(slot, grid, meta[base + 1] * 0.01, meta[base + 2] * 0.01);
        slot.active = vr;
        slot.time = timeSec + k * 2.17;
        slot.elem = vortexElemArr[k];
      }
    }
    if (activeVortexCount > 0) {
      vortexVfx.renderBatch(vp, camRight, camUp, vortexBatchList, activeVortexCount);
    }

    meteorVfx.render(vp, camRight, camUp, timeSec);
    lightningVfx.render(vp, camRight, camUp, timeSec);
    blackholeVfx.render(lastMatrices, heightTex, timeSec);
    deathrayVfx.render(lastMatrices, heightTex);

    if (finishState?.burst) {
      // Keep terrain and prop depth for the spray and ground wave.
      popSparks.render(vp, camRight, camUp, eye);
    } else if (finishState && hasVictim) {
      // Only the tumbling model needs to show through a glacier or tornado.
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      islanders.render(vp, eye, heightTex, surfaceTex, lastVictim, 1, timeSec, 0, camera.state.dist, 0, 1);
    }

    if (worldPoppers.length > 0) {
      updateWorldKillPoppers(meta, grid, vp, ts);
    }

    celebrationFx.updateAndRender(finishState ? dt * Math.max(0.28, slowMoScale * 1.8) : dt);

    if ((frameNum & 3) === 0) pendingHudSync++;
    if (pendingHudSync > 1 || (pendingHudSync > 0 && !stepped)) {
      pendingHudSync = 0;
      if (!isReplayPaused) audio.update(meta);
      updateHud(meta, sim.getStepMs(), fpsEma, performance.now());
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

main();

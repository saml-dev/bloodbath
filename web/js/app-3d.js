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

import { buildIslanderGeometry } from './models/islander-model.js';
import { buildTikiTotemGeometry } from './models/tiki-totem-model.js';
import { buildCottageGeometry } from './models/cottage-model.js';
import { buildPineTreeGeometry } from './models/pine-tree-model.js';
import { buildOakTreeGeometry } from './models/oak-tree-model.js';
import { buildVolcanoGeometry, createVolcanoSurface, VOLCANO_ORIGIN } from './models/volcano-model.js?v=64';
import { buildRockGeometry } from './models/rock-cliff-model.js';
import { buildSailboatGeometry } from './models/dock-boat-model.js';
import { buildCloudGeometry } from './models/cloud-model.js';
import { buildMeteorGeometry } from './models/meteor-model.js';
import { buildIceCrystalGeometry } from './models/ice-crystal-model.js';
import { buildBannerGeometry } from './models/banner-flag-model.js';

import { createTerrain3D } from './engine/terrain-3d.js?v=56';
import { createWaterSky3D } from './engine/water-sky-3d.js';
import { createWarriors3D } from './engine/warriors-3d.js?v=64';
import { createProps3D } from './engine/props-3d.js?v=64';
import { createCamera3D } from './engine/camera-3d.js?v=64';

import { createMeteorVfx } from './vfx/meteor-vfx.js?v=49';
import { createVortexVfx } from './vfx/vortex-vfx.js?v=26';
import { createLightningVfx } from './vfx/lightning-vfx.js?v=30';
import { createFreezeVfx } from './vfx/freeze-vfx.js';
import { createFirestormVfx } from './vfx/firestorm-vfx.js?v=56';
import { createReinforceVfx } from './vfx/reinforce-vfx.js';
import { createCombatSparksVfx } from './vfx/combat-sparks-vfx.js?v=64';
import { createTargetReticle } from './vfx/target-reticle.js?v=64';

import { createBattleAudio } from './audio/battle-audio.js?v=60';
import { createPowerDock3D } from './ui/power-dock-3d.js?v=42';
import { createCelebrationFx } from './ui/celebration-fx.js?v=60';
import { createAnnihilatedFx } from './ui/annihilated-fx.js?v=64';
import { createLeaderboardUI, formatRunTime } from './ui/leaderboard-ui.js?v=60';

const TITLE_START_MS = 600;
const POWER_RADIUS = {
  1: 4.5,  // Spawn islanders
  2: 6.5,  // Lightning zap
  3: 6.2,  // Meteor blast
  4: 8.5,  // Blizzard freeze
  5: 7.5,  // Tornado funnel
  6: 7.0,  // Wildfire
  7: 7.5,  // Tiki Party magnet
};

const POWER_COLORS_RGB = {
  1: [0.16, 0.86, 0.56],
  2: [1.0, 0.85, 0.25],
  3: [1.0, 0.45, 0.14],
  4: [0.35, 0.85, 1.0],
  5: [0.68, 0.56, 1.0],
  6: [1.0, 0.42, 0.12],
  7: [0.98, 0.36, 0.66],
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

async function main() {
  const glCanvas = document.getElementById('gl-canvas');
  const fxCanvas = document.getElementById('fx-canvas');
  const gl = glCanvas.getContext('webgl2', {
    alpha: false,
    antialias: true,
    powerPreference: 'high-performance',
  });
  if (!gl) return;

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
  const [sim, initialToken] = await Promise.all([
    loadBattleWasm('./civ.wasm?v=59'),
    fetchRunToken(),
  ]);
  let currentRunToken = initialToken;
  let prefetchedRunToken = null;
  let prefetchInFlight = false;
  let currentRunSeed = currentRunToken?.seed || 7331;
  sim.init(currentRunSeed);

  function prefetchNextRunToken() {
    if (prefetchInFlight) return;
    prefetchInFlight = true;
    fetchRunToken().then((tok) => {
      if (!tok) return;
      // If we are still idle without a valid server token (e.g. rapid reset), immediately adopt it
      if (!currentRunToken && runState === 'ready' && !replayState) {
        currentRunToken = tok;
        currentRunSeed = tok.seed;
        sim.init(currentRunSeed);
        const { meta, grid, agents } = sim.views();
        lastResetGen = meta[16];
        lastComboSeq = 0;
        lastPropSyncTick = 0;
        terrain.updateTextures(grid);
        props.syncFromGrid(grid, 0);
        islanders.syncAgents(agents, NUM_AGENTS);
        popSparks.reset(agents, NUM_AGENTS);
        terrainDirty = false;
        propsDirty = false;
        prefetchInFlight = false;
        prefetchNextRunToken();
        return;
      }
      prefetchedRunToken = tok;
    }).finally(() => {
      prefetchInFlight = false;
    });
  }
  prefetchNextRunToken();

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
    ice: buildIceCrystalGeometry(),
    banner: buildBannerGeometry(),
  };

  // 3. Initialize Core WebGL2 3D Engine & All 3D VFX Systems
  const terrain = createTerrain3D(gl);
  const waterSky = createWaterSky3D(gl);
  const volcano = createVolcanoSurface(gl, models.volcano);
  const islanders = createWarriors3D(gl, models.islander, volcano.texture);
  const props = createProps3D(gl, models);

  const meteorVfx = createMeteorVfx(gl, models.meteor);
  const vortexVfx = createVortexVfx(gl);
  const lightningVfx = createLightningVfx(gl);
  const freezeVfx = createFreezeVfx(gl, models.ice);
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
  const title = createAnnihilatedFx(document.getElementById('finish-banner'));

  // Speedrun 10,000 -> 0 Run State & Zero-Lag Local Telemetry Collector
  const POWER_METRIC_KEY = {
    7: 'party',
    2: 'zap',
    3: 'meteor',
    4: 'freeze',
    5: 'tornado',
    6: 'fire',
  };
  const COMBO_METRIC_KEY = {
    1: 'firenado',
    2: 'thundernado',
    3: 'blizzardnado',
    4: 'volcano',
    5: 'shatter',
    6: 'rave',
    7: 'steam',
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
  const lastVictim = new Float32Array(AGENT_STRIDE);
  let hasVictim = false;
  window.__previewAnnihilated = (styleIndex) => {
    if (!finishState) title.preview(styleIndex, formatRunTime(runFinalMs || 18370));
  };
  let slowMoScale = 1.0;
  let worldTimeSec = 0;
  let localResetSeq = 0;
  const volcanoVolleys = [];
  const MAX_RECORDED_MOVES = 600;
  const MAX_REPLAY_IDLE_TICKS = 900;
  const SKY_LEAD_TICKS = 8;
  const VOLCANO_LEAD_TICKS = 26;
  const MAX_VORTICES = 128;
  const VORTEX_META_BASE = 32;
  const MAX_PARTIES = 32;
  const PARTY_META_BASE = 416;
  const vortexSmoothArr = new Float32Array(MAX_VORTICES);
  const vortexElemArr = new Uint8Array(MAX_VORTICES);
  let lastPropSyncTick = 0;
  let runTelemetryFlushed = false;
  let runBaseDrowned = 0;
  let runBaseBurned = 0;
  let runBaseDirect = 0;
  let runPowerCounts = { party: 0, zap: 0, meteor: 0, freeze: 0, tornado: 0, fire: 0 };
  let runComboCounts = { firenado: 0, thundernado: 0, blizzardnado: 0, volcano: 0, shatter: 0, rave: 0, steam: 0 };

  function resetTelemetryCounters() {
    const m = sim.views().meta;
    runTelemetryFlushed = false;
    runBaseDrowned = m[13] >>> 0;
    runBaseBurned = m[14] >>> 0;
    runBaseDirect = m[15] >>> 0;
    runPowerCounts = { party: 0, zap: 0, meteor: 0, freeze: 0, tornado: 0, fire: 0 };
    runComboCounts = { firenado: 0, thundernado: 0, blizzardnado: 0, volcano: 0, shatter: 0, rave: 0, steam: 0 };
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
    if (runState === 'ready') {
      // If the player idled >30s or the run token expired (>25m), smoothly re-anchor at tick 0
      const nowWall = Date.now();
      const tokenStale = !currentRunToken || (nowWall - currentRunToken.issuedAt) > 1_500_000;
      let curTick = sim.views().meta[0] >>> 0;
      if (tokenStale && prefetchedRunToken && (nowWall - prefetchedRunToken.issuedAt) <= 1_500_000) {
        currentRunToken = prefetchedRunToken;
        prefetchedRunToken = null;
        currentRunSeed = currentRunToken.seed;
        sim.init(currentRunSeed);
        const v = sim.views();
        lastResetGen = v.meta[16];
        lastComboSeq = 0;
        lastPropSyncTick = 0;
        terrain.updateTextures(v.grid);
        props.syncFromGrid(v.grid, 0);
        islanders.syncAgents(v.agents, NUM_AGENTS);
        popSparks.reset(v.agents, NUM_AGENTS);
        curTick = 0;
        prefetchNextRunToken();
      } else if (curTick > MAX_REPLAY_IDLE_TICKS) {
        sim.init(currentRunSeed);
        const v = sim.views();
        lastResetGen = v.meta[16];
        lastComboSeq = 0;
        lastPropSyncTick = 0;
        terrain.updateTextures(v.grid);
        props.syncFromGrid(v.grid, 0);
        islanders.syncAgents(v.agents, NUM_AGENTS);
        popSparks.reset(v.agents, NUM_AGENTS);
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
      replayBarEl.classList.remove('is-open');
      replayBarEl.setAttribute('aria-hidden', 'true');
      dockHostEl?.classList.remove('is-hidden-for-replay');
      return;
    }
    dockHostEl?.classList.add('is-hidden-for-replay');
    replayBarEl.classList.add('is-open');
    replayBarEl.setAttribute('aria-hidden', 'false');
    const safeName = String(replayState.name || 'Runner')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const statusLabel = replayState.done
      ? 'FINISHED'
      : (replayState.warmingTicksLeft > 0 ? 'LOADING' : 'REPLAY');
    replayBarEl.innerHTML = `
      <span class="pb-replay-pill${replayState.done ? ' is-done' : ''}"><span class="pb-replay-dot"></span>${statusLabel}</span>
      <span class="pb-replay-meta"><strong>#${replayState.rank} ${safeName}</strong> · ${formatRunTime(replayState.timeMs)}</span>
      <div class="pb-replay-actions">
        <button class="pb-replay-btn" type="button" data-action="speed" title="Toggle speed">${replayState.speed}×</button>
        <button class="pb-replay-btn" type="button" data-action="restart" title="Watch again">↻</button>
        <button class="pb-replay-btn pb-replay-exit" type="button" data-action="exit">Exit</button>
      </div>
    `;
  }

  function finishReplayWarmup() {
    if (!replayState) return;
    const { meta, grid, agents } = sim.views();
    replayState.startTick = meta[0] >>> 0;
    lastResetGen = meta[16];
    lastComboSeq = meta[28] >>> 8;
    lastPropSyncTick = meta[0] >>> 0;
    vortexSmoothArr.fill(0);
    terrain.updateTextures(grid);
    props.syncFromGrid(grid, meta[0]);
    islanders.syncAgents(agents, NUM_AGENTS);
    popSparks.reset(agents, NUM_AGENTS);
    terrainDirty = false;
    propsDirty = false;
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
    if (act === 'speed') {
      replayState.speed = replayState.speed === 1 ? 2 : 1;
      renderReplayBar();
    } else if (act === 'restart') {
      startReplay(replayState.entry, replayState.replay, replayState.speed);
    } else if (act === 'exit') {
      exitReplay();
    }
  });

  function startReplay(entry, replay, speed = 1) {
    if (!replay || !Array.isArray(replay.moves) || replay.moves.length === 0) return;
    localResetSeq += 1;
    clearFinishSequence();
    volcanoVolleys.length = 0;
    meteorVfx.reset();
    vortexSmoothArr.fill(0);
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
    lastPropSyncTick = 0;
    terrain.updateTextures(grid);
    props.syncFromGrid(grid, 0);
    islanders.syncAgents(agents, NUM_AGENTS);
    popSparks.reset(agents, NUM_AGENTS);
    terrainDirty = false;
    propsDirty = false;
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
    resetIslandRun();
  }

  const leaderboard = createLeaderboardUI({
    onPlayAgain: () => resetIslandRun(),
    onWatchReplay: (entry, replay) => startReplay(entry, replay, 1),
    onTop10Celebrate: () => {
      celebrationFx.launchTop10();
      fire3DCelebrationBeams();
      audio.playTop10Celebration();
      camera.setAutoOrbit(true);
    },
  });

  // ── Fortnite-Style 3D World-Anchored Kill Poppers ─────────────────────────
  const KILL_POWER_META = {
    2: { icon: '⚡', label: 'LIGHTNING', accent: '#fbbf24' },
    3: { icon: '☄️', label: 'METEOR', accent: '#fb923c' },
    5: { icon: '🌪️', label: 'TORNADO', accent: '#a78bfa' },
    6: { icon: '🔥', label: 'WILDFIRE', accent: '#f97316' },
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
    const key = `${popper.initial}|${popper.drowned}|${popper.burned}|${popper.shatter ? 1 : 0}`;
    if (popper.lastAddsKey === key) return;
    popper.lastAddsKey = key;
    const parts = [];
    if (popper.shatter) {
      parts.push('<span class="fn-chip fn-chip-shatter">❄️💥 SHATTER</span>');
    }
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
      activeKillPopper = null;
      if (prev.waitingForKill) {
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
    const liftY = (popper.powerId === 5 ? 9.5 : 3.2) + Math.min(2.4, ageSec * 1.15);
    const p = projectPoint(vp, popper.wx, popper.wy + liftY, popper.wz, viewW, viewH);
    if (!p || p.w <= 1e-4) {
      popper.el.style.opacity = '0';
      return;
    }
    const padX = Math.min(72, viewW * 0.16);
    const minY = viewW <= 720 ? 172 : 148;
    const sx = Math.max(padX, Math.min(viewW - padX, p.x));
    const sy = Math.max(minY, Math.min(viewH - 134, p.y));
    popper.screenX = sx;
    popper.screenY = sy;
    popper.el.style.opacity = '1';
    popper.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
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

  function updateHud(meta, stepMs, fps, now) {
    const alive = meta[3] >>> 0;
    if (aliveEl) aliveEl.textContent = alive.toLocaleString('en-US');
    if (timerEl) {
      if (replayState) {
        if (replayState.done) {
          timerEl.textContent = formatRunTime(replayState.timeMs);
        } else if (replayState.warmingTicksLeft > 0) {
          timerEl.textContent = '0.00s';
        } else {
          const relTicks = Math.max(0, (meta[0] >>> 0) - replayState.startTick);
          const ms = Math.min(replayState.timeMs || Infinity, Math.round((relTicks / 30) * 1000));
          timerEl.textContent = formatRunTime(ms);
        }
      } else if (runState === 'running') {
        timerEl.textContent = formatRunTime(now - runStartMs);
      }
    }
    if (techStats) {
      techStats.textContent = `${alive.toLocaleString('en-US')} · ${stepMs.toFixed(2)}ms · ${Math.round(fps)}fps · 13KB`;
    }
  }

  // 5. State, Hover Reticle & Responsive Canvas
  let activePower = 3; // Start with Meteor armed so players immediately blast islanders!
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 1.75);
  let lastMatrices = null;
  let hoverHit = null;
  let terrainDirty = true;
  let propsDirty = true;
  let lastResetGen = 0;

  function resize() {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    glCanvas.width = Math.max(1, Math.floor(viewW * dpr));
    glCanvas.height = Math.max(1, Math.floor(viewH * dpr));
    fxCanvas.width = glCanvas.width;
    fxCanvas.height = glCanvas.height;
  }
  window.addEventListener('resize', resize);
  resize();

  function firePowerVisualsAndSim(powerId, arg, gx, gy, pulseDock = true, isVolcanoBomb = false, isReplay = false) {
    const qx10 = Math.max(30, Math.min(610, Math.round(gx * 10)));
    const qy10 = Math.max(30, Math.min(610, Math.round(gy * 10)));
    const qx = qx10 / 10;
    const qy = qy10 / 10;
    const { wx, wy, wz } = worldCoordsForGrid(qx, qy);

    const preMeta = sim.views().meta;
    if (!isReplay && runState === 'running' && powerId >= 2 && powerId <= 7) {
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
    sim.power(powerId, arg, qx, qy);
    terrainDirty = true;
    if (powerId === 3 || powerId === 6 || powerId === 8) propsDirty = true;

    if (KILL_POWER_META[powerId]) {
      const postMeta = sim.views().meta;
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

    if (pulseDock && powerId <= 7) powerDock.pulseButton(powerId);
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
    } else if (powerId === 4) {
      freezeVfx.trigger(wx, wy, wz);
      audio.playFreeze();
    } else if (powerId === 5) {
      audio.playVortex();
    } else if (powerId === 6) {
      audio.playFirestorm();
    } else if (powerId === 8) {
      audio.playReset();
    }
  }

  function triggerPower(powerId, gx, gy) {
    if (replayState || runState === 'finishing') return;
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
      firePowerVisualsAndSim(powerId, 0, qx, qy, true, false, false);
    }
  }

  function clearFinishSequence() {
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
      for (let d = 1; d <= 19; d++) {
        const gx = (wx + d * Math.sin(angle)) / WORLD_SCALE + 32;
        const gy = (wz + d * Math.cos(angle)) / WORLD_SCALE + 32;
        if (worldCoordsForGrid(gx, gy).wy > wy + d * Math.tan(0.40) - 0.24) {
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
    hoverHit = null;
    if (leaderboard.isOpen()) leaderboard.close();

    const startedAt = performance.now();
    const killPos = hasVictim ? worldCoordsForGrid(lastVictim[0], lastVictim[1]) : worldCoordsForGrid(32, 32);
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

    const state = {
      startedAt,
      killPos,
      burst: false,
      titleShown: false,
      minMs: 2330,
      maxWaitMs: 4200,
      prepared: null,
      settled: false,
      timedOut: false,
      fallbackFinalMs: finalMs,
      powersUsed,
      replayPayload,
      runToken,
    };
    finishState = state;

    leaderboard.prepareRunComplete(finalMs, powersUsed, replayPayload, runToken).then((prepared) => {
      if (seq !== localResetSeq) return;
      if (finishState === state) {
        state.prepared = prepared;
        state.settled = true;
        if (prepared?.finalTimeMs && Number.isFinite(prepared.finalTimeMs)) {
          const formatted = formatRunTime(prepared.finalTimeMs);
          runFinalMs = prepared.finalTimeMs;
          if (state.titleShown) title.setTime(formatted);
          if (timerEl) timerEl.textContent = formatted;
        }
        return;
      }
      // Late settlement after maxWaitMs timeout: seamlessly refresh the still-open completion modal
      if (state.timedOut && runState === 'done' && leaderboard.isOpen()) {
        if (prepared?.finalTimeMs && Number.isFinite(prepared.finalTimeMs) && timerEl) {
          timerEl.textContent = formatRunTime(prepared.finalTimeMs);
        }
        leaderboard.presentPreparedRunComplete(prepared);
      }
    });
  }

  function revealFinishedRun(state) {
    const prepared = state.prepared;
    if (!prepared) state.timedOut = true;
    finishState = null;
    runState = 'done';
    if (finishSavedCam) {
      camera.endShot(finishSavedCam);
      finishSavedCam = null;
    }
    document.body.classList.remove('is-finishing');
    title.fadeOut();
    celebrationFx.stop();

    const toPresent = prepared || leaderboard.buildTimeoutFallback(
      state.fallbackFinalMs,
      state.powersUsed,
      state.replayPayload,
      state.runToken,
    );
    const res = leaderboard.presentPreparedRunComplete(toPresent);
    if (!res?.projectedTop10) {
      celebrationFx.launchClear();
      audio.playVictory();
    }
  }

  function resetIslandRun() {
    localResetSeq += 1;
    clearFinishSequence();
    celebrationFx.stop();
    volcanoVolleys.length = 0;
    meteorVfx.reset();
    vortexSmoothArr.fill(0);
    if (replayState) {
      replayState = null;
      renderReplayBar();
    }
    if (runState === 'running' && runPowersUsed > 0) {
      flushRunTelemetry(false, true);
    }
    clearWorldKillPoppers();
    resetRunState();
    terrain.clearBlood();
    const now = Date.now();
    if (prefetchedRunToken && (now - prefetchedRunToken.issuedAt) < 1_500_000) {
      currentRunToken = prefetchedRunToken;
      prefetchedRunToken = null;
      currentRunSeed = currentRunToken.seed;
      prefetchNextRunToken();
    } else {
      currentRunToken = null;
      currentRunSeed = ((Math.random() * 0xffff_fffe) >>> 0) + 1;
      prefetchNextRunToken();
    }
    sim.init(currentRunSeed);
    const { meta, grid, agents } = sim.views();
    lastResetGen = meta[16];
    lastComboSeq = 0;
    lastPropSyncTick = 0;
    terrain.updateTextures(grid);
    props.syncFromGrid(grid, 0);
    islanders.syncAgents(agents, NUM_AGENTS);
    popSparks.reset(agents, NUM_AGENTS);
    terrainDirty = false;
    propsDirty = false;
    audio.playReset();
  }

  window.addEventListener('pagehide', (e) => {
    if (e.persisted) return;
    if (runState === 'running' && runPowersUsed > 0) {
      flushRunTelemetry(false, true);
    }
  });

  // 6. Camera + Buttons + Tactile Vector Toy Dock
  const camera = createCamera3D(glCanvas, {
    summitY: VOLCANO_ORIGIN.wy,
    onTap: (cx, cy) => {
      if (leaderboard.isOpen() || replayState || runState === 'finishing') return;
      if (activePower === 0 || !lastMatrices) return;
      const rect = glCanvas.getBoundingClientRect();
      const hit = raycastIsland(
        lastMatrices.invViewProj,
        cx - rect.left,
        cy - rect.top,
        rect.width,
        rect.height,
        sim.views().grid,
        models.volcano,
      );
      if (hit) triggerPower(activePower, hit.gx, hit.gy);
    },
    onHover: (cx, cy) => {
      if (cx == null || cy == null || activePower === 0 || !lastMatrices || leaderboard.isOpen() || replayState || runState === 'finishing') {
        hoverHit = null;
        return;
      }
      const rect = glCanvas.getBoundingClientRect();
      hoverHit = raycastIsland(
        lastMatrices.invViewProj,
        cx - rect.left,
        cy - rect.top,
        rect.width,
        rect.height,
        sim.views().grid,
        models.volcano,
      );
    },
  });
  camera.reset(viewW < viewH);
  camera.setAutoOrbit(true);

  leaderboardBtn?.addEventListener('click', () => {
    if (runState === 'finishing') return;
    leaderboard.openLeaderboard();
  });

  const SOUND_STORAGE_KEY = 'bloodbath_sound_v1';
  let initialSoundOn = false;
  try {
    initialSoundOn = localStorage.getItem(SOUND_STORAGE_KEY) === '1';
  } catch {}
  audio.setEnabled(initialSoundOn);
  if (soundBtn) soundBtn.textContent = initialSoundOn ? '🔊' : '🔇';

  soundBtn?.addEventListener('click', () => {
    const next = !audio.isEnabled();
    audio.setEnabled(next);
    soundBtn.textContent = next ? '🔊' : '🔇';
    try {
      localStorage.setItem(SOUND_STORAGE_KEY, next ? '1' : '0');
    } catch {}
    if (next) audio.playSelectPower();
  });

  resetBtn?.addEventListener('click', () => {
    resetIslandRun();
  });

  const powerDock = createPowerDock3D(document.getElementById('power-dock-host'), {
    onSelectPower: (id) => {
      if (runState === 'finishing') return;
      activePower = id;
      audio.playSelectPower();
    },
  });
  powerDock.setActivePower(activePower);

  // Lightweight frame-time tracking
  const frameMsRing = new Float32Array(120);
  let frameMsIdx = 0;
  let frameMsCount = 0;

  // Sync initial terrain, props & all 10,000 living islanders
  terrain.updateTextures(sim.views().grid);
  props.syncFromGrid(sim.views().grid, 0);
  islanders.syncAgents(sim.views().agents, NUM_AGENTS);
  terrainDirty = false;
  propsDirty = false;
  lastResetGen = sim.views().meta[16];

  // 7. Silky-Smooth 120fps Master 3D Speedrun Loop
  let lastTs = performance.now();
  let fpsEma = 60;
  let frameNum = 0;
  let accLocal = 0;
  const stormZapSlots = [];
  const blizzSlots = [];
  const activeParties = [];
  let lastComboSeq = (sim.views().meta[28] >>> 8);
  let lastStormZapAt = 0;
  let lastBlizzBurstAt = 0;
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

  function triggerComboCelebration(comboId, gx, gy) {
    const ck = COMBO_METRIC_KEY[comboId];
    if (ck && runState === 'running') runComboCounts[ck] += 1;
    const { wx, wy, wz } = worldCoordsForGrid(gx, gy);
    if (comboId === 1) {
      audio.playFirenado();
      terrainDirty = true;
    } else if (comboId === 2) {
      lightningVfx.trigger(wx, wy, wz, [0.35, 0.94, 1.0]);
      lightningVfx.trigger(wx + 3.5, wy, wz - 2.5, [1.0, 0.92, 0.32]);
      audio.playThundernado();
    } else if (comboId === 3) {
      freezeVfx.trigger(wx, wy, wz);
      audio.playBlizzardnado();
      terrainDirty = true;
    } else if (comboId === 4) {
      audio.playVolcanoEruption();
      terrainDirty = true;
      if (runState === 'running' && !replayState) {
        const targets = volcanoTargets(sim.views().grid);
        if (targets.length) volcanoVolleys.push({ targets, delay: 0, first: true });
      }
    } else if (comboId === 5) {
      freezeVfx.trigger(wx, wy, wz);
      freezeVfx.trigger(wx + 4.8, wy, wz + 2.8);
      freezeVfx.trigger(wx - 4.4, wy, wz - 3.0);
      lightningVfx.trigger(wx, wy, wz, [0.42, 0.96, 1.0]);
      audio.playIceShatter();
      if (activeKillPopper) {
        activeKillPopper.shatter = true;
        activeKillPopper.el.style.setProperty('--fn-accent', '#22d3ee');
        renderPopperAdds(activeKillPopper);
        triggerPopperBump(activeKillPopper);
      }
    } else if (comboId === 6) {
      spawnBeamVfx.trigger(wx, wy, wz, 2);
      lightningVfx.trigger(wx, wy, wz, [1.0, 0.30, 0.85]);
      lightningVfx.trigger(wx + 4.0, wy, wz - 3.0, [0.25, 0.95, 1.0]);
      lightningVfx.trigger(wx - 4.0, wy, wz + 3.0, [1.0, 0.92, 0.25]);
      audio.playRaveDrop();
    } else if (comboId === 7) {
      freezeVfx.trigger(wx, wy, wz);
      audio.playSteamQuench();
      terrainDirty = true;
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
      firePowerVisualsAndSim(m[1], 0, m[2] / 10, m[3] / 10, false, m[4] === 1, true);
    }
  }

  function frame(ts) {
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

    // Advance slow-mo time dilation curve during the final-kill transition
    if (finishState) {
      const elapsed = performance.now() - finishState.startedAt;
      if (elapsed < 85) {
        slowMoScale = 0.03;
      } else if (elapsed < 1700) {
        const u = (elapsed - 85) / 1615;
        slowMoScale = 0.08 + u * u * 0.14;
      } else {
        slowMoScale = 0.22 + Math.min(1, (elapsed - 1700) / 420) * 0.14;
      }
      if (!finishState.burst && elapsed >= 455) {
        finishState.burst = true;
        islanders.syncAgents(sim.views().agents, NUM_AGENTS);
        const { wx, wy, wz } = finishState.killPos;
        popSparks.finalBurst(wx, wy, wz);
        const point = lastMatrices ? projectPoint(lastMatrices.viewProj, wx, wy, wz, viewW, viewH) : null;
        if (point && point.w > 1e-4) {
          celebrationFx.launchSlowMoKill(point.x * dpr, point.y * dpr);
        } else {
          celebrationFx.launchSlowMoKill();
        }
      }
      if (!finishState.titleShown && elapsed >= TITLE_START_MS) {
        finishState.titleShown = true;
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

    let sceneDt = dt * slowMoScale;
    worldTimeSec += sceneDt;
    const timeSec = worldTimeSec;

    const isReplayWarming = Boolean(replayState && replayState.warmingTicksLeft > 0);
    if (isReplayWarming) {
      stepReplayWarmup(10);
    }

    const simSpeed = replayState && !replayState.done && replayState.warmingTicksLeft <= 0 ? replayState.speed : 1;
    let stepped = false;
    if (!replayState || replayState.warmingTicksLeft <= 0) {
      accLocal += sceneDt * 30 * simSpeed;
      let steps = Math.min(replayState ? 4 : 2, Math.floor(accLocal));
      accLocal -= steps;
      while (steps-- > 0) {
        if (replayState && !replayState.done) {
          dispatchReplayMovesAtCurrentTick();
        }
        sim.step();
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

    // Detect 10,000 -> 0 Speedrun Completion!
    if (!replayState && runState === 'running' && alive === 0) {
      runFinalMs = Math.max(1200, Math.round(performance.now() - runStartMs));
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
      freezeVfx.update(impactDt);
      spawnBeamVfx.update(sceneDt);
      popSparks.update(sceneDt);
    }

    // Sync active Tiki Party Bonfires + Electric Tiki Rave spectacle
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
          const pt = worldCoordsForGrid(pgx, pgy);
          activeParties.push(pt);
          if ((pRaw & 0x1000) !== 0) ravePartyPos = pt;
        }
      }
    }
    props.setPartyTotems(activeParties);
    const targetRave = isRaveActive ? 1.0 : 0.0;
    raveSmooth += (targetRave - raveSmooth) * Math.min(1, dt * 6);

    if (ravePartyPos && !finishState) {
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
    blizzSlots.length = 0;
    for (let k = 0; k < MAX_VORTICES; k++) {
      const rawV = meta[VORTEX_META_BASE + k * 3] >>> 0;
      const vt = rawV & 0x1ff;
      if (vt > 0) {
        vortexElemArr[k] = (rawV >>> 9) & 0x7;
        if (vortexElemArr[k] === 2) stormZapSlots.push(k);
        if (vortexElemArr[k] === 3) blizzSlots.push(k);
      }
      const targetRatio = vt > 0 ? Math.min(1, vt / 18) : 0;
      vortexSmoothArr[k] += (targetRatio - vortexSmoothArr[k]) * Math.min(1, dt * 8);
      if (vortexSmoothArr[k] > maxVortexSmooth) maxVortexSmooth = vortexSmoothArr[k];
    }

    // EVERY active Thunder Tornado discharges simultaneous 3D lightning bolts (up to 200 live strikes!)
    if (!finishState && stormZapSlots.length > 0 && (ts - lastStormZapAt) >= 220) {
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

    if (!finishState && blizzSlots.length > 0 && (ts - lastBlizzBurstAt) >= 720) {
      lastBlizzBurstAt = ts;
      const count = Math.min(blizzSlots.length, 6);
      for (let i = 0; i < count; i++) {
        const bb = VORTEX_META_BASE + blizzSlots[i] * 3;
        const bp = worldCoordsForGrid(meta[bb + 1] * 0.01, meta[bb + 2] * 0.01);
        freezeVfx.trigger(bp.wx, bp.wy, bp.wz);
      }
    }

    const totalShake = Math.min(1.5, meteorVfx.getShake() + lightningVfx.getShake() * 0.65 + (maxVortexSmooth * 0.14));
    const flashAmt = lightningVfx.getFlash();

    camera.update(dt, totalShake);
    lastMatrices = camera.getMatrices(viewW, viewH);
    const { viewProj: vp, eye, right: camRight, up: camUp } = lastMatrices;

    if (terrainDirty || (stepped && (tick & 1) === 0)) {
      terrain.updateTextures(grid);
      terrainDirty = false;
    }
    const burningCount = meta[17];
    if (propsDirty || (burningCount > 0 && tick - lastPropSyncTick >= 30)) {
      props.syncFromGrid(grid, tick);
      lastPropSyncTick = tick;
      propsDirty = false;
    }
    const heightTex = terrain.getHeightTex();

    // ── WebGL2 3D Render Passes ─────────────────────────────────────────────
    gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    waterSky.renderSky(timeSec, flashAmt);
    terrain.render(vp, eye, timeSec, flashAmt);
    props.render(vp, eye, timeSec, meta[31] !== 0, finishState?.killPos);
    waterSky.renderWater(vp, eye, heightTex, timeSec);
    if (alive) {
      islanders.render(vp, eye, heightTex, agents, NUM_AGENTS, timeSec, subTick, camera.state.dist, raveSmooth, lastFewSmooth);
    }

    if (activePower > 0 && hoverHit) {
      const rCol = POWER_COLORS_RGB[activePower] || [1, 1, 1];
      targetReticle.render(vp, heightTex, hoverHit.gx, hoverHit.gy, POWER_RADIUS[activePower] || 5, rCol, timeSec, true);
    }

    if (!finishState?.burst) popSparks.render(vp, camRight, camUp, timeSec);
    if (burningCount > 0) {
      firestormVfx.render(vp, camRight, camUp, grid, timeSec);
    }
    freezeVfx.render(vp, camRight, camUp, timeSec);
    spawnBeamVfx.render(vp, camRight, camUp, timeSec);
    for (let k = 0; k < MAX_VORTICES; k++) {
      const vr = vortexSmoothArr[k];
      if (vr > 0.01) {
        const base = VORTEX_META_BASE + k * 3;
        const vxGrid = meta[base + 1] * 0.01;
        const vyGrid = meta[base + 2] * 0.01;
        const { wx, wy, wz } = worldCoordsForGrid(vxGrid, vyGrid);
        vortexVfx.render(vp, camRight, camUp, wx, wy, wz, vr, timeSec + k * 2.17, vortexElemArr[k]);
      }
    }
    meteorVfx.render(vp, camRight, camUp, timeSec);
    lightningVfx.render(vp, camRight, camUp, timeSec);

    // A glacier or tornado can cover the entire victim. Composite the
    // single tumbling model above the impact, preserving its own depth.
    if (finishState) {
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      if (finishState.burst) popSparks.render(vp, camRight, camUp, timeSec);
      else if (hasVictim) {
        islanders.render(vp, eye, heightTex, lastVictim, 1, timeSec, 0, camera.state.dist, 0, 1);
      }
    }

    if (worldPoppers.length > 0) {
      updateWorldKillPoppers(meta, grid, vp, ts);
    }

    celebrationFx.updateAndRender(dt);

    if (frameNum % 4 === 0) {
      audio.update(meta);
      updateHud(meta, sim.getStepMs(), fpsEma, performance.now());
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

main();

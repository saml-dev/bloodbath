/**
 * Server-side Blood WebAssembly anti-cheat verifier for Bloodbath speedruns.
 * Runs the exact same compiled `civ.wasm` binary used in the browser to prove:
 *   1. The recorded move log actually brings all 10,000 islanders to 0.
 *   2. Player cast cadence obeys human click-rate bounds (blocks macro/frame-0 spam).
 *   3. Volcano bombs (flag=1) occur only after a real volcano eruption (at most 5, outside caldera).
 *   4. Reported run time matches the deterministic simulated finish tick.
 */

export type ReplayMove = [number, number, number, number, number]; // [relTick, powerId, gx10, gy10, flag]

export interface CleanReplay {
  v: 1;
  seed: number;
  idle: number;
  moves: ReplayMove[];
}

export interface VerifyResult {
  ok: true;
  simTimeMs: number;
  finishRelTick: number;
  verifiedPowersUsed: number;
}

export interface VerifyError {
  ok: false;
  error: string;
}

const META_LEN = 512;
const GRID_LEN = 64 * 64 * 4;
const NUM_AGENTS = 10000;
const AGENTS_LEN = NUM_AGENTS * 8;
const ALLOC_ALIGN = 16;

export const MAX_REPLAY_MOVES = 1200;
export const MAX_REPLAY_JSON_BYTES = 28000;
export const MAX_REPLAY_IDLE_TICKS = 900; // 30s max idle fast-forward
export const MAX_REPLAY_TICK = 9000; // 5 min max verified run duration
const MAX_POST_MOVE_TICKS = 900; // 30s max coast after final move
const MAX_VERIFY_WALL_MS = 2500; // hard safety cap against pathological inputs
const MAX_PLAYER_CASTS_PER_TICK = 4;
const MAX_PLAYER_CASTS_PER_SEC = 24; // sliding 30-tick (1s) window
const MAX_VOLCANO_BOMBS = 5;
const ALLOWED_REPLAY_POWERS = new Set([2, 3, 4, 5, 6, 7, 9, 10]);
const MIN_TIME_MS = 1200;

export function parseAndSanitizeReplay(raw: unknown): { replay: CleanReplay; json: string } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.v !== 1) return null;
  const rawSeed = Number(obj.seed);
  if (!Number.isFinite(rawSeed) || !Number.isInteger(rawSeed) || rawSeed < 1 || rawSeed > 0xffffffff) {
    return null;
  }
  const seed = rawSeed >>> 0;
  const rawIdle = Number(obj.idle);
  if (!Number.isFinite(rawIdle) || !Number.isInteger(rawIdle) || rawIdle < 0 || rawIdle > MAX_REPLAY_IDLE_TICKS) {
    return null;
  }
  if (!Array.isArray(obj.moves) || obj.moves.length === 0 || obj.moves.length > MAX_REPLAY_MOVES) {
    return null;
  }

  const cleanMoves: ReplayMove[] = [];
  let prevTick = 0;
  let volcanoBombs = 0;
  for (const item of obj.moves) {
    if (!Array.isArray(item) || item.length !== 5) return null;
    const t = Number(item[0]);
    const p = Number(item[1]);
    const x10 = Number(item[2]);
    const y10 = Number(item[3]);
    const flag = Number(item[4]);
    if (
      !Number.isInteger(t) || t < prevTick || t > MAX_REPLAY_TICK ||
      !Number.isInteger(p) || !ALLOWED_REPLAY_POWERS.has(p) ||
      !Number.isInteger(x10) || x10 < 30 || x10 > 610 ||
      !Number.isInteger(y10) || y10 < 30 || y10 > 610 ||
      (flag !== 0 && flag !== 1) ||
      (flag === 1 && p !== 3)
    ) {
      return null;
    }
    if (flag === 1) {
      volcanoBombs += 1;
      if (volcanoBombs > MAX_VOLCANO_BOMBS) return null;
      const gx = x10 / 10;
      const gy = y10 / 10;
      if ((gx - 32) * (gx - 32) + (gy - 32) * (gy - 32) < 100) return null;
    }
    prevTick = t;
    cleanMoves.push([t, p, x10, y10, flag]);
  }

  const replay: CleanReplay = { v: 1, seed, idle: rawIdle, moves: cleanMoves };
  const json = JSON.stringify(replay);
  if (json.length > MAX_REPLAY_JSON_BYTES) return null;
  return { replay, json };
}

interface WasmRunner {
  memory: WebAssembly.Memory;
  metaPtr: number;
  gridPtr: number;
  agentsPtr: number;
  civInit: (...args: number[]) => number;
  civStep: (...args: number[]) => number;
  civPower: (...args: number[]) => number;
}

const runnerCache = new WeakMap<WebAssembly.Module, WasmRunner>();

function getRunner(mod: WebAssembly.Module): WasmRunner {
  const existing = runnerCache.get(mod);
  if (existing) return existing;

  const instance = new WebAssembly.Instance(mod, {});
  const ex = instance.exports as Record<string, unknown>;
  if (typeof ex.__wasm_call_ctors === "function") {
    (ex.__wasm_call_ctors as () => void)();
  }
  const memory = ex.memory as WebAssembly.Memory;
  const bloodAlloc = ex.blood_alloc as (bytes: number, align: number) => number;
  const civInit = ex.civ_init as (...args: number[]) => number;
  const civStep = ex.civ_step as (...args: number[]) => number;
  const civPower = ex.civ_power as (...args: number[]) => number;

  const metaPtr = bloodAlloc(META_LEN * 4, ALLOC_ALIGN) >>> 0;
  const gridPtr = bloodAlloc(GRID_LEN * 4, ALLOC_ALIGN) >>> 0;
  const agentsPtr = bloodAlloc(AGENTS_LEN * 4, ALLOC_ALIGN) >>> 0;
  if (!metaPtr || !gridPtr || !agentsPtr) {
    throw new Error("civ.wasm allocation failed");
  }

  const runner: WasmRunner = { memory, metaPtr, gridPtr, agentsPtr, civInit, civStep, civPower };
  runnerCache.set(mod, runner);
  return runner;
}

export function verifyReplayWithWasm(mod: WebAssembly.Module, replay: CleanReplay): VerifyResult | VerifyError {
  const moves = replay.moves;
  // 1. Pre-check player click-rate limits before running Wasm
  const playerTicks: number[] = [];
  let sameTickCount = 0;
  let lastPlayerTick = -1;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i]!;
    if (m[4] !== 0) continue; // skip volcano bombs
    const t = m[0];
    if (t === lastPlayerTick) {
      sameTickCount += 1;
      if (sameTickCount > MAX_PLAYER_CASTS_PER_TICK) {
        return { ok: false, error: "Run rejected: invalid click cadence." };
      }
    } else {
      lastPlayerTick = t;
      sameTickCount = 1;
    }
    playerTicks.push(t);
  }
  if (playerTicks.length === 0) {
    return { ok: false, error: "Run rejected: no player actions recorded." };
  }
  // Sliding 30-tick (1-second) window check
  let left = 0;
  for (let right = 0; right < playerTicks.length; right++) {
    while (playerTicks[right]! - playerTicks[left]! >= 30) left++;
    if (right - left + 1 > MAX_PLAYER_CASTS_PER_SEC) {
      return { ok: false, error: "Run rejected: abnormal click rate." };
    }
  }

  // 2. Execute deterministically in Blood Wasm
  const tStart = Date.now();
  const r = getRunner(mod);
  r.civInit(r.metaPtr, META_LEN, r.gridPtr, GRID_LEN, r.agentsPtr, AGENTS_LEN, NUM_AGENTS, replay.seed >>> 0);

  for (let i = 0; i < replay.idle; i++) {
    r.civStep(r.metaPtr, META_LEN, r.gridPtr, GRID_LEN, r.agentsPtr, AGENTS_LEN);
  }

  const lastMoveTick = moves[moves.length - 1]![0];
  const maxRelTick = Math.min(MAX_REPLAY_TICK, lastMoveTick + MAX_POST_MOVE_TICKS);
  let moveIdx = 0;
  let volcanoTick = -1;
  let volcanoBombsSeen = 0;

  for (let relTick = 0; relTick <= maxRelTick; relTick++) {
    if ((relTick & 63) === 63 && (Date.now() - tStart) > MAX_VERIFY_WALL_MS) {
      return { ok: false, error: "Run verification timed out." };
    }
    while (moveIdx < moves.length && moves[moveIdx]![0] === relTick) {
      const m = moves[moveIdx++]!;
      const powerId = m[1];
      const gx = m[2] / 10;
      const gy = m[3] / 10;
      const isVolcanoBomb = m[4] === 1;

      if (isVolcanoBomb) {
        volcanoBombsSeen += 1;
        if (
          volcanoTick < 0 ||
          volcanoBombsSeen > MAX_VOLCANO_BOMBS ||
          relTick < volcanoTick + 10 ||
          relTick > volcanoTick + 95
        ) {
          return { ok: false, error: "Run rejected: invalid volcanic bomb timing." };
        }
      }

      r.civPower(r.metaPtr, META_LEN, r.gridPtr, GRID_LEN, r.agentsPtr, AGENTS_LEN, powerId, 0, gx, gy);

      const metaAfterPower = new Uint32Array(r.memory.buffer, r.metaPtr, 32);
      if (volcanoTick < 0 && metaAfterPower[31] !== 0) {
        volcanoTick = relTick;
      }
    }

    r.civStep(r.metaPtr, META_LEN, r.gridPtr, GRID_LEN, r.agentsPtr, AGENTS_LEN);

    const meta = new Uint32Array(r.memory.buffer, r.metaPtr, 32);
    if (volcanoTick < 0 && meta[31] !== 0) {
      volcanoTick = relTick;
    }

    const alive = meta[3]! >>> 0;
    if (alive === 0) {
      const finishRelTick = relTick + 1;
      const simTimeMs = Math.max(MIN_TIME_MS, Math.round((finishRelTick / 30) * 1000));
      return {
        ok: true,
        simTimeMs,
        finishRelTick,
        verifiedPowersUsed: playerTicks.length,
      };
    }
  }

  return { ok: false, error: "Run verification failed: island was not cleared." };
}

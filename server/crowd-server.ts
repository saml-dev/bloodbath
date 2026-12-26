import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { validatePlayerName } from "./name-filter.ts";

const PORT = Number(process.env.PORT ?? 3456);
const HOST = process.env.HOST ?? "127.0.0.1";
const WEB_ROOT = resolve(import.meta.dir, "..", "web");
const LB_FILE = resolve(import.meta.dir, "local-leaderboard.json");
const METRICS_FILE = resolve(import.meta.dir, "local-metrics.json");
const TOKEN_FILE = resolve(process.env.HOME || "", ".config/bloodbath/metrics-token");
const MIN_TIME_MS = 1200;
const MAX_TIME_MS = 3_600_000;
const MAX_BODY_BYTES = 2048;
const MAX_SCORE_BODY_BYTES = 16384;
const MAX_REPLAY_MOVES = 600;
const MAX_REPLAY_JSON_BYTES = 14000;
const MAX_REPLAY_IDLE_TICKS = 900;
const MAX_REPLAY_TICK = 108000;
const ALLOWED_REPLAY_POWERS = new Set([2, 3, 4, 5, 6, 7]);
const MAX_STORED_ENTRIES = 500;
const MAX_TRACKED_PLAYERS = 25_000;
const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype", "tostring", "valueof"]);

function sanitizeEntryId(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().slice(0, 24);
  if (!/^[A-Za-z0-9_-]{8,24}$/.test(cleaned)) return "";
  return cleaned;
}

function makeEntryId(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

function sanitizeReplay(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.v !== 1) return null;
  const rawSeed = Number(obj.seed);
  if (!Number.isFinite(rawSeed) || !Number.isInteger(rawSeed) || rawSeed < 1 || rawSeed > 0xffffffff) return null;
  const seed = rawSeed >>> 0;
  const rawIdle = Number(obj.idle);
  if (!Number.isFinite(rawIdle) || !Number.isInteger(rawIdle) || rawIdle < 0 || rawIdle > MAX_REPLAY_IDLE_TICKS) return null;
  if (!Array.isArray(obj.moves) || obj.moves.length === 0 || obj.moves.length > MAX_REPLAY_MOVES) return null;
  const cleanMoves: Array<[number, number, number, number, number]> = [];
  let prevTick = 0;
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
    prevTick = t;
    cleanMoves.push([t, p, x10, y10, flag]);
  }
  const json = JSON.stringify({ v: 1, seed, idle: rawIdle, moves: cleanMoves });
  if (json.length > MAX_REPLAY_JSON_BYTES) return null;
  return json;
}

function clampInt(raw: unknown, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function loadLocalMetrics() {
  try {
    if (existsSync(METRICS_FILE)) {
      const parsed = JSON.parse(readFileSync(METRICS_FILE, "utf8"));
      const safePlayers = Object.create(null);
      if (parsed.players && typeof parsed.players === "object") {
        for (const [k, v] of Object.entries(parsed.players)) {
          if (sanitizePlayerId(k)) safePlayers[k] = v;
        }
      }
      parsed.players = safePlayers;
      return parsed;
    }
  } catch {}
  return {
    rounds: { started: 0, completed: 0, abandoned: 0, durationSumMs: 0, fastestMs: null as number | null },
    villagers: { killed: 0, drowned: 0, burned: 0, direct: 0 },
    powers: { total: 0, party: 0, zap: 0, meteor: 0, freeze: 0, tornado: 0, fire: 0 },
    combos: { total: 0, firenado: 0, thundernado: 0, blizzardnado: 0, volcano: 0, shatter: 0, rave: 0, steam: 0 },
    devices: { mobile: 0, desktop: 0 },
    players: Object.create(null) as Record<string, { rounds: number; completed: number; kills: number }>,
    recent: [] as unknown[],
    updatedAt: null as string | null,
  };
}

const localMetrics = loadLocalMetrics();

let metricsFlushTimer: ReturnType<typeof setTimeout> | null = null;
function saveLocalMetrics() {
  if (metricsFlushTimer) return;
  metricsFlushTimer = setTimeout(() => {
    metricsFlushTimer = null;
    try {
      writeFileSync(METRICS_FILE, JSON.stringify(localMetrics, null, 2));
    } catch {}
  }, 250);
}

function readLocalMetricsToken(): string {
  if (process.env.METRICS_TOKEN) return process.env.METRICS_TOKEN.trim();
  try {
    if (existsSync(TOKEN_FILE)) return readFileSync(TOKEN_FILE, "utf8").trim();
  } catch {}
  return "";
}

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const da = createHash("sha256").update(a, "utf8").digest();
  const db = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(da, db);
}

async function readBoundedText(req: Request, maxBytes: number): Promise<{ ok: true; text: string } | { ok: false; status: number }> {
  const contentLen = req.headers.get("Content-Length");
  if (contentLen !== null) {
    const parsed = Number(contentLen);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > maxBytes) {
      return { ok: false, status: 413 };
    }
  }
  const body = req.body;
  if (!body) return { ok: false, status: 400 };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch {}
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400 };
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  if (total === 0) return { ok: false, status: 400 };
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(out) };
}

function isSameOriginPost(req: Request, url: URL): boolean {
  const fetchSite = (req.headers.get("Sec-Fetch-Site") || "").trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "same-site" && fetchSite !== "none") {
    return false;
  }
  const origin = req.headers.get("Origin");
  if (origin && origin !== url.origin) return false;
  return true;
}

interface StoredEntry {
  playerId: string;
  entryId: string;
  name: string;
  timeMs: number;
  powersUsed: number;
  createdAt: number;
  updatedAt: number;
  replayJson?: string | null;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function loadStore(): Map<string, StoredEntry> {
  const map = new Map<string, StoredEntry>();
  try {
    if (existsSync(LB_FILE)) {
      const raw = JSON.parse(readFileSync(LB_FILE, "utf8"));
      if (Array.isArray(raw)) {
        for (const row of raw) {
          if (row && typeof row.playerId === "string" && typeof row.name === "string" && Number.isFinite(row.timeMs)) {
            if (!row.entryId || typeof row.entryId !== "string") row.entryId = makeEntryId();
            map.set(row.playerId, row);
          }
        }
      }
    }
  } catch {}
  return map;
}

let storeFlushTimer: ReturnType<typeof setTimeout> | null = null;
function saveStore(map: Map<string, StoredEntry>): void {
  if (storeFlushTimer) return;
  storeFlushTimer = setTimeout(() => {
    storeFlushTimer = null;
    try {
      writeFileSync(LB_FILE, JSON.stringify(Array.from(map.values()), null, 2));
    } catch {}
  }, 250);
}

function pruneStoreCap(map: Map<string, StoredEntry>): void {
  if (map.size <= MAX_STORED_ENTRIES) return;
  const sorted = Array.from(map.values()).sort((a, b) => (a.timeMs - b.timeMs) || (a.updatedAt - b.updatedAt));
  for (let i = MAX_STORED_ENTRIES; i < sorted.length; i++) {
    map.delete(sorted[i]!.playerId);
  }
}

function pruneTrackedPlayersCap(): void {
  const keys = Object.keys(localMetrics.players);
  if (keys.length <= MAX_TRACKED_PLAYERS) return;
  const excess = keys.length - MAX_TRACKED_PLAYERS;
  keys.sort((a, b) => {
    const pa = localMetrics.players[a];
    const pb = localMetrics.players[b];
    const ca = pa?.completed ?? 0;
    const cb = pb?.completed ?? 0;
    if (ca !== cb) return ca - cb;
    return (pa?.lastSeenAt ?? 0) - (pb?.lastSeenAt ?? 0);
  });
  for (let i = 0; i < excess; i++) {
    delete localMetrics.players[keys[i]!];
  }
}

const store = loadStore();

function sortedEntries(): StoredEntry[] {
  return Array.from(store.values()).sort((a, b) => (a.timeMs - b.timeMs) || (a.updatedAt - b.updatedAt));
}

function getTop10(callerPlayerId = "") {
  return sortedEntries().slice(0, 10).map((r, idx) => ({
    rank: idx + 1,
    name: r.name,
    timeMs: r.timeMs,
    powersUsed: r.powersUsed,
    updatedAt: r.updatedAt,
    isMe: Boolean(callerPlayerId && r.playerId === callerPlayerId),
    replayId: r.replayJson && r.entryId ? r.entryId : null,
  }));
}

function sanitizePlayerId(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().slice(0, 64);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(cleaned)) return "";
  if (RESERVED_IDS.has(cleaned.toLowerCase())) return "";
  return cleaned;
}

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function resolveStaticPath(pathname: string): string | null {
  let decoded: string;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  const rel = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  if (!rel || rel.includes("\0")) return null;
  const full = resolve(WEB_ROOT, rel);
  if (full !== WEB_ROOT && !full.startsWith(WEB_ROOT + sep)) return null;
  if (!existsSync(full)) return null;
  const st = statSync(full);
  if (st.isDirectory()) {
    const idx = resolve(full, "index.html");
    return existsSync(idx) ? idx : null;
  }
  return full;
}

const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  async fetch(req) {
    const url = new URL(req.url);

    if (req.method === "GET" && url.pathname === "/api/metrics") {
      const expected = readLocalMetricsToken();
      const auth = req.headers.get("Authorization") || "";
      const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      if (!expected || expected.length < 16 || !constantTimeEqual(bearer, expected)) {
        return new Response("Not found", { status: 404 });
      }
      const pVals = Object.values(localMetrics.players) as Array<{ completed: number }>;
      return jsonResp({
        ok: true,
        players: {
          unique: pVals.length,
          finishers: pVals.filter((p) => p.completed > 0).length,
          leaderboardEntries: store.size,
          mobileRuns: localMetrics.devices.mobile,
          desktopRuns: localMetrics.devices.desktop,
        },
        rounds: {
          started: localMetrics.rounds.started,
          completed: localMetrics.rounds.completed,
          abandoned: localMetrics.rounds.abandoned,
          completionRatePct: localMetrics.rounds.started > 0 ? Math.round((localMetrics.rounds.completed / localMetrics.rounds.started) * 1000) / 10 : 0,
          avgCompletionMs: localMetrics.rounds.completed > 0 ? Math.round(localMetrics.rounds.durationSumMs / localMetrics.rounds.completed) : null,
          fastestMs: localMetrics.rounds.fastestMs,
        },
        villagers: localMetrics.villagers,
        powers: localMetrics.powers,
        combos: localMetrics.combos,
        recent: localMetrics.recent,
        updatedAt: localMetrics.updatedAt,
      });
    }

    if (req.method === "POST" && url.pathname.startsWith("/api/") && !isSameOriginPost(req, url)) {
      return jsonResp({ ok: false, error: "Forbidden origin." }, 403);
    }

    if (req.method === "POST" && url.pathname === "/api/telemetry") {
      const readRes = await readBoundedText(req, MAX_BODY_BYTES);
      if (!readRes.ok) return jsonResp({ ok: false }, readRes.status);
      const rawText = readRes.text;
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return jsonResp({ ok: false }, 400);
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return jsonResp({ ok: false }, 400);
      }
      const body = parsed as Record<string, unknown>;
      const pid = sanitizePlayerId(body.playerId);
      if (!pid) return jsonResp({ ok: false }, 400);
      const completed = body.completed === true;
      const durationMs = clampInt(body.durationMs, 0, MAX_TIME_MS);
      if (completed && durationMs < MIN_TIME_MS) return jsonResp({ ok: false }, 400);
      const kills = completed ? 10000 : clampInt(body.kills, 0, 10000);
      const drowned = clampInt(body.drowned, 0, kills);
      const burned = clampInt(body.burned, 0, Math.max(0, kills - drowned));
      const direct = clampInt(body.direct, 0, Math.max(0, kills - drowned - burned));
      const pObj = (body.powers && typeof body.powers === "object" && !Array.isArray(body.powers)) ? (body.powers as Record<string, unknown>) : {};
      const cObj = (body.combos && typeof body.combos === "object" && !Array.isArray(body.combos)) ? (body.combos as Record<string, unknown>) : {};
      const pKeys = ["party", "zap", "meteor", "freeze", "tornado", "fire"] as const;
      const cKeys = ["firenado", "thundernado", "blizzardnado", "volcano", "shatter", "rave", "steam"] as const;
      let pSum = 0;
      const pVals: Record<string, number> = {};
      for (const k of pKeys) {
        const v = clampInt(pObj[k], 0, 5000);
        pVals[k] = v;
        pSum += v;
      }
      if (pSum <= 0) return jsonResp({ ok: false }, 400);
      for (const k of pKeys) localMetrics.powers[k] += pVals[k]!;
      localMetrics.powers.total += pSum;
      for (const k of cKeys) {
        const v = clampInt(cObj[k], 0, 500);
        localMetrics.combos[k] += v;
        localMetrics.combos.total += v;
      }
      localMetrics.rounds.started += 1;
      if (completed) {
        localMetrics.rounds.completed += 1;
        localMetrics.rounds.durationSumMs += durationMs;
        if (localMetrics.rounds.fastestMs == null || durationMs < localMetrics.rounds.fastestMs) {
          localMetrics.rounds.fastestMs = durationMs;
        }
      } else {
        localMetrics.rounds.abandoned += 1;
      }
      localMetrics.villagers.killed += kills;
      localMetrics.villagers.drowned += drowned;
      localMetrics.villagers.burned += burned;
      localMetrics.villagers.direct += direct;
      const device = body.device === "mobile" ? "mobile" : (body.device === "desktop" ? "desktop" : "unknown");
      if (device === "mobile") localMetrics.devices.mobile += 1;
      else if (device === "desktop") localMetrics.devices.desktop += 1;
      const prev = Object.hasOwn(localMetrics.players, pid)
        ? localMetrics.players[pid]!
        : { rounds: 0, completed: 0, kills: 0, lastSeenAt: 0 };
      prev.rounds += 1;
      if (completed) prev.completed += 1;
      prev.kills += kills;
      prev.lastSeenAt = Date.now();
      localMetrics.players[pid] = prev;
      pruneTrackedPlayersCap();
      localMetrics.recent.unshift({ at: new Date().toISOString(), playerId: pid, completed, durationMs, kills, powers: pSum, device });
      if (localMetrics.recent.length > 20) localMetrics.recent.length = 20;
      localMetrics.updatedAt = new Date().toISOString();
      saveLocalMetrics();
      return jsonResp({ ok: true });
    }

    if (req.method === "GET" && (url.pathname === "/api/leaderboard" || url.pathname === "/api/status")) {
      const callerId = sanitizePlayerId(req.headers.get("X-Player-Id"));
      const top10 = getTop10(callerId);
      const tenthMs = top10.length >= 10 ? top10[9]!.timeMs : null;
      return jsonResp({ ok: true, top10, totalPlayers: store.size, tenthMs });
    }

    if (req.method === "GET" && url.pathname === "/api/replay") {
      const entryId = sanitizeEntryId(url.searchParams.get("id"));
      if (!entryId) return jsonResp({ ok: false, error: "Invalid replay ID." }, 400);
      const top10Raw = sortedEntries().slice(0, 10);
      const idx = top10Raw.findIndex((r) => r.entryId === entryId && r.replayJson);
      if (idx < 0) return jsonResp({ ok: false, error: "Replay not found." }, 404);
      const row = top10Raw[idx]!;
      try {
        return jsonResp({
          ok: true,
          entry: { rank: idx + 1, name: row.name, timeMs: row.timeMs, powersUsed: row.powersUsed },
          replay: JSON.parse(row.replayJson!),
        });
      } catch {
        return jsonResp({ ok: false, error: "Replay unavailable." }, 404);
      }
    }

    if (req.method === "POST" && (url.pathname === "/api/score" || url.pathname === "/api/rename")) {
      const maxBytes = url.pathname === "/api/score" ? MAX_SCORE_BODY_BYTES : MAX_BODY_BYTES;
      const readRes = await readBoundedText(req, maxBytes);
      if (!readRes.ok) {
        return jsonResp({ ok: false, error: readRes.status === 413 ? "Payload too large." : "Invalid request payload." }, readRes.status);
      }
      const rawText = readRes.text;
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return jsonResp({ ok: false, error: "Invalid JSON." }, 400);
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return jsonResp({ ok: false, error: "Invalid JSON object." }, 400);
      }
      const body = parsed as Record<string, unknown>;

      const playerId = sanitizePlayerId(body.playerId);
      if (!playerId) return jsonResp({ ok: false, error: "Invalid player ID." }, 400);

      const check = validatePlayerName(body.name);
      if (!check.ok) return jsonResp({ ok: false, error: check.error || "Please choose a different name." }, 400);

      const now = Date.now();
      if (url.pathname === "/api/rename") {
        const cur = store.get(playerId);
        if (cur) {
          cur.name = check.name;
          saveStore(store);
        }
        const sorted = sortedEntries();
        const idx = sorted.findIndex((r) => r.playerId === playerId);
        return jsonResp({
          ok: true,
          name: check.name,
          rank: idx >= 0 ? idx + 1 : null,
          bestMs: cur?.timeMs ?? null,
          top10: getTop10(playerId),
          totalPlayers: store.size,
        });
      }

      const rawTime = Number(body.timeMs);
      if (!Number.isFinite(rawTime) || !Number.isInteger(rawTime) || rawTime < MIN_TIME_MS || rawTime > MAX_TIME_MS) {
        return jsonResp({ ok: false, error: "Invalid run time." }, 400);
      }
      const rawPowers = Number(body.powersUsed);
      const powersUsed = Number.isFinite(rawPowers) ? Math.max(0, Math.min(99999, Math.trunc(rawPowers))) : 0;
      const replayJson = sanitizeReplay(body.replay);

      const cur = store.get(playerId);
      let isNewBest = false;
      if (!cur) {
        store.set(playerId, {
          playerId,
          entryId: makeEntryId(),
          name: check.name,
          timeMs: rawTime,
          powersUsed,
          createdAt: now,
          updatedAt: now,
          replayJson,
        });
        isNewBest = true;
      } else if (rawTime < cur.timeMs) {
        cur.entryId = cur.entryId || makeEntryId();
        cur.name = check.name;
        cur.timeMs = rawTime;
        cur.powersUsed = powersUsed;
        cur.updatedAt = now;
        cur.replayJson = replayJson;
        isNewBest = true;
      } else {
        cur.name = check.name;
      }
      pruneStoreCap(store);
      saveStore(store);

      const sorted = sortedEntries();
      const myIdx = sorted.findIndex((r) => r.playerId === playerId);
      const aheadOfRun = sorted.filter((r) => r.timeMs <= rawTime && r.playerId !== playerId).length;
      const runRank = (isNewBest && myIdx >= 0) ? (myIdx + 1) : (aheadOfRun + 1);

      return jsonResp({
        ok: true,
        name: check.name,
        timeMs: rawTime,
        bestMs: store.get(playerId)?.timeMs ?? rawTime,
        rank: myIdx >= 0 ? myIdx + 1 : aheadOfRun + 1,
        runRank,
        isTop10: runRank <= 10,
        isNewBest,
        top10: getTop10(playerId),
        totalPlayers: store.size,
      });
    }

    if (url.pathname.startsWith("/api/")) {
      return jsonResp({ ok: false, error: "Not found." }, 404);
    }

    const filePath = resolveStaticPath(url.pathname);
    if (!filePath) return new Response("Not found", { status: 404 });
    const mime = MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
    return new Response(Bun.file(filePath), {
      headers: {
        "Content-Type": mime,
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});

console.log(`Pocket Island 3D speedrun server listening on http://localhost:${server.port}`);

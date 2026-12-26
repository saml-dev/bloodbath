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
const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype", "tostring", "valueof"]);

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

function saveLocalMetrics() {
  try {
    writeFileSync(METRICS_FILE, JSON.stringify(localMetrics, null, 2));
  } catch {}
}

function readLocalMetricsToken(): string {
  if (process.env.METRICS_TOKEN) return process.env.METRICS_TOKEN.trim();
  try {
    if (existsSync(TOKEN_FILE)) return readFileSync(TOKEN_FILE, "utf8").trim();
  } catch {}
  return "";
}

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

interface StoredEntry {
  playerId: string;
  name: string;
  timeMs: number;
  powersUsed: number;
  createdAt: number;
  updatedAt: number;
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
            map.set(row.playerId, row);
          }
        }
      }
    }
  } catch {}
  return map;
}

function saveStore(map: Map<string, StoredEntry>): void {
  try {
    writeFileSync(LB_FILE, JSON.stringify(Array.from(map.values()), null, 2));
  } catch {}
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
      return new Response(
        JSON.stringify({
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
        }),
        { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } },
      );
    }

    if (req.method === "POST" && url.pathname === "/api/telemetry") {
      const rawText = await req.text();
      if (!rawText || rawText.length > 2048) return jsonResp({ ok: false }, 400);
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
      localMetrics.villagers.drowned += clampInt(body.drowned, 0, 10000);
      localMetrics.villagers.burned += clampInt(body.burned, 0, 10000);
      localMetrics.villagers.direct += clampInt(body.direct, 0, 10000);
      const device = body.device === "mobile" ? "mobile" : (body.device === "desktop" ? "desktop" : "unknown");
      if (device === "mobile") localMetrics.devices.mobile += 1;
      else if (device === "desktop") localMetrics.devices.desktop += 1;
      const prev = Object.hasOwn(localMetrics.players, pid)
        ? localMetrics.players[pid]!
        : { rounds: 0, completed: 0, kills: 0 };
      prev.rounds += 1;
      if (completed) prev.completed += 1;
      prev.kills += kills;
      localMetrics.players[pid] = prev;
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

    if (req.method === "POST" && (url.pathname === "/api/score" || url.pathname === "/api/rename")) {
      const rawText = await req.text();
      if (!rawText || rawText.length > MAX_BODY_BYTES) {
        return jsonResp({ ok: false, error: "Invalid request payload." }, 400);
      }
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

      const cur = store.get(playerId);
      let isNewBest = false;
      if (!cur) {
        store.set(playerId, { playerId, name: check.name, timeMs: rawTime, powersUsed, createdAt: now, updatedAt: now });
        isNewBest = true;
      } else if (rawTime < cur.timeMs) {
        cur.name = check.name;
        cur.timeMs = rawTime;
        cur.powersUsed = powersUsed;
        cur.updatedAt = now;
        isNewBest = true;
      } else {
        cur.name = check.name;
      }
      saveStore(store);

      const sorted = sortedEntries();
      const myIdx = sorted.findIndex((r) => r.playerId === playerId);
      const aheadOfRun = sorted.filter((r) => r.timeMs <= rawTime && r.playerId !== playerId).length;
      const runRank = isNewBest ? (myIdx + 1) : (aheadOfRun + 1);

      return jsonResp({
        ok: true,
        name: check.name,
        timeMs: rawTime,
        bestMs: store.get(playerId)?.timeMs ?? rawTime,
        rank: myIdx + 1,
        runRank,
        isTop10: runRank <= 10,
        isNewBest,
        top10: getTop10(playerId),
        totalPlayers: store.size,
      });
    }

    const filePath = resolveStaticPath(url.pathname);
    if (!filePath) return new Response("Not found", { status: 404 });
    const mime = MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
    return new Response(Bun.file(filePath), {
      headers: {
        "Content-Type": mime,
        "Cache-Control": "no-cache",
      },
    });
  },
});

console.log(`Pocket Island 3D speedrun server listening on http://localhost:${server.port}`);

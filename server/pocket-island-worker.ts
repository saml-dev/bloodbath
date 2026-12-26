/**
 * Pocket Island 3D — Ultra-Cheap Cloudflare Worker + SQLite Durable Object Speedrun Leaderboard.
 *
 * Pure local 10,000 -> 0 speedrun sandbox (zero live WebSockets):
 *   - All static assets (index.html, civ.wasm, js/*, styles/*) are served FREE from Cloudflare
 *     Workers Static Assets without invoking this Worker.
 *   - Only /api/leaderboard, /api/score, and /api/rename invoke the Worker and the singleton
 *     SQLite Durable Object ("leaderboard-v1").
 */
import { DurableObject } from "cloudflare:workers";
import { validatePlayerName } from "./name-filter.ts";

interface Env {
  ISLAND_ROOM: DurableObjectNamespace<PocketIslandRoom>;
  ASSETS: Fetcher;
  METRICS_TOKEN?: string;
}

interface LeaderboardRow {
  rank: number;
  name: string;
  timeMs: number;
  powersUsed: number;
  updatedAt: number;
  isMe?: boolean;
}

const LEADERBOARD_SINGLETON = "leaderboard-v3";
const MIN_TIME_MS = 1200; // 1.2s anti-cheat floor for 10,000 -> 0
const MAX_TIME_MS = 3_600_000; // 1 hour ceiling
const MAX_BODY_BYTES = 2048;
const MAX_LEADERBOARD_ROWS = 500;
const MAX_METRICS_PLAYERS = 25000;
const WRITE_RATE_WINDOW_MS = 60_000;
const WRITE_RATE_MAX = 20;

const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype", "tostring", "valueof"]);

function jsonHeaders(extra: Record<string, string> = {}): Headers {
  return new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extra,
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: jsonHeaders(),
  });
}

function sanitizePlayerId(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().slice(0, 64);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(cleaned)) return "";
  if (RESERVED_IDS.has(cleaned.toLowerCase())) return "";
  return cleaned;
}

function clampInt(raw: unknown, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isAuthorizedMetricsRequest(request: Request, env: Env): boolean {
  const expected = env.METRICS_TOKEN;
  if (!expected || expected.length < 16) return false;
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const provided = auth.slice(7).trim();
  return constantTimeEqual(provided, expected);
}

function privateJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export class PocketIslandRoom extends DurableObject<Env> {
  private schemaReady = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  private ensureSchema(): void {
    if (this.schemaReady) return;
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS leaderboard (
        player_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        time_ms INTEGER NOT NULL,
        powers_used INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_leaderboard_time
        ON leaderboard (time_ms ASC, updated_at ASC);

      CREATE TABLE IF NOT EXISTS metrics_totals (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        rounds_started INTEGER NOT NULL DEFAULT 0,
        rounds_completed INTEGER NOT NULL DEFAULT 0,
        rounds_abandoned INTEGER NOT NULL DEFAULT 0,
        villagers_killed INTEGER NOT NULL DEFAULT 0,
        villagers_drowned INTEGER NOT NULL DEFAULT 0,
        villagers_burned INTEGER NOT NULL DEFAULT 0,
        villagers_direct INTEGER NOT NULL DEFAULT 0,
        powers_total INTEGER NOT NULL DEFAULT 0,
        p_party INTEGER NOT NULL DEFAULT 0,
        p_zap INTEGER NOT NULL DEFAULT 0,
        p_meteor INTEGER NOT NULL DEFAULT 0,
        p_freeze INTEGER NOT NULL DEFAULT 0,
        p_tornado INTEGER NOT NULL DEFAULT 0,
        p_fire INTEGER NOT NULL DEFAULT 0,
        c_firenado INTEGER NOT NULL DEFAULT 0,
        c_thundernado INTEGER NOT NULL DEFAULT 0,
        c_blizzardnado INTEGER NOT NULL DEFAULT 0,
        c_volcano INTEGER NOT NULL DEFAULT 0,
        c_shatter INTEGER NOT NULL DEFAULT 0,
        c_rave INTEGER NOT NULL DEFAULT 0,
        c_steam INTEGER NOT NULL DEFAULT 0,
        completed_duration_sum_ms INTEGER NOT NULL DEFAULT 0,
        fastest_ms INTEGER,
        mobile_runs INTEGER NOT NULL DEFAULT 0,
        desktop_runs INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0
      );
      INSERT OR IGNORE INTO metrics_totals (id) VALUES (1);

      CREATE TABLE IF NOT EXISTS metrics_players (
        player_id TEXT PRIMARY KEY,
        first_seen_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        rounds_started INTEGER NOT NULL DEFAULT 0,
        rounds_completed INTEGER NOT NULL DEFAULT 0,
        villagers_killed INTEGER NOT NULL DEFAULT 0,
        powers_used INTEGER NOT NULL DEFAULT 0,
        best_ms INTEGER,
        device TEXT NOT NULL DEFAULT 'unknown'
      );

      CREATE TABLE IF NOT EXISTS metrics_daily (
        day TEXT PRIMARY KEY,
        rounds_started INTEGER NOT NULL DEFAULT 0,
        rounds_completed INTEGER NOT NULL DEFAULT 0,
        villagers_killed INTEGER NOT NULL DEFAULT 0,
        powers_total INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS metrics_recent (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        player_id TEXT NOT NULL,
        completed INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        kills INTEGER NOT NULL,
        powers_total INTEGER NOT NULL,
        device TEXT NOT NULL
      );
    `);
    this.schemaReady = true;
  }

  private recordTelemetry(body: Record<string, unknown>): boolean {
    this.ensureSchema();
    const playerId = sanitizePlayerId(body.playerId);
    if (!playerId) return false;

    const now = Date.now();
    const completed = body.completed === true ? 1 : 0;
    const durationMs = clampInt(body.durationMs, 0, MAX_TIME_MS);
    if (completed && durationMs < MIN_TIME_MS) return false;

    const kills = completed ? 10000 : clampInt(body.kills, 0, 10000);
    const drowned = clampInt(body.drowned, 0, 10000);
    const burned = clampInt(body.burned, 0, 10000);
    const direct = clampInt(body.direct, 0, 10000);

    const pObj = (body.powers && typeof body.powers === "object" && !Array.isArray(body.powers))
      ? (body.powers as Record<string, unknown>)
      : {};
    const pParty = clampInt(pObj.party, 0, 5000);
    const pZap = clampInt(pObj.zap, 0, 5000);
    const pMeteor = clampInt(pObj.meteor, 0, 5000);
    const pFreeze = clampInt(pObj.freeze, 0, 5000);
    const pTornado = clampInt(pObj.tornado, 0, 5000);
    const pFire = clampInt(pObj.fire, 0, 5000);
    const powersTotal = pParty + pZap + pMeteor + pFreeze + pTornado + pFire;
    if (powersTotal <= 0) return false;

    const cObj = (body.combos && typeof body.combos === "object" && !Array.isArray(body.combos))
      ? (body.combos as Record<string, unknown>)
      : {};
    const cFirenado = clampInt(cObj.firenado, 0, 500);
    const cThundernado = clampInt(cObj.thundernado, 0, 500);
    const cBlizzardnado = clampInt(cObj.blizzardnado, 0, 500);
    const cVolcano = clampInt(cObj.volcano, 0, 500);
    const cShatter = clampInt(cObj.shatter, 0, 500);
    const cRave = clampInt(cObj.rave, 0, 500);
    const cSteam = clampInt(cObj.steam, 0, 500);

    const device = body.device === "mobile" ? "mobile" : (body.device === "desktop" ? "desktop" : "unknown");
    const mobileInc = device === "mobile" ? 1 : 0;
    const desktopInc = device === "desktop" ? 1 : 0;
    const validCompletedDuration = completed ? durationMs : 0;
    const day = new Date(now).toISOString().slice(0, 10);

    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `UPDATE metrics_totals SET
           rounds_started = rounds_started + 1,
           rounds_completed = rounds_completed + ?,
           rounds_abandoned = rounds_abandoned + ?,
           villagers_killed = villagers_killed + ?,
           villagers_drowned = villagers_drowned + ?,
           villagers_burned = villagers_burned + ?,
           villagers_direct = villagers_direct + ?,
           powers_total = powers_total + ?,
           p_party = p_party + ?,
           p_zap = p_zap + ?,
           p_meteor = p_meteor + ?,
           p_freeze = p_freeze + ?,
           p_tornado = p_tornado + ?,
           p_fire = p_fire + ?,
           c_firenado = c_firenado + ?,
           c_thundernado = c_thundernado + ?,
           c_blizzardnado = c_blizzardnado + ?,
           c_volcano = c_volcano + ?,
           c_shatter = c_shatter + ?,
           c_rave = c_rave + ?,
           c_steam = c_steam + ?,
           completed_duration_sum_ms = completed_duration_sum_ms + ?,
           fastest_ms = CASE
             WHEN ? > 0 AND (fastest_ms IS NULL OR ? < fastest_ms) THEN ?
             ELSE fastest_ms
           END,
           mobile_runs = mobile_runs + ?,
           desktop_runs = desktop_runs + ?,
           updated_at = ?
         WHERE id = 1`,
        completed,
        completed ? 0 : 1,
        kills,
        drowned,
        burned,
        direct,
        powersTotal,
        pParty,
        pZap,
        pMeteor,
        pFreeze,
        pTornado,
        pFire,
        cFirenado,
        cThundernado,
        cBlizzardnado,
        cVolcano,
        cShatter,
        cRave,
        cSteam,
        validCompletedDuration,
        validCompletedDuration,
        validCompletedDuration,
        validCompletedDuration,
        mobileInc,
        desktopInc,
        now,
      );

      this.ctx.storage.sql.exec(
        `INSERT INTO metrics_players (
           player_id, first_seen_at, last_seen_at, rounds_started, rounds_completed,
           villagers_killed, powers_used, best_ms, device
         ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)
         ON CONFLICT(player_id) DO UPDATE SET
           last_seen_at = excluded.last_seen_at,
           rounds_started = rounds_started + 1,
           rounds_completed = rounds_completed + excluded.rounds_completed,
           villagers_killed = villagers_killed + excluded.villagers_killed,
           powers_used = powers_used + excluded.powers_used,
           best_ms = CASE
             WHEN excluded.best_ms IS NOT NULL AND (best_ms IS NULL OR excluded.best_ms < best_ms)
             THEN excluded.best_ms
             ELSE best_ms
           END,
           device = excluded.device`,
        playerId,
        now,
        now,
        completed,
        kills,
        powersTotal,
        validCompletedDuration > 0 ? validCompletedDuration : null,
        device,
      );

      this.ctx.storage.sql.exec(
        `INSERT INTO metrics_daily (day, rounds_started, rounds_completed, villagers_killed, powers_total)
         VALUES (?, 1, ?, ?, ?)
         ON CONFLICT(day) DO UPDATE SET
           rounds_started = rounds_started + 1,
           rounds_completed = rounds_completed + excluded.rounds_completed,
           villagers_killed = villagers_killed + excluded.villagers_killed,
           powers_total = powers_total + excluded.powers_total`,
        day,
        completed,
        kills,
        powersTotal,
      );

      this.ctx.storage.sql.exec(
        `INSERT INTO metrics_recent (ts, player_id, completed, duration_ms, kills, powers_total, device)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        now,
        playerId,
        completed,
        durationMs,
        kills,
        powersTotal,
        device,
      );
      this.ctx.storage.sql.exec(
        `DELETE FROM metrics_recent WHERE id NOT IN (SELECT id FROM metrics_recent ORDER BY id DESC LIMIT 25)`,
      );
      this.ctx.storage.sql.exec(
        `DELETE FROM metrics_players WHERE player_id NOT IN (
           SELECT player_id FROM metrics_players ORDER BY rounds_completed DESC, last_seen_at DESC LIMIT ?
         )`,
        MAX_METRICS_PLAYERS,
      );
    });
    return true;
  }

  private queryMetrics() {
    this.ensureSchema();
    const t = this.ctx.storage.sql
      .exec<Record<string, number | null>>(`SELECT * FROM metrics_totals WHERE id = 1`)
      .one();
    const pStats = this.ctx.storage.sql
      .exec<{ unique_players: number; unique_finishers: number }>(
        `SELECT
           COUNT(*) AS unique_players,
           SUM(CASE WHEN rounds_completed > 0 THEN 1 ELSE 0 END) AS unique_finishers
         FROM metrics_players`,
      )
      .one();
    const daily = this.ctx.storage.sql
      .exec<{ day: string; rounds_started: number; rounds_completed: number; villagers_killed: number; powers_total: number }>(
        `SELECT day, rounds_started, rounds_completed, villagers_killed, powers_total
         FROM metrics_daily
         ORDER BY day DESC
         LIMIT 14`,
      )
      .toArray();
    const recent = this.ctx.storage.sql
      .exec<{ ts: number; player_id: string; completed: number; duration_ms: number; kills: number; powers_total: number; device: string }>(
        `SELECT ts, player_id, completed, duration_ms, kills, powers_total, device
         FROM metrics_recent
         ORDER BY id DESC
         LIMIT 20`,
      )
      .toArray();

    const roundsStarted = Number(t?.rounds_started ?? 0);
    const roundsCompleted = Number(t?.rounds_completed ?? 0);
    const durationSum = Number(t?.completed_duration_sum_ms ?? 0);
    const uniquePlayers = Number(pStats?.unique_players ?? 0);
    const uniqueFinishers = Number(pStats?.unique_finishers ?? 0);
    const cFirenado = Number(t?.c_firenado ?? 0);
    const cThundernado = Number(t?.c_thundernado ?? 0);
    const cBlizzardnado = Number(t?.c_blizzardnado ?? 0);
    const cVolcano = Number(t?.c_volcano ?? 0);
    const cShatter = Number(t?.c_shatter ?? 0);
    const cRave = Number(t?.c_rave ?? 0);
    const cSteam = Number(t?.c_steam ?? 0);

    return {
      ok: true,
      players: {
        unique: uniquePlayers,
        finishers: uniqueFinishers,
        leaderboardEntries: this.queryTotalPlayers(),
        mobileRuns: Number(t?.mobile_runs ?? 0),
        desktopRuns: Number(t?.desktop_runs ?? 0),
      },
      rounds: {
        started: roundsStarted,
        completed: roundsCompleted,
        abandoned: Number(t?.rounds_abandoned ?? 0),
        completionRatePct: roundsStarted > 0 ? Math.round((roundsCompleted / roundsStarted) * 1000) / 10 : 0,
        avgCompletionMs: roundsCompleted > 0 ? Math.round(durationSum / roundsCompleted) : null,
        fastestMs: t?.fastest_ms != null ? Number(t.fastest_ms) : null,
      },
      villagers: {
        killed: Number(t?.villagers_killed ?? 0),
        drowned: Number(t?.villagers_drowned ?? 0),
        burned: Number(t?.villagers_burned ?? 0),
        direct: Number(t?.villagers_direct ?? 0),
      },
      powers: {
        total: Number(t?.powers_total ?? 0),
        party: Number(t?.p_party ?? 0),
        zap: Number(t?.p_zap ?? 0),
        meteor: Number(t?.p_meteor ?? 0),
        freeze: Number(t?.p_freeze ?? 0),
        tornado: Number(t?.p_tornado ?? 0),
        fire: Number(t?.p_fire ?? 0),
      },
      combos: {
        total: cFirenado + cThundernado + cBlizzardnado + cVolcano + cShatter + cRave + cSteam,
        firenado: cFirenado,
        thundernado: cThundernado,
        blizzardnado: cBlizzardnado,
        volcano: cVolcano,
        shatter: cShatter,
        rave: cRave,
        steam: cSteam,
      },
      daily: daily.map((d) => ({
        day: d.day,
        started: Number(d.rounds_started),
        completed: Number(d.rounds_completed),
        kills: Number(d.villagers_killed),
        powers: Number(d.powers_total),
      })),
      recent: recent.map((r) => ({
        at: new Date(Number(r.ts)).toISOString(),
        playerId: r.player_id,
        completed: Boolean(r.completed),
        durationMs: Number(r.duration_ms),
        kills: Number(r.kills),
        powers: Number(r.powers_total),
        device: r.device,
      })),
      updatedAt: Number(t?.updated_at ?? 0) ? new Date(Number(t?.updated_at)).toISOString() : null,
    };
  }

  private queryTop10(callerPlayerId = ""): LeaderboardRow[] {
    this.ensureSchema();
    const rows = this.ctx.storage.sql
      .exec<{
        player_id: string;
        name: string;
        time_ms: number;
        powers_used: number;
        updated_at: number;
      }>(
        `SELECT player_id, name, time_ms, powers_used, updated_at
         FROM leaderboard
         ORDER BY time_ms ASC, updated_at ASC
         LIMIT 10`,
      )
      .toArray();
    return rows.map((r, idx) => ({
      rank: idx + 1,
      name: r.name,
      timeMs: Number(r.time_ms),
      powersUsed: Number(r.powers_used),
      updatedAt: Number(r.updated_at),
      isMe: Boolean(callerPlayerId && r.player_id === callerPlayerId),
    }));
  }

  private pruneBoundedTables(): void {
    this.ctx.storage.sql.exec(
      `DELETE FROM leaderboard WHERE player_id NOT IN (
         SELECT player_id FROM leaderboard ORDER BY time_ms ASC, updated_at ASC LIMIT ?
       )`,
      MAX_LEADERBOARD_ROWS,
    );
  }

  private queryTotalPlayers(): number {
    this.ensureSchema();
    const row = this.ctx.storage.sql
      .exec<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM leaderboard`)
      .one();
    return Number(row?.cnt ?? 0);
  }

  private queryRankForPlayer(playerId: string): { rank: number; timeMs: number } | null {
    this.ensureSchema();
    const existing = this.ctx.storage.sql
      .exec<{ time_ms: number; updated_at: number }>(
        `SELECT time_ms, updated_at FROM leaderboard WHERE player_id = ?`,
        playerId,
      )
      .toArray();
    if (existing.length === 0) return null;
    const { time_ms, updated_at } = existing[0]!;
    const ahead = this.ctx.storage.sql
      .exec<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM leaderboard
         WHERE time_ms < ? OR (time_ms = ? AND updated_at < ?)`,
        time_ms,
        time_ms,
        updated_at,
      )
      .one();
    return { rank: Number(ahead?.cnt ?? 0) + 1, timeMs: Number(time_ms) };
  }

  private queryRankForTime(timeMs: number): number {
    this.ensureSchema();
    const ahead = this.ctx.storage.sql
      .exec<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM leaderboard WHERE time_ms <= ?`, timeMs)
      .one();
    return Number(ahead?.cnt ?? 0) + 1;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    this.ensureSchema();

    if (request.method === "GET" && url.pathname === "/api/metrics") {
      return privateJsonResponse(this.queryMetrics());
    }

    if (request.method === "POST" && url.pathname === "/api/telemetry") {
      const text = await request.text();
      if (!text || text.length > MAX_BODY_BYTES) {
        return jsonResponse({ ok: false }, 400);
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return jsonResponse({ ok: false }, 400);
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return jsonResponse({ ok: false }, 400);
      }
      const recorded = this.recordTelemetry(parsed as Record<string, unknown>);
      return jsonResponse({ ok: recorded }, recorded ? 200 : 400);
    }

    if (request.method === "GET" && (url.pathname === "/api/leaderboard" || url.pathname === "/api/status")) {
      const callerId = sanitizePlayerId(request.headers.get("X-Player-Id"));
      const top10 = this.queryTop10(callerId);
      const totalPlayers = this.queryTotalPlayers();
      const tenthMs = top10.length >= 10 ? top10[9]!.timeMs : null;
      return jsonResponse({
        ok: true,
        top10,
        totalPlayers,
        tenthMs,
      });
    }

    if (request.method === "POST" && (url.pathname === "/api/score" || url.pathname === "/api/rename")) {
      const text = await request.text();
      if (!text || text.length > MAX_BODY_BYTES) {
        return jsonResponse({ ok: false, error: "Invalid request payload." }, 400);
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return jsonResponse({ ok: false, error: "Invalid JSON." }, 400);
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return jsonResponse({ ok: false, error: "Invalid JSON object." }, 400);
      }
      const body = parsed as Record<string, unknown>;

      const playerId = sanitizePlayerId(body.playerId);
      if (!playerId) {
        return jsonResponse({ ok: false, error: "Invalid player ID." }, 400);
      }

      const nameCheck = validatePlayerName(body.name);
      if (!nameCheck.ok) {
        return jsonResponse({ ok: false, error: nameCheck.error || "Please choose a different name." }, 400);
      }

      const now = Date.now();

      if (url.pathname === "/api/rename") {
        this.ctx.storage.sql.exec(
          `UPDATE leaderboard SET name = ? WHERE player_id = ?`,
          nameCheck.name,
          playerId,
        );
        const top10 = this.queryTop10(playerId);
        const my = this.queryRankForPlayer(playerId);
        return jsonResponse({
          ok: true,
          name: nameCheck.name,
          rank: my?.rank ?? null,
          bestMs: my?.timeMs ?? null,
          top10,
          totalPlayers: this.queryTotalPlayers(),
        });
      }

      const rawTime = Number(body.timeMs);
      if (!Number.isFinite(rawTime) || !Number.isInteger(rawTime) || rawTime < MIN_TIME_MS || rawTime > MAX_TIME_MS) {
        return jsonResponse({ ok: false, error: "Invalid run time." }, 400);
      }
      const rawPowers = Number(body.powersUsed);
      const powersUsed = Number.isFinite(rawPowers) ? Math.max(0, Math.min(99999, Math.trunc(rawPowers))) : 0;

      const existing = this.ctx.storage.sql
        .exec<{ time_ms: number }>(`SELECT time_ms FROM leaderboard WHERE player_id = ?`, playerId)
        .toArray();

      let isNewBest = false;
      if (existing.length === 0) {
        this.ctx.storage.sql.exec(
          `INSERT INTO leaderboard (player_id, name, time_ms, powers_used, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          playerId,
          nameCheck.name,
          rawTime,
          powersUsed,
          now,
          now,
        );
        isNewBest = true;
      } else if (rawTime < Number(existing[0]!.time_ms)) {
        this.ctx.storage.sql.exec(
          `UPDATE leaderboard SET name = ?, time_ms = ?, powers_used = ?, updated_at = ?
           WHERE player_id = ?`,
          nameCheck.name,
          rawTime,
          powersUsed,
          now,
          playerId,
        );
        isNewBest = true;
      } else {
        // Keep faster personal best, still honor updated name
        this.ctx.storage.sql.exec(
          `UPDATE leaderboard SET name = ? WHERE player_id = ?`,
          nameCheck.name,
          playerId,
        );
      }

      if (isNewBest) {
        this.pruneBoundedTables();
      }
      const my = this.queryRankForPlayer(playerId);
      const runRank = isNewBest ? (my?.rank ?? this.queryRankForTime(rawTime)) : this.queryRankForTime(rawTime);
      const top10 = this.queryTop10(playerId);
      const totalPlayers = this.queryTotalPlayers();
      return jsonResponse({
        ok: true,
        name: nameCheck.name,
        timeMs: rawTime,
        bestMs: my?.timeMs ?? rawTime,
        rank: my?.rank ?? runRank,
        runRank,
        isTop10: runRank <= 10,
        isNewBest,
        top10,
        totalPlayers,
      });
    }

    return jsonResponse({ ok: false, error: "Not found" }, 404);
  }
}

const ipWriteBuckets = new Map<string, { count: number; resetAt: number }>();

function checkWriteRateLimit(request: Request): boolean {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const now = Date.now();
  if (ipWriteBuckets.size > 2000) {
    for (const [k, v] of ipWriteBuckets) {
      if (v.resetAt <= now) ipWriteBuckets.delete(k);
    }
  }
  const cur = ipWriteBuckets.get(ip);
  if (!cur || cur.resetAt <= now) {
    ipWriteBuckets.set(ip, { count: 1, resetAt: now + WRITE_RATE_WINDOW_MS });
    return true;
  }
  if (cur.count >= WRITE_RATE_MAX) return false;
  cur.count += 1;
  return true;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/metrics") {
      if (!isAuthorizedMetricsRequest(request, env)) {
        return new Response("Not found", { status: 404 });
      }
      const id = env.ISLAND_ROOM.idFromName(LEADERBOARD_SINGLETON);
      const stub = env.ISLAND_ROOM.get(id);
      return stub.fetch(request);
    }

    if (
      url.pathname === "/api/leaderboard" ||
      url.pathname === "/api/score" ||
      url.pathname === "/api/rename" ||
      url.pathname === "/api/status" ||
      url.pathname === "/api/telemetry"
    ) {
      if (request.method === "POST" && !checkWriteRateLimit(request)) {
        return jsonResponse({ ok: false, error: "Too many requests." }, 429);
      }
      const id = env.ISLAND_ROOM.idFromName(LEADERBOARD_SINGLETON);
      const stub = env.ISLAND_ROOM.get(id);
      return stub.fetch(request);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not found", { status: 404 });
  },
};

/**
 * Bloodbath — Cloudflare Worker + SQLite Durable Object Speedrun Leaderboard & Private Metrics.
 *
 * Pure local 10,000 -> 0 speedrun sandbox (zero live WebSockets):
 *   - All static assets (index.html, civ.wasm, js/*, styles/*) are served FREE from Cloudflare
 *     Workers Static Assets without invoking this Worker.
 *   - Only /api/* invokes this Worker and the singleton SQLite Durable Object ("leaderboard-v4").
 */
import { DurableObject } from "cloudflare:workers";
import { validatePlayerName } from "./name-filter.ts";

interface Env {
  ISLAND_ROOM: DurableObjectNamespace<PocketIslandRoom>;
  ASSETS: Fetcher;
  METRICS_TOKEN?: string;
}

interface RawTop10Row {
  playerId: string;
  entryId: string;
  name: string;
  timeMs: number;
  powersUsed: number;
  updatedAt: number;
  replayJson: string | null;
}

interface LeaderboardRow {
  rank: number;
  name: string;
  timeMs: number;
  powersUsed: number;
  updatedAt: number;
  isMe: boolean;
  replayId: string | null;
}

interface LeaderboardCache {
  rawTop10: RawTop10Row[];
  totalPlayers: number;
  tenthMs: number | null;
}

const LEADERBOARD_SINGLETON = "leaderboard-v4";
const MIN_TIME_MS = 1200; // 1.2s anti-cheat floor for 10,000 -> 0
const MAX_TIME_MS = 3_600_000; // 1 hour ceiling
const MAX_BODY_BYTES = 2048;
const MAX_SCORE_BODY_BYTES = 16384; // accommodates optional compact replay log
const MAX_REPLAY_MOVES = 600;
const MAX_REPLAY_JSON_BYTES = 14000;
const MAX_REPLAY_IDLE_TICKS = 900; // 30s max idle fast-forward
const MAX_REPLAY_TICK = 108000; // 1 hour at 30 Hz
const ALLOWED_REPLAY_POWERS = new Set([2, 3, 4, 5, 6, 7]);
const MAX_LEADERBOARD_ROWS = 500;
const MAX_METRICS_PLAYERS = 25000;
const PRUNE_EVERY_N_WRITES = 200;

const WRITE_RATE_WINDOW_MS = 60_000;
const WRITE_RATE_MAX = 20;
const NEW_PLAYER_WINDOW_MS = 3_600_000;
const NEW_PLAYER_MAX_PER_SUBNET = 5;
const MAX_RATE_BUCKETS = 4096;

const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype", "tostring", "valueof"]);

function jsonHeaders(extra: Record<string, string> = {}): Headers {
  return new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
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

/**
 * Normalize client IP so IPv6 addresses are grouped by /64 subnet (first 4 hextets),
 * preventing trivial /128 address rotation from bypassing rate limits or growing maps.
 */
function normalizeClientSubnet(rawIp: string | null): string {
  const ip = (rawIp || "").trim();
  if (!ip) return "unknown";
  const lower = ip.toLowerCase();
  if (lower.startsWith("::ffff:") && lower.slice(7).includes(".")) {
    return lower.slice(7, 52);
  }
  if (!ip.includes(":")) return ip.slice(0, 45);
  // Expand compressed IPv6 "::" into full 8 hextets and take the /64 prefix (first 4)
  const parts = ip.split("::");
  const left = parts[0] ? parts[0].split(":").filter(Boolean) : [];
  const right = parts.length > 1 && parts[1] ? parts[1].split(":").filter(Boolean) : [];
  const missing = Math.max(0, 8 - left.length - right.length);
  const full = [...left, ...Array<string>(missing).fill("0"), ...right].slice(0, 8);
  return full
    .slice(0, 4)
    .map((h) => h.padStart(4, "0").toLowerCase())
    .join(":") + "::/64";
}

function checkBucketMap(
  map: Map<string, { count: number; resetAt: number }>,
  key: string,
  limit: number,
  windowMs: number,
): boolean {
  const now = Date.now();
  const cur = map.get(key);
  if (cur && cur.resetAt > now) {
    if (cur.count >= limit) return false;
    cur.count += 1;
    return true;
  }
  if (cur) map.delete(key);
  if (map.size >= MAX_RATE_BUCKETS) {
    // Prune expired buckets first; if still full, evict oldest insertion (O(1) bounded memory)
    for (const [k, v] of map) {
      if (v.resetAt <= now) map.delete(k);
      if (map.size < MAX_RATE_BUCKETS) break;
    }
    if (map.size >= MAX_RATE_BUCKETS) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
  }
  map.set(key, { count: 1, resetAt: now + windowMs });
  return true;
}

async function sha256Bytes(value: string): Promise<Uint8Array> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return new Uint8Array(digest);
}

/**
 * Constant-time token verification using SHA-256 + timingSafeEqual (no length leakage).
 */
async function isAuthorizedMetricsRequest(request: Request, env: Env): Promise<boolean> {
  const expected = env.METRICS_TOKEN?.trim() || "";
  if (expected.length < 16) return false;
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const provided = auth.slice(7).trim();
  if (!provided) return false;
  const [a, b] = await Promise.all([sha256Bytes(provided), sha256Bytes(expected)]);
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (x: BufferSource, y: BufferSource) => boolean;
  };
  if (typeof subtle.timingSafeEqual === "function") {
    return subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/**
 * Enforce same-origin on state-mutating POST /api/* endpoints to block cross-site no-cors spam.
 */
function isSameOriginPost(request: Request, url: URL): boolean {
  const fetchSite = (request.headers.get("Sec-Fetch-Site") || "").toLowerCase();
  if (fetchSite === "cross-site") return false;
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return false;
  return true;
}

/**
 * Stream-read request body with a strict byte ceiling so large chunked POSTs
 * abort immediately with HTTP 413 before entering the singleton Durable Object.
 */
async function readBoundedText(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; status: number; error: string }> {
  const clHeader = request.headers.get("Content-Length");
  if (clHeader !== null) {
    const cl = Number(clHeader);
    if (Number.isFinite(cl) && cl > maxBytes) {
      return { ok: false, status: 413, error: "Payload too large." };
    }
  }
  if (!request.body) {
    return { ok: false, status: 400, error: "Empty request body." };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {}
        return { ok: false, status: 413, error: "Payload too large." };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "Could not read request body." };
  }
  if (total === 0) {
    return { ok: false, status: 400, error: "Empty request body." };
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

export class PocketIslandRoom extends DurableObject<Env> {
  private schemaReady = false;
  private lbCache: LeaderboardCache | null = null;
  private telemetryWrites = 0;
  private readonly writeBuckets = new Map<string, { count: number; resetAt: number }>();
  private readonly newPlayerBuckets = new Map<string, { count: number; resetAt: number }>();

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
      CREATE INDEX IF NOT EXISTS idx_metrics_players_evict
        ON metrics_players (rounds_completed ASC, last_seen_at ASC);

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
    // Additive migration for deterministic Top-10 replays on existing leaderboard-v4
    try {
      this.ctx.storage.sql.exec(`ALTER TABLE leaderboard ADD COLUMN entry_id TEXT`);
    } catch {}
    try {
      this.ctx.storage.sql.exec(`ALTER TABLE leaderboard ADD COLUMN replay_json TEXT`);
    } catch {}
    this.ctx.storage.sql.exec(
      `CREATE INDEX IF NOT EXISTS idx_leaderboard_entry_id ON leaderboard (entry_id)`,
    );
    this.schemaReady = true;
  }

  private getLeaderboardCache(): LeaderboardCache {
    if (this.lbCache) return this.lbCache;
    this.ensureSchema();
    const rows = this.ctx.storage.sql
      .exec<{
        player_id: string;
        entry_id: string | null;
        name: string;
        time_ms: number;
        powers_used: number;
        updated_at: number;
        replay_json: string | null;
      }>(
        `SELECT player_id, entry_id, name, time_ms, powers_used, updated_at, replay_json
         FROM leaderboard
         ORDER BY time_ms ASC, updated_at ASC
         LIMIT 10`,
      )
      .toArray();
    const rawTop10: RawTop10Row[] = rows.map((r) => ({
      playerId: r.player_id,
      entryId: r.entry_id || "",
      name: r.name,
      timeMs: Number(r.time_ms),
      powersUsed: Number(r.powers_used),
      updatedAt: Number(r.updated_at),
      replayJson: typeof r.replay_json === "string" && r.replay_json.length > 0 ? r.replay_json : null,
    }));
    const countRow = this.ctx.storage.sql
      .exec<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM leaderboard`)
      .one();
    const totalPlayers = Number(countRow?.cnt ?? 0);
    const tenthMs = rawTop10.length >= 10 ? rawTop10[9]!.timeMs : null;
    this.lbCache = { rawTop10, totalPlayers, tenthMs };
    return this.lbCache;
  }

  private formatPublicTop10(callerPlayerId = ""): {
    top10: LeaderboardRow[];
    totalPlayers: number;
    tenthMs: number | null;
  } {
    const cache = this.getLeaderboardCache();
    return {
      top10: cache.rawTop10.map((r, idx) => ({
        rank: idx + 1,
        name: r.name,
        timeMs: r.timeMs,
        powersUsed: r.powersUsed,
        updatedAt: r.updatedAt,
        isMe: Boolean(callerPlayerId && r.playerId === callerPlayerId),
        replayId: r.replayJson && r.entryId ? r.entryId : null,
      })),
      totalPlayers: cache.totalPlayers,
      tenthMs: cache.tenthMs,
    };
  }

  private pruneLeaderboardTail(): void {
    const row = this.ctx.storage.sql
      .exec<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM leaderboard`)
      .one();
    const excess = Number(row?.cnt ?? 0) - MAX_LEADERBOARD_ROWS;
    if (excess <= 0) return;
    this.ctx.storage.sql.exec(
      `DELETE FROM leaderboard WHERE player_id IN (
         SELECT player_id FROM leaderboard
         ORDER BY time_ms DESC, updated_at DESC
         LIMIT ?
       )`,
      excess,
    );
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
    const rawDrowned = clampInt(body.drowned, 0, kills);
    const rawBurned = clampInt(body.burned, 0, kills);
    const rawDirect = clampInt(body.direct, 0, kills);
    // Guarantee cause breakdown never exceeds total kills
    let drowned = rawDrowned;
    let burned = Math.min(rawBurned, Math.max(0, kills - drowned));
    let direct = Math.min(rawDirect, Math.max(0, kills - drowned - burned));
    if (drowned < 0) drowned = 0;
    if (burned < 0) burned = 0;
    if (direct < 0) direct = 0;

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
    const shouldPrunePlayers = (++this.telemetryWrites % PRUNE_EVERY_N_WRITES) === 0;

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

      // Indexed tail eviction only periodically to avoid scanning metrics_players on every POST
      if (shouldPrunePlayers) {
        const cntRow = this.ctx.storage.sql
          .exec<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM metrics_players`)
          .one();
        const excess = Number(cntRow?.cnt ?? 0) - MAX_METRICS_PLAYERS;
        if (excess > 0) {
          this.ctx.storage.sql.exec(
            `DELETE FROM metrics_players WHERE player_id IN (
               SELECT player_id FROM metrics_players
               ORDER BY rounds_completed ASC, last_seen_at ASC
               LIMIT ?
             )`,
            excess,
          );
        }
      }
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
    const lb = this.getLeaderboardCache();

    return {
      ok: true,
      players: {
        unique: uniquePlayers,
        finishers: uniqueFinishers,
        leaderboardEntries: lb.totalPlayers,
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
      // Defense-in-depth auth re-check inside the DO itself
      if (!(await isAuthorizedMetricsRequest(request, this.env))) {
        return new Response("Not found", { status: 404 });
      }
      return jsonResponse(this.queryMetrics());
    }

    if (request.method === "GET" && (url.pathname === "/api/leaderboard" || url.pathname === "/api/status")) {
      const callerId = sanitizePlayerId(request.headers.get("X-Player-Id"));
      const { top10, totalPlayers, tenthMs } = this.formatPublicTop10(callerId);
      return jsonResponse({ ok: true, top10, totalPlayers, tenthMs });
    }

    if (request.method === "GET" && url.pathname === "/api/replay") {
      const entryId = sanitizeEntryId(url.searchParams.get("id"));
      if (!entryId) return jsonResponse({ ok: false, error: "Invalid replay ID." }, 400);
      const cache = this.getLeaderboardCache();
      const idx = cache.rawTop10.findIndex((r) => r.entryId === entryId && r.replayJson);
      if (idx < 0) return jsonResponse({ ok: false, error: "Replay not found." }, 404);
      const row = cache.rawTop10[idx]!;
      let replayObj: unknown = null;
      try {
        replayObj = JSON.parse(row.replayJson!);
      } catch {
        return jsonResponse({ ok: false, error: "Replay unavailable." }, 404);
      }
      return jsonResponse({
        ok: true,
        entry: {
          rank: idx + 1,
          name: row.name,
          timeMs: row.timeMs,
          powersUsed: row.powersUsed,
        },
        replay: replayObj,
      });
    }

    // Global DO-side write rate limiting keyed by normalized client subnet
    const subnet = normalizeClientSubnet(
      request.headers.get("X-Client-Subnet") || request.headers.get("CF-Connecting-IP"),
    );

    if (request.method === "POST" && url.pathname === "/api/telemetry") {
      if (!checkBucketMap(this.writeBuckets, subnet, WRITE_RATE_MAX, WRITE_RATE_WINDOW_MS)) {
        return jsonResponse({ ok: false, error: "Too many requests." }, 429);
      }
      const read = await readBoundedText(request, MAX_BODY_BYTES);
      if (!read.ok) return jsonResponse({ ok: false, error: read.error }, read.status);
      let parsed: unknown;
      try {
        parsed = JSON.parse(read.text);
      } catch {
        return jsonResponse({ ok: false }, 400);
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return jsonResponse({ ok: false }, 400);
      }
      const recorded = this.recordTelemetry(parsed as Record<string, unknown>);
      return jsonResponse({ ok: recorded }, recorded ? 200 : 400);
    }

    if (request.method === "POST" && (url.pathname === "/api/score" || url.pathname === "/api/rename")) {
      if (!checkBucketMap(this.writeBuckets, subnet, WRITE_RATE_MAX, WRITE_RATE_WINDOW_MS)) {
        return jsonResponse({ ok: false, error: "Too many requests." }, 429);
      }
      const limit = url.pathname === "/api/score" ? MAX_SCORE_BODY_BYTES : MAX_BODY_BYTES;
      const read = await readBoundedText(request, limit);
      if (!read.ok) return jsonResponse({ ok: false, error: read.error }, read.status);
      let parsed: unknown;
      try {
        parsed = JSON.parse(read.text);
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
        this.lbCache = null;
        const { top10, totalPlayers } = this.formatPublicTop10(playerId);
        const my = this.queryRankForPlayer(playerId);
        return jsonResponse({
          ok: true,
          name: nameCheck.name,
          rank: my?.rank ?? null,
          bestMs: my?.timeMs ?? null,
          top10,
          totalPlayers,
        });
      }

      const rawTime = Number(body.timeMs);
      if (!Number.isFinite(rawTime) || !Number.isInteger(rawTime) || rawTime < MIN_TIME_MS || rawTime > MAX_TIME_MS) {
        return jsonResponse({ ok: false, error: "Invalid run time." }, 400);
      }
      const rawPowers = Number(body.powersUsed);
      const powersUsed = Number.isFinite(rawPowers) ? Math.max(0, Math.min(99999, Math.trunc(rawPowers))) : 0;
      const replayJson = sanitizeReplay(body.replay);

      const existing = this.ctx.storage.sql
        .exec<{ time_ms: number; entry_id: string | null }>(
          `SELECT time_ms, entry_id FROM leaderboard WHERE player_id = ?`,
          playerId,
        )
        .toArray();

      let isNewBest = false;
      if (existing.length === 0) {
        // Strict per-subnet Sybil throttle on brand-new leaderboard player IDs
        if (!checkBucketMap(this.newPlayerBuckets, subnet, NEW_PLAYER_MAX_PER_SUBNET, NEW_PLAYER_WINDOW_MS)) {
          return jsonResponse({ ok: false, error: "Too many new players from this network. Try again later." }, 429);
        }
        this.ctx.storage.sql.exec(
          `INSERT INTO leaderboard (player_id, entry_id, name, time_ms, powers_used, created_at, updated_at, replay_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          playerId,
          makeEntryId(),
          nameCheck.name,
          rawTime,
          powersUsed,
          now,
          now,
          replayJson,
        );
        isNewBest = true;
      } else if (rawTime < Number(existing[0]!.time_ms)) {
        const entryId = existing[0]!.entry_id || makeEntryId();
        this.ctx.storage.sql.exec(
          `UPDATE leaderboard SET entry_id = ?, name = ?, time_ms = ?, powers_used = ?, updated_at = ?, replay_json = ?
           WHERE player_id = ?`,
          entryId,
          nameCheck.name,
          rawTime,
          powersUsed,
          now,
          replayJson,
          playerId,
        );
        isNewBest = true;
      } else {
        // Keep faster personal best & its replay, still honor updated name
        this.ctx.storage.sql.exec(
          `UPDATE leaderboard SET name = ? WHERE player_id = ?`,
          nameCheck.name,
          playerId,
        );
      }

      if (isNewBest) {
        this.pruneLeaderboardTail();
      }
      this.lbCache = null;
      const my = this.queryRankForPlayer(playerId);
      const runRank = isNewBest ? (my?.rank ?? this.queryRankForTime(rawTime)) : this.queryRankForTime(rawTime);
      const { top10, totalPlayers } = this.formatPublicTop10(playerId);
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

const edgeWriteBuckets = new Map<string, { count: number; resetAt: number }>();

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/metrics") {
      if (request.method !== "GET" || !(await isAuthorizedMetricsRequest(request, env))) {
        return new Response("Not found", { status: 404 });
      }
      const id = env.ISLAND_ROOM.idFromName(LEADERBOARD_SINGLETON);
      const stub = env.ISLAND_ROOM.get(id);
      return stub.fetch(request);
    }

    if (url.pathname === "/api/leaderboard" || url.pathname === "/api/status") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
      }
      const subnet = normalizeClientSubnet(request.headers.get("CF-Connecting-IP"));
      const fwdHeaders = new Headers();
      const xpid = request.headers.get("X-Player-Id");
      if (xpid) fwdHeaders.set("X-Player-Id", xpid);
      fwdHeaders.set("X-Client-Subnet", subnet);
      const id = env.ISLAND_ROOM.idFromName(LEADERBOARD_SINGLETON);
      const stub = env.ISLAND_ROOM.get(id);
      return stub.fetch(new Request(request.url, {
        method: "GET",
        headers: fwdHeaders,
      }));
    }

    if (url.pathname === "/api/replay") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
      }
      if (!sanitizeEntryId(url.searchParams.get("id"))) {
        return jsonResponse({ ok: false, error: "Invalid replay ID." }, 400);
      }
      const id = env.ISLAND_ROOM.idFromName(LEADERBOARD_SINGLETON);
      const stub = env.ISLAND_ROOM.get(id);
      return stub.fetch(new Request(request.url, { method: "GET" }));
    }

    if (
      url.pathname === "/api/score" ||
      url.pathname === "/api/rename" ||
      url.pathname === "/api/telemetry"
    ) {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
      }
      const subnet = normalizeClientSubnet(request.headers.get("CF-Connecting-IP"));
      if (!isSameOriginPost(request, url)) {
        return jsonResponse({ ok: false, error: "Forbidden." }, 403);
      }
      if (!checkBucketMap(edgeWriteBuckets, subnet, WRITE_RATE_MAX, WRITE_RATE_WINDOW_MS)) {
        return jsonResponse({ ok: false, error: "Too many requests." }, 429);
      }
      // Stream-bound POST body at edge BEFORE forwarding into singleton DO
      const maxBytes = url.pathname === "/api/score" ? MAX_SCORE_BODY_BYTES : MAX_BODY_BYTES;
      const read = await readBoundedText(request, maxBytes);
      if (!read.ok) {
        return jsonResponse({ ok: false, error: read.error }, read.status);
      }
      const fwdHeaders = new Headers({
        "Content-Type": "application/json; charset=utf-8",
        "X-Client-Subnet": subnet,
      });
      const id = env.ISLAND_ROOM.idFromName(LEADERBOARD_SINGLETON);
      const stub = env.ISLAND_ROOM.get(id);
      return stub.fetch(new Request(request.url, {
        method: "POST",
        headers: fwdHeaders,
        body: read.text,
      }));
    }

    if (url.pathname.startsWith("/api/")) {
      return jsonResponse({ ok: false, error: "Not found" }, 404);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not found", { status: 404 });
  },
};

/**
 * Bloodbath — Cloudflare Worker + SQLite Durable Object Speedrun Leaderboard & Private Metrics.
 *
 * Pure local 10,000 -> 0 speedrun sandbox (zero live WebSockets):
 *   - All static assets (index.html, civ.wasm, js/*, styles/*) are served FREE from Cloudflare
 *     Workers Static Assets without invoking this Worker.
 *   - Only /api/* invokes this Worker and the singleton SQLite Durable Object ("leaderboard-v8").
 */
import { DurableObject } from "cloudflare:workers";
import civWasmModule from "../web/civ.wasm";
import { validatePlayerName } from "./name-filter.ts";
import {
  MAX_REPLAY_JSON_BYTES,
  parseAndSanitizeReplay,
  verifyReplayWithWasm,
} from "./replay-verifier.ts";
import {
  generatePkcePair,
  issueSignedRunToken,
  parseCookies,
  randomBase64Url,
  sanitizeXUsername,
  serializeCookie,
  signCookiePayload,
  verifyCookiePayload,
  verifySignedRunToken,
  type XSessionPayload,
} from "./auth-utils.ts";

interface Env {
  ISLAND_ROOM: DurableObjectNamespace<PocketIslandRoom>;
  ASSETS: Fetcher;
  METRICS_TOKEN?: string;
  SESSION_SECRET?: string;
  X_CLIENT_ID?: string;
  X_CLIENT_SECRET?: string;
}

interface RawTop10Row {
  playerId: string;
  entryId: string;
  name: string;
  xUsername: string | null;
  xUserId: string | null;
  timeMs: number;
  powersUsed: number;
  updatedAt: number;
  replayJson: string | null;
}

interface LeaderboardRow {
  rank: number;
  name: string;
  xUsername: string | null;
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

const LEADERBOARD_SINGLETON = "leaderboard-v10";
const MIN_TIME_MS = 1200; // 1.2s anti-cheat floor for 10,000 -> 0
const MAX_TIME_MS = 3_600_000; // 1 hour ceiling
const MAX_BODY_BYTES = 2048;
const MAX_SCORE_BODY_BYTES = 32768; // accommodates compact replay log (28KB) + signed run token
const MAX_INTERNAL_COMMIT_BYTES = 40960;
const MAX_LEADERBOARD_ROWS = 1_000_000;
const MAX_ARCHIVED_REPLAYS = 250_000; // keep all scores & replays (1M rows ~1.5GB inside 5GB SQLite)
const RANK_BUCKET_MS = 250; // 250ms histogram buckets for O(1) exact rank queries at 50k+ rows
const MAX_METRICS_PLAYERS = 25000;
const PRUNE_EVERY_N_WRITES = 200;

const WRITE_RATE_WINDOW_MS = 60_000;
const WRITE_RATE_MAX = 20;
const TELEMETRY_RATE_MAX = 60;
const RUN_START_RATE_MAX = 240;
const AUTH_RATE_MAX = 20;
const NEW_PLAYER_WINDOW_MS = 3_600_000;
const NEW_PLAYER_MAX_PER_SUBNET = 80;
const MAX_RATE_BUCKETS = 4096;
const EDGE_LB_CACHE_TTL_MS = 4000;
const RUN_TOKEN_TTL_MS = 3_600_000;
const X_SESSION_TTL_SEC = 30 * 24 * 3600;
const X_OAUTH_COOKIE = "bb_oauth";
const X_SESSION_COOKIE = "bb_x_session";

const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype", "tostring", "valueof"]);

function jsonHeaders(extra: Record<string, string> = {}): Headers {
  return new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extra,
  });
}

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: jsonHeaders(extraHeaders),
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

function getSigningSecret(env: Env): string {
  return (env.SESSION_SECRET || env.METRICS_TOKEN || "").trim();
}

async function readVerifiedXSession(request: Request, env: Env): Promise<XSessionPayload | null> {
  const secret = getSigningSecret(env);
  if (!secret) return null;
  const cookies = parseCookies(request.headers.get("Cookie"));
  const payload = await verifyCookiePayload<XSessionPayload>(secret, cookies[X_SESSION_COOKIE]);
  if (!payload || typeof payload.xId !== "string" || !/^\d{1,30}$/.test(payload.xId)) return null;
  const username = sanitizeXUsername(payload.xUsername);
  if (!username) return null;
  return { xId: payload.xId, xUsername: username, exp: Number(payload.exp || 0) };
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

async function hashSubnet(subnet: string): Promise<string> {
  const bytes = await sha256Bytes(subnet);
  let hex = "";
  for (let i = 0; i < 8; i++) hex += bytes[i]!.toString(16).padStart(2, "0");
  return hex;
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
  private bucketCounts: Map<number, number> | null = null;
  private totalPlayersCount = 0;
  private telemetryWrites = 0;
  private nonceWrites = 0;
  private readonly writeBuckets = new Map<string, { count: number; resetAt: number }>();
  private readonly telemetryBuckets = new Map<string, { count: number; resetAt: number }>();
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
    // Additive migration for deterministic Top-10 replays & verified X handles
    try {
      this.ctx.storage.sql.exec(`ALTER TABLE leaderboard ADD COLUMN entry_id TEXT`);
    } catch {}
    try {
      this.ctx.storage.sql.exec(`ALTER TABLE leaderboard ADD COLUMN replay_json TEXT`);
    } catch {}
    try {
      this.ctx.storage.sql.exec(`ALTER TABLE leaderboard ADD COLUMN x_username TEXT`);
    } catch {}
    try {
      this.ctx.storage.sql.exec(`ALTER TABLE leaderboard ADD COLUMN x_user_id TEXT`);
    } catch {}
    // Additive metrics columns for Black Hole & Death Ray powers and combos
    for (const col of ["p_blackhole", "p_deathray", "c_prism", "c_collapse", "c_lens"]) {
      try {
        this.ctx.storage.sql.exec(`ALTER TABLE metrics_totals ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`);
      } catch {}
    }
    this.ctx.storage.sql.exec(
      `CREATE INDEX IF NOT EXISTS idx_leaderboard_entry_id ON leaderboard (entry_id)`,
    );
    this.ctx.storage.sql.exec(
      `CREATE INDEX IF NOT EXISTS idx_leaderboard_x_user_id ON leaderboard (x_user_id)`,
    );
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS replay_archive (
        entry_id TEXT PRIMARY KEY,
        player_id TEXT NOT NULL,
        name TEXT NOT NULL,
        x_username TEXT,
        time_ms INTEGER NOT NULL,
        powers_used INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        replay_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_replay_archive_created
        ON replay_archive (created_at ASC);

      CREATE TABLE IF NOT EXISTS used_nonces (
        nonce TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_used_nonces_exp ON used_nonces (expires_at ASC);

      CREATE TABLE IF NOT EXISTS leaderboard_buckets (
        bucket INTEGER PRIMARY KEY,
        cnt INTEGER NOT NULL
      );
    `);
    this.schemaReady = true;
    this.ensureBuckets();
  }

  private ensureBuckets(): Map<number, number> {
    if (this.bucketCounts) return this.bucketCounts;
    if (!this.schemaReady) this.ensureSchema();
    if (this.bucketCounts) return this.bucketCounts;
    let rows = this.ctx.storage.sql
      .exec<{ bucket: number; cnt: number }>(`SELECT bucket, cnt FROM leaderboard_buckets`)
      .toArray();
    if (rows.length === 0) {
      const anyRow = this.ctx.storage.sql
        .exec<{ player_id: string }>(`SELECT player_id FROM leaderboard LIMIT 1`)
        .toArray();
      if (anyRow.length > 0) {
        this.ctx.storage.sql.exec(
          `INSERT INTO leaderboard_buckets (bucket, cnt)
           SELECT CAST(time_ms / ${RANK_BUCKET_MS} AS INTEGER), COUNT(*)
           FROM leaderboard
           GROUP BY 1`,
        );
        rows = this.ctx.storage.sql
          .exec<{ bucket: number; cnt: number }>(`SELECT bucket, cnt FROM leaderboard_buckets`)
          .toArray();
      }
    }
    const map = new Map<number, number>();
    let total = 0;
    for (const r of rows) {
      const c = Number(r.cnt);
      if (c > 0) {
        map.set(Number(r.bucket), c);
        total += c;
      }
    }
    this.bucketCounts = map;
    this.totalPlayersCount = total;
    return map;
  }

  private adjustBucket(timeMs: number, delta: number): void {
    if (!delta) return;
    const buckets = this.ensureBuckets();
    const b = Math.floor(timeMs / RANK_BUCKET_MS);
    const prev = buckets.get(b) ?? 0;
    const next = Math.max(0, prev + delta);
    if (next === 0) {
      buckets.delete(b);
      this.ctx.storage.sql.exec(`DELETE FROM leaderboard_buckets WHERE bucket = ?`, b);
    } else {
      buckets.set(b, next);
      this.ctx.storage.sql.exec(
        `INSERT INTO leaderboard_buckets (bucket, cnt) VALUES (?, ?)
         ON CONFLICT(bucket) DO UPDATE SET cnt = excluded.cnt`,
        b,
        next,
      );
    }
    this.totalPlayersCount = Math.max(0, this.totalPlayersCount + (next - prev));
  }

  private runBucketTx<T>(fn: () => T): T {
    this.ensureBuckets();
    try {
      return this.ctx.storage.transactionSync(fn);
    } catch (err) {
      this.bucketCounts = null;
      this.lbCache = null;
      throw err;
    }
  }

  private isNonceUsed(nonce: string, now: number): boolean {
    const rows = this.ctx.storage.sql
      .exec<{ expires_at: number }>(`SELECT expires_at FROM used_nonces WHERE nonce = ?`, nonce)
      .toArray();
    return rows.length > 0 && Number(rows[0]!.expires_at) > now;
  }

  private recordNonceUsed(nonce: string, now: number): void {
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO used_nonces (nonce, expires_at) VALUES (?, ?)`,
      nonce,
      now + RUN_TOKEN_TTL_MS,
    );
    if ((++this.nonceWrites % 50) === 0) {
      this.ctx.storage.sql.exec(`DELETE FROM used_nonces WHERE expires_at <= ?`, now);
    }
  }

  private archivePlayerReplay(playerId: string): void {
    this.ctx.storage.sql.exec(
      `INSERT OR IGNORE INTO replay_archive (entry_id, player_id, name, x_username, time_ms, powers_used, created_at, replay_json)
       SELECT entry_id, player_id, name, x_username, time_ms, powers_used, updated_at, replay_json
       FROM leaderboard
       WHERE player_id = ? AND entry_id IS NOT NULL AND entry_id != '' AND replay_json IS NOT NULL AND replay_json != ''`,
      playerId,
    );
  }

  private deduplicateXAccount(xId: string, keepPlayerId: string, xUsername: string): string {
    const rows = this.ctx.storage.sql
      .exec<{ player_id: string; time_ms: number }>(
        `SELECT player_id, time_ms FROM leaderboard WHERE x_user_id = ? OR player_id = ? ORDER BY time_ms ASC, updated_at ASC`,
        xId,
        keepPlayerId,
      )
      .toArray();
    if (rows.length === 0) return keepPlayerId;
    const winnerId = rows[0]!.player_id;
    for (let i = 1; i < rows.length; i++) {
      this.archivePlayerReplay(rows[i]!.player_id);
      this.adjustBucket(Number(rows[i]!.time_ms), -1);
      this.ctx.storage.sql.exec(`DELETE FROM leaderboard WHERE player_id = ?`, rows[i]!.player_id);
    }
    this.ctx.storage.sql.exec(
      `UPDATE leaderboard SET x_user_id = ?, x_username = ?, name = ? WHERE player_id = ?`,
      xId,
      xUsername,
      `@${xUsername}`,
      winnerId,
    );
    return winnerId;
  }

  private getLeaderboardCache(): LeaderboardCache {
    if (this.lbCache) return this.lbCache;
    this.ensureSchema();
    const rows = this.ctx.storage.sql
      .exec<{
        player_id: string;
        entry_id: string | null;
        name: string;
        x_username: string | null;
        x_user_id: string | null;
        time_ms: number;
        powers_used: number;
        updated_at: number;
        replay_json: string | null;
      }>(
        `SELECT player_id, entry_id, name, x_username, x_user_id, time_ms, powers_used, updated_at, replay_json
         FROM leaderboard
         ORDER BY time_ms ASC, updated_at ASC
         LIMIT 10`,
      )
      .toArray();
    const rawTop10: RawTop10Row[] = rows.map((r) => ({
      playerId: r.player_id,
      entryId: r.entry_id || "",
      name: r.name,
      xUsername: r.x_username ? sanitizeXUsername(r.x_username) || null : null,
      xUserId: typeof r.x_user_id === "string" && r.x_user_id.length > 0 ? r.x_user_id : null,
      timeMs: Number(r.time_ms),
      powersUsed: Number(r.powers_used),
      updatedAt: Number(r.updated_at),
      replayJson: typeof r.replay_json === "string" && r.replay_json.length > 0 && r.replay_json.length <= MAX_REPLAY_JSON_BYTES ? r.replay_json : null,
    }));
    this.ensureBuckets();
    const totalPlayers = this.totalPlayersCount;
    const tenthMs = rawTop10.length >= 10 ? rawTop10[9]!.timeMs : null;
    this.lbCache = { rawTop10, totalPlayers, tenthMs };
    return this.lbCache;
  }

  private formatPublicTop10(callerPlayerId = "", callerXId = ""): {
    top10: LeaderboardRow[];
    totalPlayers: number;
    tenthMs: number | null;
  } {
    const cache = this.getLeaderboardCache();
    return {
      top10: cache.rawTop10.map((r, idx) => ({
        rank: idx + 1,
        name: r.name,
        xUsername: r.xUsername,
        timeMs: r.timeMs,
        powersUsed: r.powersUsed,
        updatedAt: r.updatedAt,
        isMe: Boolean((callerPlayerId && r.playerId === callerPlayerId) || (callerXId && r.xUserId === callerXId)),
        replayId: r.replayJson && r.entryId ? r.entryId : null,
      })),
      totalPlayers: cache.totalPlayers,
      tenthMs: cache.tenthMs,
    };
  }

  private scoreWrites = 0;

  private pruneLeaderboardTail(): void {
    if ((++this.scoreWrites % 200) !== 0) return;
    this.ensureBuckets();
    const excess = this.totalPlayersCount - MAX_LEADERBOARD_ROWS;
    if (excess > 0) {
      this.runBucketTx(() => {
        const doomed = this.ctx.storage.sql
          .exec<{ player_id: string; time_ms: number }>(
            `SELECT player_id, time_ms FROM leaderboard
             ORDER BY time_ms DESC, updated_at DESC
             LIMIT ?`,
            excess,
          )
          .toArray();
        for (const d of doomed) {
          this.adjustBucket(Number(d.time_ms), -1);
          this.ctx.storage.sql.exec(`DELETE FROM leaderboard WHERE player_id = ?`, d.player_id);
        }
      });
    }
    const arcCnt = Number(
      this.ctx.storage.sql.exec<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM replay_archive`).one()?.cnt ?? 0,
    );
    const arcExcess = arcCnt - MAX_ARCHIVED_REPLAYS;
    if (arcExcess > 0) {
      this.ctx.storage.sql.exec(
        `DELETE FROM replay_archive
         WHERE entry_id IN (
           SELECT entry_id FROM replay_archive ORDER BY created_at ASC LIMIT ?
         )`,
        arcExcess,
      );
    }
    // Safety valve: if large replays ever push SQLite past 4 GB (inside 5 GB free / 10 GB paid),
    // strip oldest archived replays first, then slowest leaderboard tail replays while keeping all scores intact.
    if (this.ctx.storage.sql.databaseSize > 4_000_000_000) {
      this.ctx.storage.sql.exec(
        `DELETE FROM replay_archive
         WHERE entry_id IN (
           SELECT entry_id FROM replay_archive ORDER BY created_at ASC LIMIT 5000
         )`,
      );
      this.ctx.storage.sql.exec(
        `UPDATE leaderboard SET replay_json = NULL
         WHERE player_id IN (
           SELECT player_id FROM leaderboard
           WHERE replay_json IS NOT NULL
           ORDER BY time_ms DESC, updated_at DESC
           LIMIT 5000
         )`,
      );
    }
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
    const pBlackHole = clampInt(pObj.blackhole, 0, 5000);
    const pDeathRay = clampInt(pObj.deathray, 0, 5000);
    const powersTotal = pParty + pZap + pMeteor + pFreeze + pTornado + pFire + pBlackHole + pDeathRay;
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
    const cPrism = clampInt(cObj.prism, 0, 500);
    const cCollapse = clampInt(cObj.collapse, 0, 500);
    const cLens = clampInt(cObj.lens, 0, 500);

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
           p_blackhole = p_blackhole + ?,
           p_deathray = p_deathray + ?,
           c_firenado = c_firenado + ?,
           c_thundernado = c_thundernado + ?,
           c_blizzardnado = c_blizzardnado + ?,
           c_volcano = c_volcano + ?,
           c_shatter = c_shatter + ?,
           c_rave = c_rave + ?,
           c_steam = c_steam + ?,
           c_prism = c_prism + ?,
           c_collapse = c_collapse + ?,
           c_lens = c_lens + ?,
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
        pBlackHole,
        pDeathRay,
        cFirenado,
        cThundernado,
        cBlizzardnado,
        cVolcano,
        cShatter,
        cRave,
        cSteam,
        cPrism,
        cCollapse,
        cLens,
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
        blackhole: Number(t?.p_blackhole ?? 0),
        deathray: Number(t?.p_deathray ?? 0),
      },
      combos: {
        total: cFirenado + cThundernado + cBlizzardnado + cVolcano + cShatter + cRave + cSteam + Number(t?.c_prism ?? 0) + Number(t?.c_collapse ?? 0) + Number(t?.c_lens ?? 0),
        firenado: cFirenado,
        thundernado: cThundernado,
        blizzardnado: cBlizzardnado,
        volcano: cVolcano,
        shatter: cShatter,
        rave: cRave,
        steam: cSteam,
        prism: Number(t?.c_prism ?? 0),
        collapse: Number(t?.c_collapse ?? 0),
        lens: Number(t?.c_lens ?? 0),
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

  private countFasterBuckets(bucket: number): number {
    const buckets = this.ensureBuckets();
    let ahead = 0;
    for (const [b, c] of buckets) {
      if (b < bucket) ahead += c;
    }
    return ahead;
  }

  private queryRankForTimeAndUpdatedAt(timeMs: number, updatedAt: number): number {
    const bucket = Math.floor(timeMs / RANK_BUCKET_MS);
    const bucketStartMs = bucket * RANK_BUCKET_MS;
    const aheadInFasterBuckets = this.countFasterBuckets(bucket);
    const aheadInBucket = this.ctx.storage.sql
      .exec<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM leaderboard
         WHERE time_ms >= ? AND time_ms <= ?
           AND (time_ms < ? OR updated_at < ?)`,
        bucketStartMs,
        timeMs,
        timeMs,
        updatedAt,
      )
      .one();
    return aheadInFasterBuckets + Number(aheadInBucket?.cnt ?? 0) + 1;
  }

  private queryRankForPlayer(playerId: string): { rank: number; timeMs: number; replayId: string | null } | null {
    this.ensureSchema();
    const existing = this.ctx.storage.sql
      .exec<{ time_ms: number; updated_at: number; entry_id: string | null; replay_json: string | null }>(
        `SELECT time_ms, updated_at, entry_id, replay_json FROM leaderboard WHERE player_id = ?`,
        playerId,
      )
      .toArray();
    if (existing.length === 0) return null;
    const row = existing[0]!;
    const timeMs = Number(row.time_ms);
    const updatedAt = Number(row.updated_at);
    const hasReplay = typeof row.replay_json === "string" && row.replay_json.length > 0 && row.replay_json.length <= MAX_REPLAY_JSON_BYTES;
    return {
      rank: this.queryRankForTimeAndUpdatedAt(timeMs, updatedAt),
      timeMs,
      replayId: hasReplay && row.entry_id ? row.entry_id : null,
    };
  }

  private queryRankForTime(timeMs: number): number {
    this.ensureSchema();
    const bucket = Math.floor(timeMs / RANK_BUCKET_MS);
    const bucketStartMs = bucket * RANK_BUCKET_MS;
    const aheadInFasterBuckets = this.countFasterBuckets(bucket);
    const aheadInBucket = this.ctx.storage.sql
      .exec<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM leaderboard
         WHERE time_ms >= ? AND time_ms <= ?`,
        bucketStartMs,
        timeMs,
      )
      .one();
    return aheadInFasterBuckets + Number(aheadInBucket?.cnt ?? 0) + 1;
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

    if (request.method === "GET" && url.pathname === "/internal/leaderboard-raw") {
      if (request.headers.get("X-Internal-Read") !== "1") {
        return new Response("Not found", { status: 404 });
      }
      const cache = this.getLeaderboardCache();
      return jsonResponse({
        ok: true,
        rawTop10: cache.rawTop10.map((r) => ({
          playerId: r.playerId,
          entryId: r.entryId,
          name: r.name,
          xUsername: r.xUsername,
          xUserId: r.xUserId,
          timeMs: r.timeMs,
          powersUsed: r.powersUsed,
          updatedAt: r.updatedAt,
          hasReplay: Boolean(r.replayJson && r.entryId),
        })),
        totalPlayers: cache.totalPlayers,
        tenthMs: cache.tenthMs,
      });
    }

    if (request.method === "GET" && (url.pathname === "/api/leaderboard" || url.pathname === "/api/status")) {
      const callerId = sanitizePlayerId(request.headers.get("X-Player-Id"));
      const xSession = await readVerifiedXSession(request, this.env);
      const { top10, totalPlayers, tenthMs } = this.formatPublicTop10(callerId, xSession?.xId ?? "");
      return jsonResponse({ ok: true, top10, totalPlayers, tenthMs });
    }

    if (request.method === "GET" && url.pathname === "/api/replay") {
      const entryId = sanitizeEntryId(url.searchParams.get("id"));
      if (!entryId) return jsonResponse({ ok: false, error: "Invalid replay ID." }, 400);
      const cache = this.getLeaderboardCache();
      const idx = cache.rawTop10.findIndex((r) => r.entryId === entryId && r.replayJson);
      let rank: number;
      let name: string;
      let xUsername: string | null;
      let timeMs: number;
      let powersUsed: number;
      let replayJson: string;
      if (idx >= 0) {
        const row = cache.rawTop10[idx]!;
        rank = idx + 1;
        name = row.name;
        xUsername = row.xUsername;
        timeMs = row.timeMs;
        powersUsed = row.powersUsed;
        replayJson = row.replayJson!;
      } else {
        const rows = this.ctx.storage.sql
          .exec<{
            entry_id: string;
            name: string;
            x_username: string | null;
            time_ms: number;
            powers_used: number;
            updated_at: number;
            replay_json: string | null;
          }>(
            `SELECT entry_id, name, x_username, time_ms, powers_used, updated_at, replay_json
             FROM leaderboard
             WHERE entry_id = ?
             LIMIT 1`,
            entryId,
          )
          .toArray();
        let row = rows[0];
        if (!row) {
          const archived = this.ctx.storage.sql
            .exec<{
              entry_id: string;
              name: string;
              x_username: string | null;
              time_ms: number;
              powers_used: number;
              updated_at: number;
              replay_json: string | null;
            }>(
              `SELECT entry_id, name, x_username, time_ms, powers_used, created_at AS updated_at, replay_json
               FROM replay_archive
               WHERE entry_id = ?
               LIMIT 1`,
              entryId,
            )
            .toArray();
          row = archived[0];
        }
        if (!row) return jsonResponse({ ok: false, error: "Replay not found." }, 404);
        if (typeof row.replay_json !== "string" || row.replay_json.length === 0 || row.replay_json.length > MAX_REPLAY_JSON_BYTES) {
          return jsonResponse({ ok: false, error: "Replay not found." }, 404);
        }
        timeMs = Number(row.time_ms);
        rank = this.queryRankForTimeAndUpdatedAt(timeMs, Number(row.updated_at));
        name = row.name;
        xUsername = row.x_username ? sanitizeXUsername(row.x_username) || null : null;
        powersUsed = Number(row.powers_used);
        replayJson = row.replay_json;
      }
      let replayObj: unknown = null;
      try {
        replayObj = JSON.parse(replayJson);
      } catch {
        return jsonResponse({ ok: false, error: "Replay unavailable." }, 404);
      }
      return jsonResponse(
        {
          ok: true,
          entry: {
            rank,
            name,
            xUsername,
            timeMs,
            powersUsed,
          },
          replay: replayObj,
        },
        200,
        { "Cache-Control": "public, max-age=300", "X-Robots-Tag": "noindex" },
      );
    }

    // Global DO-side write rate limiting keyed by normalized client subnet
    const subnet = normalizeClientSubnet(
      request.headers.get("X-Client-Subnet") || request.headers.get("CF-Connecting-IP"),
    );

    if (request.method === "POST" && url.pathname === "/api/telemetry") {
      if (!checkBucketMap(this.telemetryBuckets, subnet, TELEMETRY_RATE_MAX, WRITE_RATE_WINDOW_MS)) {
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

    if (request.method === "POST" && url.pathname === "/api/auth/link") {
      if (!checkBucketMap(this.writeBuckets, subnet, WRITE_RATE_MAX, WRITE_RATE_WINDOW_MS)) {
        return jsonResponse({ ok: false, error: "Too many requests." }, 429);
      }
      const xSession = await readVerifiedXSession(request, this.env);
      if (!xSession) return jsonResponse({ ok: false, error: "Not signed in with X." }, 401);
      const read = await readBoundedText(request, MAX_BODY_BYTES);
      if (!read.ok) return jsonResponse({ ok: false, error: read.error }, read.status);
      let parsed: unknown;
      try {
        parsed = JSON.parse(read.text);
      } catch {
        return jsonResponse({ ok: false, error: "Invalid JSON." }, 400);
      }
      const playerId = sanitizePlayerId((parsed as Record<string, unknown>)?.playerId);
      if (!playerId) return jsonResponse({ ok: false, error: "Invalid player ID." }, 400);

      const winnerId = this.runBucketTx(() => this.deduplicateXAccount(xSession.xId, playerId, xSession.xUsername));
      this.lbCache = null;
      const { top10, totalPlayers } = this.formatPublicTop10(winnerId, xSession.xId);
      return jsonResponse({ ok: true, xUsername: xSession.xUsername, top10, totalPlayers });
    }

    if (request.method === "POST" && url.pathname === "/internal/commit-score") {
      if (request.headers.get("X-Internal-Commit") !== "1") {
        return new Response("Not found", { status: 404 });
      }
      const read = await readBoundedText(request, MAX_INTERNAL_COMMIT_BYTES);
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
      const rawName = typeof body.name === "string" ? body.name.trim() : "";
      const xUserId = typeof body.xUserId === "string" && /^\d{1,30}$/.test(body.xUserId) ? body.xUserId : null;
      const xUsername = xUserId ? sanitizeXUsername(body.xUsername) || null : null;
      const verifiedTimeMs = Number(body.verifiedTimeMs);
      const verifiedPowersUsed = Number(body.verifiedPowersUsed);
      const replayJson = typeof body.replayJson === "string" ? body.replayJson : "";
      const nonce = typeof body.nonce === "string" ? body.nonce : "";
      const subnetHash = typeof body.subnetHash === "string" && /^[0-9a-f]{16}$/.test(body.subnetHash)
        ? body.subnetHash
        : "unknown";

      if (
        !playerId ||
        !rawName ||
        rawName.length > 40 ||
        !Number.isInteger(verifiedTimeMs) ||
        verifiedTimeMs < MIN_TIME_MS ||
        verifiedTimeMs > MAX_TIME_MS ||
        !Number.isInteger(verifiedPowersUsed) ||
        verifiedPowersUsed < 1 ||
        !replayJson ||
        replayJson.length > MAX_REPLAY_JSON_BYTES ||
        !/^[A-Za-z0-9_-]{12,32}$/.test(nonce)
      ) {
        return jsonResponse({ ok: false, error: "Invalid score payload." }, 400);
      }

      if (!checkBucketMap(this.writeBuckets, subnetHash, WRITE_RATE_MAX, WRITE_RATE_WINDOW_MS)) {
        return jsonResponse({ ok: false, error: "Too many requests." }, 429);
      }

      const now = Date.now();
      if (this.isNonceUsed(nonce, now)) {
        return jsonResponse({ ok: false, error: "This run has already been submitted." }, 409);
      }

      const lookupByX = xUserId
        ? this.ctx.storage.sql
            .exec<{ player_id: string; time_ms: number; entry_id: string | null }>(
              `SELECT player_id, time_ms, entry_id FROM leaderboard WHERE x_user_id = ?`,
              xUserId,
            )
            .toArray()
        : [];
      const effectivePlayerId = lookupByX.length > 0 ? lookupByX[0]!.player_id : playerId;
      const existing = this.ctx.storage.sql
        .exec<{ time_ms: number; entry_id: string | null }>(
          `SELECT time_ms, entry_id FROM leaderboard WHERE player_id = ?`,
          effectivePlayerId,
        )
        .toArray();

      // Exempt verified X sessions from the subnet new-player cap
      if (
        existing.length === 0 &&
        !xUserId &&
        !checkBucketMap(this.newPlayerBuckets, subnetHash, NEW_PLAYER_MAX_PER_SUBNET, NEW_PLAYER_WINDOW_MS)
      ) {
        return jsonResponse({ ok: false, error: "Too many new players from this network. Try again later." }, 429);
      }

      let isNewBest = false;
      let winnerId = effectivePlayerId;
      this.runBucketTx(() => {
        this.recordNonceUsed(nonce, now);
        if (existing.length === 0) {
          const newEntryId = makeEntryId();
          this.ctx.storage.sql.exec(
            `INSERT INTO leaderboard (player_id, entry_id, name, x_username, x_user_id, time_ms, powers_used, created_at, updated_at, replay_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            effectivePlayerId,
            newEntryId,
            rawName,
            xUsername,
            xUserId,
            verifiedTimeMs,
            verifiedPowersUsed,
            now,
            now,
            replayJson,
          );
          this.ctx.storage.sql.exec(
            `INSERT OR IGNORE INTO replay_archive (entry_id, player_id, name, x_username, time_ms, powers_used, created_at, replay_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            newEntryId,
            effectivePlayerId,
            rawName,
            xUsername,
            verifiedTimeMs,
            verifiedPowersUsed,
            now,
            replayJson,
          );
          this.adjustBucket(verifiedTimeMs, 1);
          isNewBest = true;
        } else if (verifiedTimeMs < Number(existing[0]!.time_ms)) {
          const oldTimeMs = Number(existing[0]!.time_ms);
          // Preserve the superseded PB replay so any previously shared ?replay= link keeps working forever
          this.archivePlayerReplay(effectivePlayerId);
          // Fresh entry_id on every new PB so /api/replay?id=<entryId> is immutable and safely cacheable
          const newEntryId = makeEntryId();
          this.ctx.storage.sql.exec(
            `UPDATE leaderboard SET entry_id = ?, name = ?, x_username = ?, x_user_id = ?, time_ms = ?, powers_used = ?, updated_at = ?, replay_json = ?
             WHERE player_id = ?`,
            newEntryId,
            rawName,
            xUsername,
            xUserId,
            verifiedTimeMs,
            verifiedPowersUsed,
            now,
            replayJson,
            effectivePlayerId,
          );
          this.ctx.storage.sql.exec(
            `INSERT OR IGNORE INTO replay_archive (entry_id, player_id, name, x_username, time_ms, powers_used, created_at, replay_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            newEntryId,
            effectivePlayerId,
            rawName,
            xUsername,
            verifiedTimeMs,
            verifiedPowersUsed,
            now,
            replayJson,
          );
          this.adjustBucket(oldTimeMs, -1);
          this.adjustBucket(verifiedTimeMs, 1);
          isNewBest = true;
        } else {
          this.ctx.storage.sql.exec(
            `UPDATE leaderboard SET name = ?, x_username = ?, x_user_id = ? WHERE player_id = ?`,
            rawName,
            xUsername,
            xUserId,
            effectivePlayerId,
          );
        }
        if (xUserId && xUsername) {
          winnerId = this.deduplicateXAccount(xUserId, effectivePlayerId, xUsername);
        }
      });

      if (isNewBest) {
        this.pruneLeaderboardTail();
      }
      this.lbCache = null;
      const my = this.queryRankForPlayer(winnerId);
      const runRank = isNewBest ? (my?.rank ?? this.queryRankForTime(verifiedTimeMs)) : this.queryRankForTime(verifiedTimeMs);
      const { top10, totalPlayers, tenthMs } = this.formatPublicTop10(winnerId, xUserId ?? "");
      return jsonResponse({
        ok: true,
        name: rawName,
        xUsername,
        timeMs: verifiedTimeMs,
        bestMs: my?.timeMs ?? verifiedTimeMs,
        rank: my?.rank ?? runRank,
        runRank,
        isTop10: runRank <= 10,
        isNewBest,
        replayId: my?.replayId ?? null,
        tenthMs,
        top10,
        totalPlayers,
      });
    }

    if (request.method === "POST" && url.pathname === "/api/rename") {
      if (!checkBucketMap(this.writeBuckets, subnet, WRITE_RATE_MAX, WRITE_RATE_WINDOW_MS)) {
        return jsonResponse({ ok: false, error: "Too many requests." }, 429);
      }
      const read = await readBoundedText(request, MAX_BODY_BYTES);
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

      // Check verified X session cookie directly inside DO (never trust client headers/body)
      const xSession = await readVerifiedXSession(request, this.env);
      const displayName = xSession ? `@${xSession.xUsername}` : "";
      let finalName = displayName;
      if (!xSession) {
        const nameCheck = validatePlayerName(body.name);
        if (!nameCheck.ok) {
          return jsonResponse({ ok: false, error: nameCheck.error || "Please choose a different name." }, 400);
        }
        finalName = nameCheck.name;
      }

      let effectiveId = playerId;
      if (xSession) {
        effectiveId = this.runBucketTx(() => this.deduplicateXAccount(xSession.xId, playerId, xSession.xUsername));
      } else {
        this.ctx.storage.sql.exec(
          `UPDATE leaderboard SET name = ?, x_username = NULL, x_user_id = NULL WHERE player_id = ?`,
          finalName,
          playerId,
        );
      }
      this.lbCache = null;
      const { top10, totalPlayers } = this.formatPublicTop10(effectiveId, xSession?.xId ?? "");
      const my = this.queryRankForPlayer(effectiveId);
      return jsonResponse({
        ok: true,
        name: finalName,
        xUsername: xSession?.xUsername ?? null,
        rank: my?.rank ?? null,
        bestMs: my?.timeMs ?? null,
        top10,
        totalPlayers,
      });
    }

    return jsonResponse({ ok: false, error: "Not found" }, 404);
  }
}

const edgeWriteBuckets = new Map<string, { count: number; resetAt: number }>();
const edgeTelemetryBuckets = new Map<string, { count: number; resetAt: number }>();
const edgeRunStartBuckets = new Map<string, { count: number; resetAt: number }>();
const edgeAuthBuckets = new Map<string, { count: number; resetAt: number }>();

interface EdgeRawTop10Row {
  playerId: string;
  entryId: string;
  name: string;
  xUsername: string | null;
  xUserId: string | null;
  timeMs: number;
  powersUsed: number;
  updatedAt: number;
  hasReplay: boolean;
}

interface EdgeLeaderboardCache {
  rawTop10: EdgeRawTop10Row[];
  totalPlayers: number;
  tenthMs: number | null;
  expiresAt: number;
}

let edgeLbCache: EdgeLeaderboardCache | null = null;
let edgeLbInflight: Promise<EdgeLeaderboardCache | null> | null = null;
let edgeLbGen = 0;

function invalidateEdgeLbCache(): void {
  edgeLbGen += 1;
  edgeLbCache = null;
}

async function getEdgeLeaderboardRaw(env: Env, origin: string): Promise<EdgeLeaderboardCache | null> {
  const now = Date.now();
  if (edgeLbCache && edgeLbCache.expiresAt > now) {
    return edgeLbCache;
  }
  if (edgeLbInflight) {
    return edgeLbInflight;
  }
  const gen = edgeLbGen;
  const p = (async (): Promise<EdgeLeaderboardCache | null> => {
    const id = env.ISLAND_ROOM.idFromName(LEADERBOARD_SINGLETON);
    const stub = env.ISLAND_ROOM.get(id);
    const resp = await stub.fetch(new Request(new URL("/internal/leaderboard-raw", origin).toString(), {
      method: "GET",
      headers: { "X-Internal-Read": "1" },
    }));
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      ok?: boolean;
      rawTop10?: EdgeRawTop10Row[];
      totalPlayers?: number;
      tenthMs?: number | null;
    };
    if (!data?.ok || !Array.isArray(data.rawTop10)) return null;
    const entry: EdgeLeaderboardCache = {
      rawTop10: data.rawTop10,
      totalPlayers: Number(data.totalPlayers ?? 0),
      tenthMs: typeof data.tenthMs === "number" ? data.tenthMs : null,
      expiresAt: Date.now() + EDGE_LB_CACHE_TTL_MS,
    };
    if (gen === edgeLbGen) {
      edgeLbCache = entry;
    }
    return entry;
  })();
  edgeLbInflight = p;
  try {
    return await p;
  } finally {
    if (edgeLbInflight === p) {
      edgeLbInflight = null;
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const isHttps = url.protocol === "https:";

    // ── Edge-only Signed Run Start Challenge (0 DO invocations, 0 SQLite reads) ──
    if (url.pathname === "/api/run/start") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
      }
      const subnet = normalizeClientSubnet(request.headers.get("CF-Connecting-IP"));
      if (!checkBucketMap(edgeRunStartBuckets, subnet, RUN_START_RATE_MAX, WRITE_RATE_WINDOW_MS)) {
        return jsonResponse({ ok: false, error: "Too many requests." }, 429);
      }
      const secret = getSigningSecret(env);
      if (!secret) {
        return jsonResponse({ ok: false, error: "Verification unavailable." }, 503);
      }
      const token = await issueSignedRunToken(secret);
      return jsonResponse({ ok: true, token });
    }

    // ── Edge-only X OAuth 2.0 PKCE Session & Auth Flow ──
    if (url.pathname === "/api/auth/me") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
      }
      const session = await readVerifiedXSession(request, env);
      const xEnabled = Boolean(env.X_CLIENT_ID && env.X_CLIENT_SECRET && getSigningSecret(env));
      return jsonResponse({
        ok: true,
        xEnabled,
        xUser: session ? { username: session.xUsername } : null,
      });
    }

    if (url.pathname === "/api/auth/x/start") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
      }
      const subnet = normalizeClientSubnet(request.headers.get("CF-Connecting-IP"));
      if (!checkBucketMap(edgeAuthBuckets, subnet, AUTH_RATE_MAX, WRITE_RATE_WINDOW_MS)) {
        return new Response("Too many auth requests. Try again shortly.", { status: 429 });
      }
      const secret = getSigningSecret(env);
      const clientId = (env.X_CLIENT_ID || "").trim();
      if (!secret || !clientId || !(env.X_CLIENT_SECRET || "").trim()) {
        return Response.redirect(`${url.origin}/?x_auth=unavailable`, 302);
      }
      const state = randomBase64Url(20);
      const { verifier, challenge } = await generatePkcePair();
      const redirectUri = `${url.origin}/api/auth/x/callback`;
      const oauthCookie = await signCookiePayload(secret, {
        state,
        verifier,
        redirectUri,
        exp: Date.now() + 10 * 60_000,
      });
      const authUrl = new URL("https://x.com/i/oauth2/authorize");
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("client_id", clientId);
      authUrl.searchParams.set("redirect_uri", redirectUri);
      authUrl.searchParams.set("scope", "users.read tweet.read");
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("code_challenge", challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");

      const headers = new Headers({ Location: authUrl.toString(), "Cache-Control": "no-store" });
      headers.append("Set-Cookie", serializeCookie(X_OAUTH_COOKIE, oauthCookie, { maxAge: 600, secure: isHttps, sameSite: "Lax" }));
      return new Response(null, { status: 302, headers });
    }

    if (url.pathname === "/api/auth/x/callback") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
      }
      const clearOauth = serializeCookie(X_OAUTH_COOKIE, "", { maxAge: 0, secure: isHttps, sameSite: "Lax" });
      const failRedirect = (reason: string) => {
        const h = new Headers({ Location: `${url.origin}/?x_auth=${reason}`, "Cache-Control": "no-store" });
        h.append("Set-Cookie", clearOauth);
        return new Response(null, { status: 302, headers: h });
      };

      const secret = getSigningSecret(env);
      const clientId = (env.X_CLIENT_ID || "").trim();
      const clientSecret = (env.X_CLIENT_SECRET || "").trim();
      if (!secret || !clientId || !clientSecret) return failRedirect("unavailable");

      const code = url.searchParams.get("code") || "";
      const state = url.searchParams.get("state") || "";
      if (!code || !state) return failRedirect("cancelled");

      const cookies = parseCookies(request.headers.get("Cookie"));
      const oauthState = await verifyCookiePayload<{
        state: string;
        verifier: string;
        redirectUri: string;
        exp: number;
      }>(secret, cookies[X_OAUTH_COOKIE]);
      if (!oauthState || oauthState.state !== state || !oauthState.verifier) {
        return failRedirect("state_error");
      }

      try {
        const basic = btoa(`${clientId}:${clientSecret}`);
        const tokenResp = await fetch("https://api.x.com/2/oauth2/token", {
          method: "POST",
          headers: {
            Authorization: `Basic ${basic}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            code,
            grant_type: "authorization_code",
            redirect_uri: oauthState.redirectUri,
            code_verifier: oauthState.verifier,
          }),
        });
        if (!tokenResp.ok) return failRedirect("token_error");
        const tokenData = (await tokenResp.json()) as { access_token?: string };
        const accessToken = tokenData?.access_token;
        if (!accessToken) return failRedirect("token_error");

        const meResp = await fetch("https://api.x.com/2/users/me", {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!meResp.ok) return failRedirect("profile_error");
        const meData = (await meResp.json()) as { data?: { id?: string; username?: string } };
        const xId = typeof meData?.data?.id === "string" ? meData.data.id.trim() : "";
        const xUsername = sanitizeXUsername(meData?.data?.username);
        if (!xId || !/^\d{1,30}$/.test(xId) || !xUsername) {
          return failRedirect("profile_error");
        }

        const sessionVal = await signCookiePayload(secret, {
          xId,
          xUsername,
          exp: Date.now() + X_SESSION_TTL_SEC * 1000,
        });
        const headers = new Headers({
          Location: `${url.origin}/?x_auth=ok`,
          "Cache-Control": "no-store",
        });
        headers.append("Set-Cookie", clearOauth);
        headers.append("Set-Cookie", serializeCookie(X_SESSION_COOKIE, sessionVal, {
          maxAge: X_SESSION_TTL_SEC,
          secure: isHttps,
          sameSite: "Lax",
        }));
        return new Response(null, { status: 302, headers });
      } catch {
        return failRedirect("network_error");
      }
    }

    if (url.pathname === "/api/auth/logout") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
      }
      if (!isSameOriginPost(request, url)) {
        return jsonResponse({ ok: false, error: "Forbidden." }, 403);
      }
      const headers = jsonHeaders();
      headers.append("Set-Cookie", serializeCookie(X_SESSION_COOKIE, "", { maxAge: 0, secure: isHttps, sameSite: "Lax" }));
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    }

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
      const cached = await getEdgeLeaderboardRaw(env, url.origin);
      if (!cached) {
        return jsonResponse({ ok: false, error: "Leaderboard unavailable." }, 502);
      }
      const callerId = sanitizePlayerId(request.headers.get("X-Player-Id"));
      const xSession = await readVerifiedXSession(request, env);
      const callerXId = xSession?.xId ?? "";
      const top10: LeaderboardRow[] = cached.rawTop10.map((r, idx) => ({
        rank: idx + 1,
        name: r.name,
        xUsername: r.xUsername,
        timeMs: r.timeMs,
        powersUsed: r.powersUsed,
        updatedAt: r.updatedAt,
        isMe: Boolean((callerId && r.playerId === callerId) || (callerXId && r.xUserId === callerXId)),
        replayId: r.hasReplay && r.entryId ? r.entryId : null,
      }));
      return jsonResponse({ ok: true, top10, totalPlayers: cached.totalPlayers, tenthMs: cached.tenthMs });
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

    if (url.pathname === "/api/telemetry") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
      }
      const subnet = normalizeClientSubnet(request.headers.get("CF-Connecting-IP"));
      if (!isSameOriginPost(request, url)) {
        return jsonResponse({ ok: false, error: "Forbidden." }, 403);
      }
      if (!checkBucketMap(edgeTelemetryBuckets, subnet, TELEMETRY_RATE_MAX, WRITE_RATE_WINDOW_MS)) {
        return jsonResponse({ ok: false, error: "Too many requests." }, 429);
      }
      const read = await readBoundedText(request, MAX_BODY_BYTES);
      if (!read.ok) {
        return jsonResponse({ ok: false, error: read.error }, read.status);
      }
      const id = env.ISLAND_ROOM.idFromName(LEADERBOARD_SINGLETON);
      const stub = env.ISLAND_ROOM.get(id);
      return stub.fetch(new Request(request.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Client-Subnet": subnet,
        },
        body: read.text,
      }));
    }

    if (
      url.pathname === "/api/score" ||
      url.pathname === "/api/rename" ||
      url.pathname === "/api/auth/link"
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
      // Stream-bound POST body at edge BEFORE parsing or forwarding into singleton DO
      const maxBytes = url.pathname === "/api/score" ? MAX_SCORE_BODY_BYTES : MAX_BODY_BYTES;
      const read = await readBoundedText(request, maxBytes);
      if (!read.ok) {
        return jsonResponse({ ok: false, error: read.error }, read.status);
      }

      if (url.pathname === "/api/score") {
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

        const xSession = await readVerifiedXSession(request, env);
        let finalName = xSession ? `@${xSession.xUsername}` : "";
        if (!xSession) {
          const nameCheck = validatePlayerName(body.name);
          if (!nameCheck.ok) {
            return jsonResponse({ ok: false, error: nameCheck.error || "Please choose a different name." }, 400);
          }
          finalName = nameCheck.name;
        }

        const rawTime = Number(body.timeMs);
        if (!Number.isFinite(rawTime) || !Number.isInteger(rawTime) || rawTime < MIN_TIME_MS || rawTime > MAX_TIME_MS) {
          return jsonResponse({ ok: false, error: "Invalid run time." }, 400);
        }

        // Verify signed run token + replay bounds + wall-clock elapsed at the stateless edge
        const secret = getSigningSecret(env);
        if (!secret) {
          return jsonResponse({ ok: false, error: "Server verification unavailable." }, 503);
        }
        const token = await verifySignedRunToken(secret, body.runToken, RUN_TOKEN_TTL_MS);
        if (!token) {
          return jsonResponse({ ok: false, error: "Invalid or expired run session. Please start a fresh run." }, 400);
        }
        const sanitized = parseAndSanitizeReplay(body.replay);
        if (!sanitized || sanitized.replay.seed !== token.seed) {
          return jsonResponse({ ok: false, error: "Missing or mismatched run replay." }, 400);
        }
        const lastMoveTick = sanitized.replay.moves[sanitized.replay.moves.length - 1]![0];
        const minExpectedMs = Math.round((lastMoveTick / 30) * 1000);
        if (Date.now() - token.issuedAt < Math.max(MIN_TIME_MS, minExpectedMs) - 1500) {
          return jsonResponse({ ok: false, error: "Run timing could not be verified." }, 400);
        }
        if (rawTime < minExpectedMs - 300) {
          return jsonResponse({ ok: false, error: "Submitted time does not match run duration." }, 400);
        }

        // Deterministic Blood Wasm verification runs on the stateless Edge Worker isolate (not the global DO)
        const verified = verifyReplayWithWasm(civWasmModule, sanitized.replay);
        if (!verified.ok) {
          return jsonResponse({ ok: false, error: verified.error }, 400);
        }
        if (Date.now() - token.issuedAt < verified.simTimeMs - 1500) {
          return jsonResponse({ ok: false, error: "Run timing could not be verified." }, 400);
        }
        if (rawTime < verified.simTimeMs - 300) {
          return jsonResponse({ ok: false, error: "Submitted time does not match simulation." }, 400);
        }

        const verifiedTimeMs = Math.max(MIN_TIME_MS, verified.simTimeMs);
        const subnetHash = await hashSubnet(subnet);
        const id = env.ISLAND_ROOM.idFromName(LEADERBOARD_SINGLETON);
        const stub = env.ISLAND_ROOM.get(id);
        const doResp = await stub.fetch(new Request(new URL("/internal/commit-score", url.origin).toString(), {
          method: "POST",
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "X-Internal-Commit": "1",
          },
          body: JSON.stringify({
            playerId,
            name: finalName,
            xUserId: xSession?.xId ?? null,
            xUsername: xSession?.xUsername ?? null,
            verifiedTimeMs,
            verifiedPowersUsed: verified.verifiedPowersUsed,
            replayJson: sanitized.json,
            nonce: token.nonce,
            subnetHash,
          }),
        }));
        const resultText = await doResp.text();
        if (doResp.ok) {
          try {
            const resultObj = JSON.parse(resultText) as { isTop10?: boolean; rank?: number | null };
            if (resultObj?.isTop10 || (typeof resultObj?.rank === "number" && resultObj.rank <= 10)) {
              invalidateEdgeLbCache();
            }
          } catch {}
        }
        return new Response(resultText, { status: doResp.status, headers: jsonHeaders() });
      }

      const fwdHeaders = new Headers({
        "Content-Type": "application/json; charset=utf-8",
        "X-Client-Subnet": subnet,
      });
      const cookie = request.headers.get("Cookie");
      if (cookie) fwdHeaders.set("Cookie", cookie);
      const id = env.ISLAND_ROOM.idFromName(LEADERBOARD_SINGLETON);
      const stub = env.ISLAND_ROOM.get(id);
      const doResp = await stub.fetch(new Request(request.url, {
        method: "POST",
        headers: fwdHeaders,
        body: read.text,
      }));
      if (doResp.ok) {
        invalidateEdgeLbCache();
      }
      return doResp;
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

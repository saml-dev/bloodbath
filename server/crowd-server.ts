import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { validatePlayerName } from "./name-filter.ts";
import { parseAndSanitizeReplay, verifyReplayWithWasm } from "./replay-verifier.ts";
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

const PORT = Number(process.env.PORT ?? 3456);
const HOST = process.env.HOST ?? "127.0.0.1";
const WEB_ROOT = resolve(import.meta.dir, "..", "web");
const LB_FILE = resolve(import.meta.dir, "local-leaderboard.json");
const REPLAY_ARCHIVE_FILE = resolve(import.meta.dir, "local-replay-archive.json");
const METRICS_FILE = resolve(import.meta.dir, "local-metrics.json");
const TOKEN_FILE = resolve(process.env.HOME || "", ".config/bloodbath/metrics-token");
const X_OAUTH_FILE = resolve(process.env.HOME || "", ".config/bloodbath/x-oauth.json");
const civWasmModule = new WebAssembly.Module(readFileSync(resolve(WEB_ROOT, "civ.wasm")));

const MIN_TIME_MS = 1200;
const MAX_TIME_MS = 3_600_000;
const MAX_BODY_BYTES = 2048;
const MAX_SCORE_BODY_BYTES = 32768;
const MAX_STORED_ENTRIES = 1_000_000;
const MAX_TRACKED_PLAYERS = 25_000;
const RUN_TOKEN_TTL_MS = 3_600_000;
const X_SESSION_TTL_SEC = 30 * 24 * 3600;
const X_OAUTH_COOKIE = "bb_oauth";
const X_SESSION_COOKIE = "bb_x_session";
const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype", "tostring", "valueof"]);

function readLocalOAuthConfig(): { clientId: string; clientSecret: string; sessionSecret: string } {
  let fileCfg: Partial<{ clientId: string; clientSecret: string; sessionSecret: string }> = {};
  try {
    if (existsSync(X_OAUTH_FILE)) fileCfg = JSON.parse(readFileSync(X_OAUTH_FILE, "utf8"));
  } catch {}
  return {
    clientId: (process.env.X_CLIENT_ID || fileCfg.clientId || "").trim(),
    clientSecret: (process.env.X_CLIENT_SECRET || fileCfg.clientSecret || "").trim(),
    sessionSecret: (process.env.SESSION_SECRET || fileCfg.sessionSecret || readLocalMetricsToken() || "dev-local-session-secret").trim(),
  };
}

const usedNonces = new Map<string, number>();
function consumeNonce(nonce: string, now: number): boolean {
  const exp = usedNonces.get(nonce);
  if (exp !== undefined && exp > now) return false;
  if (exp !== undefined) usedNonces.delete(nonce);
  if (usedNonces.size >= 4096) {
    const oldest = usedNonces.keys().next().value;
    if (oldest !== undefined) usedNonces.delete(oldest);
  }
  usedNonces.set(nonce, now + RUN_TOKEN_TTL_MS);
  return true;
}

async function readLocalXSession(req: Request): Promise<XSessionPayload | null> {
  const { sessionSecret } = readLocalOAuthConfig();
  if (!sessionSecret) return null;
  const cookies = parseCookies(req.headers.get("Cookie"));
  const payload = await verifyCookiePayload<XSessionPayload>(sessionSecret, cookies[X_SESSION_COOKIE]);
  if (!payload || typeof payload.xId !== "string" || !/^\d{1,30}$/.test(payload.xId)) return null;
  const username = sanitizeXUsername(payload.xUsername);
  if (!username) return null;
  return { xId: payload.xId, xUsername: username, exp: Number(payload.exp || 0) };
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
      parsed.powers = { total: 0, party: 0, zap: 0, meteor: 0, freeze: 0, tornado: 0, fire: 0, blackhole: 0, deathray: 0, ...(parsed.powers || {}) };
      parsed.combos = { total: 0, firenado: 0, thundernado: 0, blizzardnado: 0, volcano: 0, shatter: 0, rave: 0, steam: 0, prism: 0, collapse: 0, lens: 0, ...(parsed.combos || {}) };
      return parsed;
    }
  } catch {}
  return {
    rounds: { started: 0, completed: 0, abandoned: 0, durationSumMs: 0, fastestMs: null as number | null },
    villagers: { killed: 0, drowned: 0, burned: 0, direct: 0 },
    powers: { total: 0, party: 0, zap: 0, meteor: 0, freeze: 0, tornado: 0, fire: 0, blackhole: 0, deathray: 0 },
    combos: { total: 0, firenado: 0, thundernado: 0, blizzardnado: 0, volcano: 0, shatter: 0, rave: 0, steam: 0, prism: 0, collapse: 0, lens: 0 },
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
  xUsername?: string | null;
  xUserId?: string | null;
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
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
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

interface ArchivedReplay {
  entryId: string;
  name: string;
  xUsername?: string | null;
  timeMs: number;
  powersUsed: number;
  createdAt: number;
  replayJson: string;
}

function loadReplayArchive(): Map<string, ArchivedReplay> {
  const map = new Map<string, ArchivedReplay>();
  try {
    if (existsSync(REPLAY_ARCHIVE_FILE)) {
      const raw = JSON.parse(readFileSync(REPLAY_ARCHIVE_FILE, "utf8"));
      if (Array.isArray(raw)) {
        for (const r of raw) {
          if (r && typeof r.entryId === "string" && typeof r.replayJson === "string") {
            map.set(r.entryId, r);
          }
        }
      }
    }
  } catch {}
  return map;
}

function saveReplayArchive(map: Map<string, ArchivedReplay>): void {
  try {
    writeFileSync(REPLAY_ARCHIVE_FILE, JSON.stringify(Array.from(map.values())));
  } catch {}
}

const replayArchive = loadReplayArchive();

function archiveLocalEntry(entry: StoredEntry | undefined): void {
  if (!entry || !entry.entryId || !entry.replayJson) return;
  if (!replayArchive.has(entry.entryId)) {
    replayArchive.set(entry.entryId, {
      entryId: entry.entryId,
      name: entry.name,
      xUsername: entry.xUsername ?? null,
      timeMs: entry.timeMs,
      powersUsed: entry.powersUsed,
      createdAt: entry.updatedAt,
      replayJson: entry.replayJson,
    });
    saveReplayArchive(replayArchive);
  }
}

function sortedEntries(): StoredEntry[] {
  return Array.from(store.values()).sort((a, b) => (a.timeMs - b.timeMs) || (a.updatedAt - b.updatedAt));
}

function getTop10(callerPlayerId = "", callerXId = "") {
  return sortedEntries().slice(0, 10).map((r, idx) => ({
    rank: idx + 1,
    name: r.name,
    xUsername: r.xUsername ? sanitizeXUsername(r.xUsername) || null : null,
    timeMs: r.timeMs,
    powersUsed: r.powersUsed,
    updatedAt: r.updatedAt,
    isMe: Boolean((callerPlayerId && r.playerId === callerPlayerId) || (callerXId && r.xUserId === callerXId)),
    replayId: r.replayJson && r.entryId ? r.entryId : null,
  }));
}

function deduplicateLocalX(xId: string, keepPlayerId: string, xUsername: string): string {
  const matching = sortedEntries().filter((r) => r.xUserId === xId || r.playerId === keepPlayerId);
  if (matching.length === 0) return keepPlayerId;
  const winner = matching[0]!;
  for (let i = 1; i < matching.length; i++) store.delete(matching[i]!.playerId);
  winner.xUserId = xId;
  winner.xUsername = xUsername;
  winner.name = `@${xUsername}`;
  return winner.playerId;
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
      const pKeys = ["party", "zap", "meteor", "freeze", "tornado", "fire", "blackhole", "deathray"] as const;
      const cKeys = ["firenado", "thundernado", "blizzardnado", "volcano", "shatter", "rave", "steam", "prism", "collapse", "lens"] as const;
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

    if (req.method === "GET" && url.pathname === "/api/run/start") {
      const { sessionSecret } = readLocalOAuthConfig();
      const token = await issueSignedRunToken(sessionSecret);
      return jsonResp({ ok: true, token });
    }

    if (req.method === "GET" && url.pathname === "/api/auth/me") {
      const cfg = readLocalOAuthConfig();
      const session = await readLocalXSession(req);
      return jsonResp({
        ok: true,
        xEnabled: Boolean(cfg.clientId && cfg.clientSecret && cfg.sessionSecret),
        xUser: session ? { username: session.xUsername } : null,
      });
    }

    if (req.method === "GET" && url.pathname === "/api/auth/x/start") {
      const cfg = readLocalOAuthConfig();
      if (!cfg.clientId || !cfg.clientSecret) {
        return Response.redirect(`${url.origin}/?x_auth=unavailable`, 302);
      }
      const state = randomBase64Url(20);
      const { verifier, challenge } = await generatePkcePair();
      const redirectUri = `${url.origin}/api/auth/x/callback`;
      const oauthCookie = await signCookiePayload(cfg.sessionSecret, {
        state,
        verifier,
        redirectUri,
        exp: Date.now() + 10 * 60_000,
      });
      const authUrl = new URL("https://x.com/i/oauth2/authorize");
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("client_id", cfg.clientId);
      authUrl.searchParams.set("redirect_uri", redirectUri);
      authUrl.searchParams.set("scope", "users.read tweet.read");
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("code_challenge", challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      const headers = new Headers({ Location: authUrl.toString(), "Cache-Control": "no-store" });
      headers.append("Set-Cookie", serializeCookie(X_OAUTH_COOKIE, oauthCookie, { maxAge: 600, secure: url.protocol === "https:", sameSite: "Lax" }));
      return new Response(null, { status: 302, headers });
    }

    if (req.method === "GET" && url.pathname === "/api/auth/x/callback") {
      const cfg = readLocalOAuthConfig();
      const clearOauth = serializeCookie(X_OAUTH_COOKIE, "", { maxAge: 0, secure: url.protocol === "https:", sameSite: "Lax" });
      const failRedirect = (reason: string) => {
        const h = new Headers({ Location: `${url.origin}/?x_auth=${reason}`, "Cache-Control": "no-store" });
        h.append("Set-Cookie", clearOauth);
        return new Response(null, { status: 302, headers: h });
      };
      const code = url.searchParams.get("code") || "";
      const state = url.searchParams.get("state") || "";
      if (!code || !state) return failRedirect("cancelled");
      const cookies = parseCookies(req.headers.get("Cookie"));
      const oauthState = await verifyCookiePayload<{ state: string; verifier: string; redirectUri: string; exp: number }>(
        cfg.sessionSecret,
        cookies[X_OAUTH_COOKIE],
      );
      if (!oauthState || oauthState.state !== state || !oauthState.verifier) return failRedirect("state_error");
      try {
        const basic = btoa(`${cfg.clientId}:${cfg.clientSecret}`);
        const tokenResp = await fetch("https://api.x.com/2/oauth2/token", {
          method: "POST",
          headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code,
            grant_type: "authorization_code",
            redirect_uri: oauthState.redirectUri,
            code_verifier: oauthState.verifier,
          }),
        });
        if (!tokenResp.ok) return failRedirect("token_error");
        const tokenData = (await tokenResp.json()) as { access_token?: string };
        if (!tokenData?.access_token) return failRedirect("token_error");
        const meResp = await fetch("https://api.x.com/2/users/me", {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        if (!meResp.ok) return failRedirect("profile_error");
        const meData = (await meResp.json()) as { data?: { id?: string; username?: string } };
        const xId = typeof meData?.data?.id === "string" ? meData.data.id.trim() : "";
        const xUsername = sanitizeXUsername(meData?.data?.username);
        if (!xId || !/^\d{1,30}$/.test(xId) || !xUsername) return failRedirect("profile_error");
        const sessionVal = await signCookiePayload(cfg.sessionSecret, {
          xId,
          xUsername,
          exp: Date.now() + X_SESSION_TTL_SEC * 1000,
        });
        const headers = new Headers({ Location: `${url.origin}/?x_auth=ok`, "Cache-Control": "no-store" });
        headers.append("Set-Cookie", clearOauth);
        headers.append("Set-Cookie", serializeCookie(X_SESSION_COOKIE, sessionVal, {
          maxAge: X_SESSION_TTL_SEC,
          secure: url.protocol === "https:",
          sameSite: "Lax",
        }));
        return new Response(null, { status: 302, headers });
      } catch {
        return failRedirect("network_error");
      }
    }

    if (req.method === "POST" && url.pathname === "/api/auth/logout") {
      const headers = new Headers({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      headers.append("Set-Cookie", serializeCookie(X_SESSION_COOKIE, "", { maxAge: 0, secure: url.protocol === "https:", sameSite: "Lax" }));
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    }

    if (req.method === "POST" && url.pathname === "/api/auth/link") {
      const xSession = await readLocalXSession(req);
      if (!xSession) return jsonResp({ ok: false, error: "Not signed in with X." }, 401);
      const readRes = await readBoundedText(req, MAX_BODY_BYTES);
      if (!readRes.ok) return jsonResp({ ok: false }, readRes.status);
      let parsed: unknown;
      try { parsed = JSON.parse(readRes.text); } catch { return jsonResp({ ok: false }, 400); }
      const playerId = sanitizePlayerId((parsed as Record<string, unknown>)?.playerId);
      if (!playerId) return jsonResp({ ok: false }, 400);
      const winnerId = deduplicateLocalX(xSession.xId, playerId, xSession.xUsername);
      saveStore(store);
      return jsonResp({ ok: true, xUsername: xSession.xUsername, top10: getTop10(winnerId, xSession.xId), totalPlayers: store.size });
    }

    if (req.method === "GET" && (url.pathname === "/api/leaderboard" || url.pathname === "/api/status")) {
      const callerId = sanitizePlayerId(req.headers.get("X-Player-Id"));
      const xSession = await readLocalXSession(req);
      const top10 = getTop10(callerId, xSession?.xId ?? "");
      const tenthMs = top10.length >= 10 ? top10[9]!.timeMs : null;
      return jsonResp({ ok: true, top10, totalPlayers: store.size, tenthMs });
    }

    if (req.method === "GET" && url.pathname === "/api/replay") {
      const entryId = sanitizeEntryId(url.searchParams.get("id"));
      if (!entryId) return jsonResp({ ok: false, error: "Invalid replay ID." }, 400);
      const sorted = sortedEntries();
      const idx = sorted.findIndex((r) => r.entryId === entryId && r.replayJson);
      let entryMeta: { rank: number; name: string; xUsername: string | null; timeMs: number; powersUsed: number } | null = null;
      let replayJson: string | null = null;
      if (idx >= 0) {
        const row = sorted[idx]!;
        entryMeta = {
          rank: idx + 1,
          name: row.name,
          xUsername: row.xUsername ? sanitizeXUsername(row.xUsername) || null : null,
          timeMs: row.timeMs,
          powersUsed: row.powersUsed,
        };
        replayJson = row.replayJson!;
      } else {
        const arc = replayArchive.get(entryId);
        if (arc) {
          const rank = sorted.filter((r) => r.timeMs < arc.timeMs || (r.timeMs === arc.timeMs && r.updatedAt < arc.createdAt)).length + 1;
          entryMeta = {
            rank,
            name: arc.name,
            xUsername: arc.xUsername ? sanitizeXUsername(arc.xUsername) || null : null,
            timeMs: arc.timeMs,
            powersUsed: arc.powersUsed,
          };
          replayJson = arc.replayJson;
        }
      }
      if (!entryMeta || !replayJson) return jsonResp({ ok: false, error: "Replay not found." }, 404);
      try {
        return new Response(
          JSON.stringify({
            ok: true,
            entry: entryMeta,
            replay: JSON.parse(replayJson),
          }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "public, max-age=300",
              "X-Robots-Tag": "noindex",
              "X-Content-Type-Options": "nosniff",
            },
          },
        );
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

      const xSession = await readLocalXSession(req);
      let finalName = xSession ? `@${xSession.xUsername}` : "";
      if (!xSession) {
        const check = validatePlayerName(body.name);
        if (!check.ok) return jsonResp({ ok: false, error: check.error || "Please choose a different name." }, 400);
        finalName = check.name;
      }

      const now = Date.now();
      if (url.pathname === "/api/rename") {
        let effectiveId = playerId;
        if (xSession) {
          effectiveId = deduplicateLocalX(xSession.xId, playerId, xSession.xUsername);
          saveStore(store);
        } else {
          const cur = store.get(playerId);
          if (cur) {
            cur.name = finalName;
            cur.xUsername = null;
            cur.xUserId = null;
            saveStore(store);
          }
        }
        const sorted = sortedEntries();
        const idx = sorted.findIndex((r) => r.playerId === effectiveId);
        return jsonResp({
          ok: true,
          name: finalName,
          xUsername: xSession?.xUsername ?? null,
          rank: idx >= 0 ? idx + 1 : null,
          bestMs: store.get(effectiveId)?.timeMs ?? null,
          top10: getTop10(effectiveId, xSession?.xId ?? ""),
          totalPlayers: store.size,
        });
      }

      const rawTime = Number(body.timeMs);
      if (!Number.isFinite(rawTime) || !Number.isInteger(rawTime) || rawTime < MIN_TIME_MS || rawTime > MAX_TIME_MS) {
        return jsonResp({ ok: false, error: "Invalid run time." }, 400);
      }

      const { sessionSecret } = readLocalOAuthConfig();
      const token = await verifySignedRunToken(sessionSecret, body.runToken, RUN_TOKEN_TTL_MS);
      if (!token) return jsonResp({ ok: false, error: "Invalid or expired run session." }, 400);
      const sanitized = parseAndSanitizeReplay(body.replay);
      if (!sanitized || sanitized.replay.seed !== token.seed) {
        return jsonResp({ ok: false, error: "Missing or mismatched run replay." }, 400);
      }
      const lastMoveTick = sanitized.replay.moves[sanitized.replay.moves.length - 1]![0];
      const minExpectedMs = Math.max(MIN_TIME_MS, Math.round((lastMoveTick / 30) * 1000));
      if (now - token.issuedAt < minExpectedMs - 1500) {
        return jsonResp({ ok: false, error: "Run timing could not be verified." }, 400);
      }
      if (rawTime < minExpectedMs - 300) {
        return jsonResp({ ok: false, error: "Submitted time does not match run duration." }, 400);
      }
      const exp = usedNonces.get(token.nonce);
      if (exp !== undefined && exp > now) {
        return jsonResp({ ok: false, error: "This run has already been submitted." }, 409);
      }
      const verified = verifyReplayWithWasm(civWasmModule, sanitized.replay);
      if (!verified.ok) return jsonResp({ ok: false, error: verified.error }, 400);
      if (now - token.issuedAt < verified.simTimeMs - 1500) {
        return jsonResp({ ok: false, error: "Run timing could not be verified." }, 400);
      }
      if (rawTime < verified.simTimeMs - 300) {
        return jsonResp({ ok: false, error: "Submitted time does not match simulation." }, 400);
      }
      consumeNonce(token.nonce, now);
      const verifiedTimeMs = Math.max(MIN_TIME_MS, verified.simTimeMs);
      const powersUsed = verified.verifiedPowersUsed;
      const replayJson = sanitized.json;

      const existingByX = xSession ? sortedEntries().find((r) => r.xUserId === xSession.xId) : null;
      const effectivePlayerId = existingByX ? existingByX.playerId : playerId;
      const cur = store.get(effectivePlayerId);
      let isNewBest = false;
      if (!cur) {
        const created: StoredEntry = {
          playerId: effectivePlayerId,
          entryId: makeEntryId(),
          name: finalName,
          xUsername: xSession?.xUsername ?? null,
          xUserId: xSession?.xId ?? null,
          timeMs: verifiedTimeMs,
          powersUsed,
          createdAt: now,
          updatedAt: now,
          replayJson,
        };
        store.set(effectivePlayerId, created);
        archiveLocalEntry(created);
        isNewBest = true;
      } else if (verifiedTimeMs < cur.timeMs) {
        archiveLocalEntry(cur);
        cur.entryId = makeEntryId();
        cur.name = finalName;
        cur.xUsername = xSession?.xUsername ?? null;
        cur.xUserId = xSession?.xId ?? null;
        cur.timeMs = verifiedTimeMs;
        cur.powersUsed = powersUsed;
        cur.updatedAt = now;
        cur.replayJson = replayJson;
        archiveLocalEntry(cur);
        isNewBest = true;
      } else {
        cur.name = finalName;
        cur.xUsername = xSession?.xUsername ?? null;
        cur.xUserId = xSession?.xId ?? null;
      }
      if (xSession) deduplicateLocalX(xSession.xId, effectivePlayerId, xSession.xUsername);
      pruneStoreCap(store);
      saveStore(store);

      const sorted = sortedEntries();
      const myIdx = sorted.findIndex((r) => r.playerId === effectivePlayerId);
      const aheadOfRun = sorted.filter((r) => r.timeMs <= verifiedTimeMs && r.playerId !== effectivePlayerId).length;
      const runRank = (isNewBest && myIdx >= 0) ? (myIdx + 1) : (aheadOfRun + 1);
      const myEntry = store.get(effectivePlayerId);
      const replayId = myEntry?.replayJson && myEntry.entryId ? myEntry.entryId : null;
      const tenthMs = sorted.length >= 10 ? sorted[9]!.timeMs : null;

      return jsonResp({
        ok: true,
        name: finalName,
        xUsername: xSession?.xUsername ?? null,
        timeMs: verifiedTimeMs,
        bestMs: myEntry?.timeMs ?? verifiedTimeMs,
        rank: myIdx >= 0 ? myIdx + 1 : aheadOfRun + 1,
        runRank,
        isTop10: runRank <= 10,
        isNewBest,
        replayId,
        tenthMs,
        top10: getTop10(effectivePlayerId, xSession?.xId ?? ""),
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

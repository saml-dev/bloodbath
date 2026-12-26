/**
 * Zero-dependency Web Crypto HMAC, Cookie, Signed Run-Token, and OAuth 2.0 PKCE helpers.
 * Runs identically in Cloudflare Workers and Bun.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(str: string): Uint8Array | null {
  if (!str || !/^[A-Za-z0-9_-]+$/.test(str)) return null;
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + pad;
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export function randomBase64Url(numBytes = 24): string {
  const buf = new Uint8Array(numBytes);
  crypto.getRandomValues(buf);
  return base64UrlEncode(buf);
}

export function randomSeedUint32(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return (buf[0]! % 0xffff_fffe) + 1;
}

const hmacKeyCache = new Map<string, Promise<CryptoKey>>();

function getHmacKey(secret: string): Promise<CryptoKey> {
  let p = hmacKeyCache.get(secret);
  if (!p) {
    p = crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    );
    if (hmacKeyCache.size > 16) hmacKeyCache.clear();
    hmacKeyCache.set(secret, p);
  }
  return p;
}

export async function hmacSignString(secret: string, message: string): Promise<string> {
  const key = await getHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return base64UrlEncode(new Uint8Array(sig));
}

export async function hmacVerifyString(secret: string, message: string, sigB64: string): Promise<boolean> {
  const sigBytes = base64UrlDecode(sigB64);
  if (!sigBytes || sigBytes.byteLength !== 32) return false;
  const key = await getHmacKey(secret);
  return crypto.subtle.verify("HMAC", key, sigBytes, enc.encode(message));
}

export interface SignedRunToken {
  seed: number;
  issuedAt: number;
  nonce: string;
  sig: string;
}

export async function issueSignedRunToken(secret: string): Promise<SignedRunToken> {
  const seed = randomSeedUint32();
  const issuedAt = Date.now();
  const nonce = randomBase64Url(12);
  const msg = `run:${seed}:${issuedAt}:${nonce}`;
  const sig = await hmacSignString(secret, msg);
  return { seed, issuedAt, nonce, sig };
}

export async function verifySignedRunToken(
  secret: string,
  raw: unknown,
  maxAgeMs = 3_600_000,
): Promise<{ seed: number; issuedAt: number; nonce: string } | null> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const seed = Number(obj.seed);
  const issuedAt = Number(obj.issuedAt);
  const nonce = typeof obj.nonce === "string" ? obj.nonce : "";
  const sig = typeof obj.sig === "string" ? obj.sig : "";
  if (
    !Number.isInteger(seed) || seed < 1 || seed > 0xffffffff ||
    !Number.isInteger(issuedAt) || issuedAt <= 0 ||
    !/^[A-Za-z0-9_-]{12,32}$/.test(nonce) ||
    !/^[A-Za-z0-9_-]{32,64}$/.test(sig)
  ) {
    return null;
  }
  const now = Date.now();
  if (issuedAt > now + 30_000 || now - issuedAt > maxAgeMs) return null;
  const msg = `run:${seed}:${issuedAt}:${nonce}`;
  const ok = await hmacVerifyString(secret, msg, sig);
  if (!ok) return null;
  return { seed: seed >>> 0, issuedAt, nonce };
}

export async function signCookiePayload(secret: string, payload: Record<string, unknown>): Promise<string> {
  const body = base64UrlEncode(enc.encode(JSON.stringify(payload)));
  const sig = await hmacSignString(secret, `cookie:${body}`);
  return `${body}.${sig}`;
}

export async function verifyCookiePayload<T extends Record<string, unknown>>(
  secret: string,
  raw: string | undefined,
): Promise<T | null> {
  if (!raw || typeof raw !== "string") return null;
  const dot = raw.indexOf(".");
  if (dot <= 0 || dot >= raw.length - 1) return null;
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!(await hmacVerifyString(secret, `cookie:${body}`, sig))) return null;
  const bytes = base64UrlDecode(body);
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(dec.decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (typeof parsed.exp === "number" && Date.now() > parsed.exp) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

export function serializeCookie(
  name: string,
  value: string,
  opts: { maxAge?: number; secure?: boolean; sameSite?: "Lax" | "Strict" } = {},
): string {
  const parts = [`${name}=${value}`, "Path=/", "HttpOnly", `SameSite=${opts.sameSite || "Lax"}`];
  if (opts.maxAge !== undefined) parts.push(`Max-Age=${Math.max(0, Math.trunc(opts.maxAge))}`);
  if (opts.secure) parts.push("Secure");
  return parts.join("; ");
}

export async function generatePkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomBase64Url(32);
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(verifier));
  const challenge = base64UrlEncode(new Uint8Array(digest));
  return { verifier, challenge };
}

export function sanitizeXUsername(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().replace(/^@+/, "");
  if (!/^[A-Za-z0-9_]{1,15}$/.test(cleaned)) return "";
  return cleaned;
}

export interface XSessionPayload {
  xId: string;
  xUsername: string;
  exp: number;
}

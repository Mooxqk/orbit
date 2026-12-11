import { markSeen } from "./services/presence.js";
import crypto from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { Db } from "./db.js";
import { config } from "./config.js";

const COOKIE = "orbit_session";
const SESSION_DAYS = 365;

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, saltB64, hashB64] = stored.split("$");
  if (alg !== "scrypt") return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = crypto.scryptSync(pw, Buffer.from(saltB64, "base64"), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, actual);
}

/** Übernimmt ORBIT_PASSWORD beim Start, wenn es sich geändert hat oder noch keins gespeichert ist. */
export function syncPasswordFromEnv(db: Db) {
  const stored = db.getSetting<string | null>("auth.passwordHash", null);
  if (config.password) {
    if (!stored || !verifyPassword(config.password, stored)) {
      db.setSetting("auth.passwordHash", hashPassword(config.password));
      db.run("DELETE FROM sessions");
    }
  }
}

export function passwordConfigured(db: Db): boolean {
  return Boolean(db.getSetting<string | null>("auth.passwordHash", null));
}

function useSecure(c: Context): boolean {
  if (config.secureCookies === "true") return true;
  if (config.secureCookies === "false") return false;
  const proto = c.req.header("x-forwarded-proto") ?? new URL(c.req.url).protocol.replace(":", "");
  return proto === "https";
}

export function createSession(db: Db, c: Context) {
  const token = randomToken();
  const now = new Date().toISOString();
  db.run("INSERT INTO sessions(token_hash, created_at, last_seen, user_agent) VALUES(?, ?, ?, ?)", hashToken(token), now, now, c.req.header("user-agent") ?? null);
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: useSecure(c),
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}

export function destroySession(db: Db, c: Context) {
  const token = getCookie(c, COOKIE);
  if (token) db.run("DELETE FROM sessions WHERE token_hash = ?", hashToken(token));
  deleteCookie(c, COOKIE, { path: "/" });
}

export function createApiToken(db: Db, name: string): string {
  const token = `orb_${randomToken(24)}`;
  db.run("INSERT INTO api_tokens(name, token_hash, created_at) VALUES(?, ?, ?)", name, hashToken(token), new Date().toISOString());
  return token;
}

function checkSession(db: Db, c: Context): boolean {
  const token = getCookie(c, COOKIE);
  if (!token) return false;
  const h = hashToken(token);
  const row = db.get<{ last_seen: string }>("SELECT last_seen FROM sessions WHERE token_hash = ?", h);
  if (!row) return false;
  if (Date.now() - new Date(row.last_seen).getTime() > 3_600_000) {
    db.run("UPDATE sessions SET last_seen = ? WHERE token_hash = ?", new Date().toISOString(), h);
  }
  return true;
}

function checkApiToken(db: Db, c: Context): boolean {
  const header = c.req.header("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : c.req.query("token");
  if (!token) return false;
  const h = hashToken(token);
  const row = db.get<{ id: number }>("SELECT id FROM api_tokens WHERE token_hash = ?", h);
  if (!row) return false;
  db.run("UPDATE api_tokens SET last_used = ? WHERE id = ?", new Date().toISOString(), row.id);
  return true;
}

export function requireAuth(db: Db): MiddlewareHandler {
  return async (c, next) => {
    if (checkSession(db, c)) {
      markSeen(db);
      return next();
    }
    if (checkApiToken(db, c)) return next();
    return c.json({ error: "Nicht angemeldet" }, 401);
  };
}

/** Einfache Bremse gegen Passwort-Raten. */
const attempts = new Map<string, { count: number; until: number }>();
export function loginAllowed(ip: string): boolean {
  const a = attempts.get(ip);
  return !a || a.until < Date.now() || a.count < 5;
}
export function loginFailed(ip: string) {
  const a = attempts.get(ip);
  if (!a || a.until < Date.now()) attempts.set(ip, { count: 1, until: Date.now() + 15 * 60_000 });
  else a.count++;
}
export function loginSucceeded(ip: string) {
  attempts.delete(ip);
}

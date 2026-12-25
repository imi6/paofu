import "server-only";

import { createHash, createHmac, randomBytes, scrypt as callbackScrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies } from "next/headers";
import { fingerprint } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import { securityEvent } from "./security-events";
import { matchTotp } from "./totp";
import { verifyTurnstile } from "./turnstile";
import { getAdminSecurityConfig } from "./admin-security-settings";

const scrypt = promisify(callbackScrypt);
const cookieName = () => process.env.NODE_ENV === "production" ? "__Host-ccmax_admin_session" : "ccmax_admin_session";
function cookieOptions(maxAge: number) {
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge } as const;
}
const sessionLifetimeSeconds = 60 * 60;
const attemptWindowMs = 15 * 60 * 1000;
const maxAttempts = 8;

function strongValue(value: string, minimum: number): boolean {
  const text = value.trim();
  return [...text].length >= minimum && new Set(text).size >= 5 &&
    !/^(.{1,12})\1+$/u.test(text) &&
    !/^(?:请替换|请修改|change[-_ ]?me|replace[-_ ]?(?:me|with))/i.test(text);
}

function configuration(totpSecret = "") {
  const username = process.env.ADMIN_USERNAME?.trim() ?? "";
  const password = process.env.ADMIN_PASSWORD ?? "";
  const secret = process.env.SESSION_SECRET ?? "";
  if (!username || username.length > 100 || /[\r\n]/.test(username)) return null;
  if (password.length > 1024 || !strongValue(password, 16) || !strongValue(secret, 32)) return null;
  if (username.toLowerCase() === password.trim().toLowerCase() || secret.trim() === password.trim()) return null;
  if (totpSecret && !/^[A-Z2-7]{32}$/.test(totpSecret)) return null;
  return { username, password, secret, totpSecret };
}

type AdminConfig = NonNullable<ReturnType<typeof configuration>>;

function safeCompare(left: string, right: string, secret: string): boolean {
  const leftDigest = createHmac("sha256", secret).update(left).digest();
  const rightDigest = createHmac("sha256", secret).update(right).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

async function credentialsMatch(config: AdminConfig, username: string, password: string): Promise<boolean> {
  if (username.length > 100 || password.length > 1024) return false;

  const usernameMatches = safeCompare(username, config.username, config.secret);
  const salt = createHmac("sha256", config.secret).update(`ccmax-admin:${config.username}`).digest().subarray(0, 16);
  const expected = await scrypt(config.password, salt, 64) as Buffer;
  const actual = await scrypt(password, salt, 64) as Buffer;
  const passwordMatches = timingSafeEqual(expected, actual);
  return usernameMatches && passwordMatches;
}

export async function adminLoginOptions() {
  const { adminTotpSecret } = await getAdminSecurityConfig();
  const config = configuration(adminTotpSecret);
  return config ? { requiresTotp: !!config.totpSecret } : null;
}

async function rejectLogin(reason?: "cf.reject" | "mfa.reject"): Promise<"invalid"> {
  if (reason) await securityEvent(reason, "admin");
  await securityEvent("admin.reject", "admin");
  return "invalid";
}

export async function signInAdmin(
  username: string, password: string, address: string, totp = "", turnstileToken?: unknown,
): Promise<"ok" | "invalid" | "locked"> {
  const { adminTotpSecret } = await getAdminSecurityConfig();
  const config = configuration(adminTotpSecret);
  if (!config) return rejectLogin();
  const db = getDatabase();
  const bucket = createHmac("sha256", config.secret).update(`admin-login:${address}`).digest("hex");
  const now = Date.now();
  const expiresAt = now + attemptWindowMs;
  // Reserve a slot atomically before scrypt. With FOUND_ROWS disabled, a capped row reports zero changes.
  const { changes } = await db.prepare(`
    INSERT INTO admin_login_attempts (bucket, attempts, expires_at) VALUES (?, 1, ?)
    ON DUPLICATE KEY UPDATE
      attempts = IF(expires_at <= ?, 1, LEAST(attempts + 1, ?)),
      expires_at = IF(expires_at <= ?, ?, expires_at)
  `).run(bucket, expiresAt, now, maxAttempts, now, expiresAt);
  if (!changes) {
    await securityEvent("admin.locked", "admin");
    return "locked";
  }
  await db.prepare("DELETE FROM admin_login_attempts WHERE expires_at <= ? ORDER BY expires_at LIMIT 64").run(now);
  if (!(await verifyTurnstile(turnstileToken, "admin_login", address))) return rejectLogin("cf.reject");
  if (!(await credentialsMatch(config, username, password))) return rejectLogin();
  if (!(await issueSession(config, bucket, totp))) return rejectLogin("mfa.reject");
  if (config.totpSecret) await securityEvent("mfa.ok", "admin");
  await securityEvent("admin.ok", "admin");
  return "ok";
}

function sessionHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// Bind each session to this configuration while allowing logout even after credentials rotate.
function accountHash(token: string, config: AdminConfig): string {
  return createHmac("sha256", config.secret)
    .update(JSON.stringify(["admin-session", config.username, config.password, config.totpSecret, token])).digest("hex");
}

function currentToken(store: Awaited<ReturnType<typeof cookies>>) {
  const token = store.get(cookieName())?.value;
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

async function revokeSession(token: string | null) {
  if (token) await getDatabase().prepare("DELETE FROM admin_sessions WHERE session_hash = ?").run(sessionHash(token));
}

async function issueSession(config: AdminConfig, bucket: string, totp: string): Promise<boolean> {
  const store = await cookies();
  const db = getDatabase();
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  const issued = await db.transaction(async () => {
    if (config.totpSecret) {
      const step = matchTotp(config.totpSecret, totp);
      if (step === null) return false;
      // With FOUND_ROWS disabled, a repeated or older step changes no rows, even across workers.
      const { changes } = await db.prepare(`
        INSERT INTO admin_totp_steps (factor_hash, last_step) VALUES (?, ?)
        ON DUPLICATE KEY UPDATE last_step = GREATEST(last_step, ?)
      `).run(fingerprint("admin-totp", config.totpSecret), step, step);
      if (!changes) return false;
    }
    await db.prepare("DELETE FROM admin_login_attempts WHERE bucket = ?").run(bucket);
    await db.prepare("DELETE FROM admin_sessions WHERE expires_at <= ? ORDER BY expires_at LIMIT 64").run(now);
    await revokeSession(currentToken(store));
    await db.prepare("INSERT INTO admin_sessions (session_hash, account_hash, expires_at) VALUES (?, ?, ?)")
      .run(sessionHash(token), accountHash(token, config), now + sessionLifetimeSeconds * 1000);
    return true;
  });
  if (issued) store.set(cookieName(), token, cookieOptions(sessionLifetimeSeconds));
  return issued;
}

export async function clearAdminSession(): Promise<void> {
  const store = await cookies();
  const token = currentToken(store);
  await revokeSession(token);
  store.set(cookieName(), "", cookieOptions(0));
  if (token) await securityEvent("admin.logout", "admin");
}

export async function hasAdminSession(): Promise<boolean> {
  const { adminTotpSecret } = await getAdminSecurityConfig();
  const config = configuration(adminTotpSecret);
  if (!config) return false;
  const token = currentToken(await cookies());
  if (!token) return false;
  const session = await getDatabase().prepare(`
    SELECT 1 FROM admin_sessions WHERE session_hash = ? AND account_hash = ? AND expires_at > ?
  `).get(sessionHash(token), accountHash(token, config), Date.now());
  return !!session;
}

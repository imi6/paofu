import "server-only";

import { createHmac, randomBytes, scrypt as callbackScrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies } from "next/headers";

const scrypt = promisify(callbackScrypt);
const cookieName = "ccmax_admin_session";
const sessionLifetimeSeconds = 60 * 60 * 24 * 7;

function configuration() {
  const username = process.env.ADMIN_USERNAME?.trim() ?? "";
  const password = process.env.ADMIN_PASSWORD ?? "";
  const secret = process.env.SESSION_SECRET ?? "";
  if (!username || !password || secret.length < 32) return null;
  return { username, password, secret };
}

function safeCompare(left: string, right: string, secret: string): boolean {
  const leftDigest = createHmac("sha256", secret).update(left).digest();
  const rightDigest = createHmac("sha256", secret).update(right).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

export async function verifyAdminCredentials(username: string, password: string): Promise<boolean> {
  const config = configuration();
  if (!config || username.length > 100 || password.length > 1024) return false;

  const usernameMatches = safeCompare(username, config.username, config.secret);
  const salt = createHmac("sha256", config.secret).update(`ccmax-admin:${config.username}`).digest().subarray(0, 16);
  const expected = await scrypt(config.password, salt, 64) as Buffer;
  const actual = await scrypt(password, salt, 64) as Buffer;
  const passwordMatches = timingSafeEqual(expected, actual);
  return usernameMatches && passwordMatches;
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export async function createAdminSession(): Promise<void> {
  const config = configuration();
  if (!config) throw new Error("管理员环境变量尚未配置。");

  const expiresAt = Math.floor(Date.now() / 1000) + sessionLifetimeSeconds;
  const payload = `${expiresAt}.${randomBytes(18).toString("base64url")}`;
  const token = `${payload}.${sign(`${config.username}:${payload}`, config.secret)}`;
  const cookieStore = await cookies();
  cookieStore.set(cookieName, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: sessionLifetimeSeconds,
  });
}

export async function clearAdminSession(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(cookieName, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function hasAdminSession(): Promise<boolean> {
  const config = configuration();
  if (!config) return false;

  const cookieStore = await cookies();
  const token = cookieStore.get(cookieName)?.value;
  if (!token) return false;

  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [expiresAt, nonce, signature] = parts;
  const expiry = Number(expiresAt);
  if (!Number.isSafeInteger(expiry) || expiry <= Math.floor(Date.now() / 1000) || !nonce || !signature) return false;

  const payload = `${expiresAt}.${nonce}`;
  const expected = Buffer.from(sign(`${config.username}:${payload}`, config.secret));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

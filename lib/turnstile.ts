import "server-only";
import { isIP } from "node:net";
import { createHash } from "node:crypto";
import { getDatabase } from "./mysql";
import { getAdminSecurityConfig } from "./admin-security-settings";

export type TurnstileAction = "member_auth" | "admin_login" | "partner_application";

const siteverify = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
// Cloudflare's dummy sitekeys and secrets share this all-zero prefix.
const testKey = /^\dx0{10,}/i;

async function configuration() {
  const { turnstileSiteKey: siteKey, turnstileSecret: secret, turnstileHostname: hostname } = await getAdminSecurityConfig();
  const production = process.env.NODE_ENV === "production";

  if (!siteKey && !secret && !hostname) return "disabled";
  if (!siteKey || !secret || !hostname || siteKey === secret) return null;
  if (hostname.length > 253 || !hostname.split(".").every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) return null;
  if (production && (testKey.test(siteKey) || testKey.test(secret))) return null;
  return { siteKey, secret, hostname };
}

export async function turnstileSiteKey(): Promise<string | null> {
  const config = await configuration();
  return config && config !== "disabled" ? config.siteKey : null;
}

export async function verifyTurnstile(token: unknown, action: TurnstileAction, ip: string): Promise<boolean> {
  const config = await configuration();
  if (config === "disabled") return true;
  if (!config || (action !== "member_auth" && action !== "admin_login" && action !== "partner_application")) return false;
  if (typeof token !== "string" || !token || token.length > 2048 || /\s/.test(token)) return false;

  try {
    const body = new URLSearchParams({ secret: config.secret, response: token });
    if (isIP(ip)) body.set("remoteip", ip);
    const response = await fetch(siteverify, {
      method: "POST", body, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return false;
    const result: { success?: unknown; hostname?: unknown; action?: unknown } | null = await response.json();
    if (result?.success !== true || result.action !== action || typeof result.hostname !== "string" ||
        result.hostname.toLowerCase() !== config.hostname) return false;
    // A second successful Siteverify response must not authorize another request on a different worker.
    const db = getDatabase();
    const now = Date.now();
    await db.prepare("DELETE FROM turnstile_redemptions WHERE expires_at <= ? ORDER BY expires_at LIMIT 64").run(now);
    await db.prepare("INSERT INTO turnstile_redemptions (token_hash, expires_at) VALUES (?, ?)")
      .run(createHash("sha256").update(token).digest(), now + 300_000);
    return true;
  } catch {
    // Neither upstream responses nor transport errors belong in logs or client messages.
    return false;
  }
}

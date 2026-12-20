import "server-only";

import { isIP } from "node:net";
import { fingerprint } from "./field-vault.cjs";
import { getDatabase } from "./mysql";

const windowMs = 15 * 60_000;
const quotaFull = Symbol("registration email quota full");

function network(ip: string): string {
  ip = ip.trim();
  const family = isIP(ip);
  if (!family) return "unknown";

  // Normalize hex, dotted tails and zone IDs. Mapped IPv4 shares its native IPv4 bucket, not ::/64.
  const address = family === 4 ? `::ffff:${ip}` : ip.split("%")[0];
  const host = new URL(`http://[${address}]`).hostname.slice(1, -1);
  if (/^::ffff:[a-f\d]+:[a-f\d]+$/.test(host)) return host;

  const [head, tail] = host.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  return groups.slice(0, 4).join(":");
}

export async function admitEmailSend(ip: string, canonical: string): Promise<boolean> {
  const db = getDatabase();
  const now = Date.now();
  await db.prepare("DELETE FROM member_attempts WHERE expires_at <= ? ORDER BY expires_at LIMIT 128").run(now);
  const reserve = db.prepare(`
    INSERT INTO member_attempts (bucket, attempts, expires_at) VALUES (?, 1, ?)
    ON DUPLICATE KEY UPDATE
      attempts = IF(member_attempts.expires_at <= ?, 1, LEAST(member_attempts.attempts + 1, ?)),
      expires_at = IF(member_attempts.expires_at <= ?, VALUES(expires_at), member_attempts.expires_at)
  `);
  async function take(scope: string, value: string, limit: number, duration = windowMs) {
    const bucket = fingerprint(`registration-email-send:${scope}`, value);
    // FOUND_ROWS is disabled: a capped, unexpired bucket reports zero changes.
    return (await reserve.run(bucket, now + duration, now, limit, now)).changes > 0;
  }

  // Charge attempts independently. Only successful reservations consume the three send quotas.
  if (!await take("ip", network(ip), 10)) return false;
  try {
    return await db.transaction(async () => {
      if (!await take("cooldown", canonical, 1, 60_000)) return false;
      if (!await take("email", canonical, 5) || !await take("global", "all", 100)) throw quotaFull;
      return true;
    });
  } catch (error) {
    if (error === quotaFull) return false;
    throw error;
  }
}

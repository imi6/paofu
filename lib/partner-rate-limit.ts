import "server-only";

import { fingerprint } from "./field-vault.cjs";
import { getDatabase } from "./mysql";

const minuteMs = 60_000;
const dayMs = 86_400_000;
const minuteLimit = 3;
const dayLimit = 10;

export type PartnerSubmitDecision = "ok" | "rate_limited";

/**
 * Per-IP quota for the public partner form: 3 submissions per minute and 10 per day.
 * Unknown IPs are not tracked so a missing proxy header never locks out every visitor.
 */
export async function admitPartnerApplication(ip: string, now = Date.now()): Promise<PartnerSubmitDecision> {
  if (!ip || ip === "unknown") return "ok";
  const db = getDatabase();
  await db.prepare("DELETE FROM partner_application_attempts WHERE expires_at <= ? ORDER BY expires_at LIMIT 128").run(now);
  const reserve = db.prepare(`
    INSERT INTO partner_application_attempts (bucket, attempts, expires_at) VALUES (?, 1, ?)
    ON DUPLICATE KEY UPDATE
      attempts = IF(partner_application_attempts.expires_at <= ?, 1, LEAST(partner_application_attempts.attempts + 1, ?)),
      expires_at = IF(partner_application_attempts.expires_at <= ?, VALUES(expires_at), partner_application_attempts.expires_at)
  `);
  async function take(scope: string, limit: number, duration: number): Promise<boolean> {
    const bucket = fingerprint(`partner-application:${scope}`, ip);
    // FOUND_ROWS is disabled: a capped, unexpired bucket reports zero changes.
    return (await reserve.run(bucket, now + duration, now, limit, now)).changes > 0;
  }
  if (!await take("minute", minuteLimit, minuteMs)) return "rate_limited";
  if (!await take("day", dayLimit, dayMs)) return "rate_limited";
  return "ok";
}

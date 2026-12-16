import "server-only";
import { randomBytes } from "node:crypto";
import { fingerprint, open, seal } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import { securityEvent } from "./security-events";
import { matchTotp, newTotpSecret, totpUri } from "./totp";

const enrollmentMs = 10 * 60_000;
const cooldownMs = 10 * 60_000;
const maxStarts = 5;
const maxFailures = 5;
const recoveryCount = 10;

interface Factor {
  secret_box: Buffer;
  expires_at: number | null;
  enabled_at: number | null;
  last_step: number | null;
  starts: number;
  failures: number;
  retry_at: number;
}

const context = (memberId: string) => JSON.stringify(["member-mfa", memberId]);
const recoveryHash = (memberId: string, code: string) =>
  fingerprint("member-mfa-recovery", JSON.stringify([memberId, code.replaceAll("-", "").toUpperCase()]));
const locked = (row: Factor, now: number) => row.failures >= maxFailures && row.retry_at > now;

// Session issuance must hold the members row lock across this read and its insert.
export async function isMfaEnabled(memberId: string): Promise<boolean> {
  return !!await getDatabase().prepare("SELECT 1 FROM member_mfa WHERE member_id = ? AND enabled_at IS NOT NULL")
    .get(memberId);
}

// The parent row serializes even two first-time requests under READ COMMITTED.
// A rejection is a *result*, not an exception: commit failure counts before reporting it.
async function withFactor<T>(memberId: string, work: (row: Factor | undefined, now: number) => Promise<T | null>) {
  const db = getDatabase();
  const result = await db.transaction(async () => {
    if (!await db.prepare("SELECT 1 FROM members WHERE id = ? FOR UPDATE").get(memberId)) return null;
    const row = await db.prepare("SELECT * FROM member_mfa WHERE member_id = ? FOR UPDATE").get<Factor>(memberId);
    return work(row, Date.now());
  });
  if (result === null) await securityEvent("mfa.reject", memberId);
  return result;
}

async function failed(memberId: string, row: Factor, now: number) {
  const failures = row.retry_at > now ? row.failures + 1 : 1;
  await getDatabase().prepare("UPDATE member_mfa SET failures = ?, retry_at = ? WHERE member_id = ?")
    .run(failures, now + cooldownMs, memberId);
  return null;
}

function matchStep(memberId: string, row: Factor, code: string, now: number) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return null;
  const secret = open(row.secret_box, context(memberId));
  try {
    const step = matchTotp(secret.toString("utf8"), code, now);
    return step !== null && (row.last_step === null || step > row.last_step) ? step : null;
  } finally {
    secret.fill(0);
  }
}

async function revokeAccess(memberId: string) {
  const db = getDatabase();
  await db.prepare("DELETE FROM member_mfa_challenges WHERE member_id = ?").run(memberId);
  await db.prepare("DELETE FROM member_sessions WHERE member_id = ?").run(memberId);
  // A Telegram login may already be confirmed but not yet exchanged for a session.
  const member = await db.prepare(`SELECT COALESCE(m.telegram_id, l.telegram_id) AS telegram_id
    FROM members m LEFT JOIN member_telegram_links l ON l.member_id = m.id WHERE m.id = ?`)
    .get<{ telegram_id: string | null }>(memberId);
  if (!member?.telegram_id) return;
  // Telegram polling can already hold a challenge while waiting for this member.
  // Locate without locking the table scan, then fail the whole transition on a
  // busy matching PK instead of waiting in the reverse lock order or skipping it.
  const challenges = await db.prepare(`SELECT browser_hash FROM member_telegram_challenges
    WHERE telegram_id = ?`).all<{ browser_hash: string }>(member.telegram_id);
  for (const { browser_hash } of challenges) {
    const current = await db.prepare(`SELECT 1 FROM member_telegram_challenges
      WHERE browser_hash = ? AND telegram_id = ? FOR UPDATE NOWAIT`).get(browser_hash, member.telegram_id);
    if (current) await db.prepare("DELETE FROM member_telegram_challenges WHERE browser_hash = ?").run(browser_hash);
  }
}

export async function beginEnrollment(memberId: string): Promise<{ secret: string; uri: string; expiresAt: number }> {
  const enrollment = await withFactor(memberId, async (row, now) => {
    if (row && (row.enabled_at !== null || locked(row, now))) return null;
    const starts = row?.expires_at && row.expires_at > now ? row.starts + 1 : 1;
    if (starts > maxStarts) return null;
    const secret = newTotpSecret();
    const expiresAt = now + enrollmentMs;
    // Replacing a pending secret must never reset failures or an existing cooldown.
    await getDatabase().prepare(`INSERT INTO member_mfa (member_id, secret_box, expires_at, starts)
      VALUES (?, ?, ?, ?) AS incoming ON DUPLICATE KEY UPDATE
      secret_box = incoming.secret_box, expires_at = incoming.expires_at, starts = incoming.starts`)
      .run(memberId, seal(secret, context(memberId)), expiresAt, starts);
    return { secret, uri: totpUri(secret, memberId), expiresAt };
  });
  if (!enrollment) throw new Error("MFA_REJECTED");
  return enrollment;
}

export async function confirmEnrollment(memberId: string, code: string): Promise<string[]> {
  const recoveryCodes = await withFactor(memberId, async (row, now) => {
    if (!row || row.expires_at === null || row.expires_at <= now || locked(row, now)) return null;
    const step = matchStep(memberId, row, code, now);
    if (step === null) return failed(memberId, row, now);
    const db = getDatabase();
    await db.prepare(`UPDATE member_mfa SET enabled_at = ?, expires_at = NULL, last_step = ?,
      failures = 0, retry_at = 0, starts = 0 WHERE member_id = ?`).run(now, step, memberId);
    const codes = Array.from({ length: recoveryCount }, () =>
      randomBytes(10).toString("hex").toUpperCase().match(/.{4}/g)!.join("-"));
    const values = codes.map(() => "(?, ?)").join(", ");
    await db.prepare(`INSERT INTO member_mfa_recovery (member_id, code_hash) VALUES ${values}`)
      .run(...codes.flatMap((value) => [memberId, recoveryHash(memberId, value)]));
    await revokeAccess(memberId);
    return codes;
  });
  if (!recoveryCodes) throw new Error("MFA_REJECTED");
  await securityEvent("mfa.enabled", memberId);
  return recoveryCodes;
}

async function consume(memberId: string, code: string, action: "verify" | "disable"): Promise<boolean> {
  const result = await withFactor(memberId, async (row, now) => {
    if (!row || row.enabled_at === null || locked(row, now)) return null;
    const db = getDatabase();
    const step = matchStep(memberId, row, code, now);
    if (step === null) {
      if (typeof code !== "string" || !/^[0-9a-f]{4}(?:-?[0-9a-f]{4}){4}$/i.test(code)) return failed(memberId, row, now);
      const used = await db.prepare("DELETE FROM member_mfa_recovery WHERE member_id = ? AND code_hash = ?")
        .run(memberId, recoveryHash(memberId, code));
      if (used.changes !== 1) return failed(memberId, row, now);
    }
    if (action === "disable") {
      await db.prepare("DELETE FROM member_mfa WHERE member_id = ?").run(memberId);
      await revokeAccess(memberId);
    } else {
      await db.prepare("UPDATE member_mfa SET last_step = ?, failures = 0, retry_at = 0 WHERE member_id = ?")
        .run(step ?? row.last_step, memberId);
    }
    return step === null ? "recovery" : "totp";
  });
  if (!result) return false;
  if (result === "recovery") await securityEvent("mfa.recovery", memberId);
  await securityEvent(action === "disable" ? "mfa.disabled" : "mfa.ok", memberId);
  return true;
}

export async function disableMfa(memberId: string, code: string): Promise<void> {
  if (!await consume(memberId, code, "disable")) throw new Error("MFA_REJECTED");
}

// Login callers inside a transaction must return (not throw) on false so the attempt commits.
export async function verifyMemberFactor(memberId: string, code: string): Promise<boolean> {
  return consume(memberId, code, "verify");
}

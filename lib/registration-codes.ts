import "server-only";

import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { fingerprint } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import { sendRegistrationCode } from "./registration-mail";
import type { EmailIdentity } from "./registration-types";

const lifetimeMs = 10 * 60_000;
const maxAttempts = 5;
type CodeRow = { ref_hash: string; code_hash: string; attempts: number; expires_at: number };

function hashRef(address: string, ref: string) {
  return fingerprint("member-email-ref", JSON.stringify([address, ref]));
}

function hashCode(address: string, ref: string, code: string) {
  return fingerprint("member-email-code", JSON.stringify([address, ref, code]));
}

function matches(saved: string, expected: string) {
  const a = Buffer.from(saved);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function revoke(emailHash: string, refHash: string) {
  const result = await getDatabase().prepare("DELETE FROM member_email_codes WHERE email_hash = ? AND ref_hash = ?")
    .run(emailHash, refHash);
  return result.changes === 1;
}

export async function issueEmailCode(
  email: EmailIdentity,
  deliver: (address: string, code: string) => Promise<void>,
): Promise<string> {
  const db = getDatabase();
  if (db.inTransaction) throw new Error("Registration mail must be sent outside a transaction");

  const { address } = email;
  const emailHash = fingerprint("member-email", email.canonical);
  const ref = randomBytes(32).toString("base64url");
  const refHash = hashRef(address, ref);
  const code = randomInt(1_000_000).toString().padStart(6, "0");
  await db.prepare("DELETE FROM member_email_codes WHERE expires_at <= ? ORDER BY expires_at LIMIT 128").run(Date.now());
  // The upsert commits before SMTP. A late delivery failure must not revoke a resend.
  await db.prepare(`
    INSERT INTO member_email_codes (email_hash, ref_hash, code_hash, attempts, expires_at)
    VALUES (?, ?, ?, 0, ?)
    ON DUPLICATE KEY UPDATE ref_hash = VALUES(ref_hash), code_hash = VALUES(code_hash),
      attempts = 0, expires_at = VALUES(expires_at)
  `).run(emailHash, refHash, hashCode(address, ref, code), Date.now() + lifetimeMs);
  try {
    await deliver(address, code);
  } catch (error) {
    await revoke(emailHash, refHash);
    throw error;
  }
  return ref;
}

export function issueRegistrationCode(email: EmailIdentity): Promise<string> {
  return issueEmailCode(email, sendRegistrationCode);
}

// The caller commits failed attempts or consumes the code atomically with registration.
export async function consumeRegistrationCode(email: EmailIdentity, ref: string, code: string): Promise<boolean> {
  const db = getDatabase();
  if (!db.inTransaction || typeof ref !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(ref)) return false;

  const emailHash = fingerprint("member-email", email.canonical);
  const refHash = hashRef(email.address, ref);
  const row = await db.prepare(`
    SELECT ref_hash, code_hash, attempts, expires_at FROM member_email_codes WHERE email_hash = ? FOR UPDATE
  `).get<CodeRow>(emailHash);
  if (!row || !matches(row.ref_hash, refHash)) return false;
  if (row.expires_at <= Date.now() || row.attempts >= maxAttempts) {
    await revoke(emailHash, refHash);
    return false;
  }
  if (typeof code === "string" && /^\d{6}$/.test(code) && matches(row.code_hash, hashCode(email.address, ref, code))) {
    return revoke(emailHash, refHash);
  }
  if (row.attempts + 1 >= maxAttempts) {
    await revoke(emailHash, refHash);
  } else {
    await db.prepare("UPDATE member_email_codes SET attempts = attempts + 1 WHERE email_hash = ? AND ref_hash = ?")
      .run(emailHash, refHash);
  }
  return false;
}

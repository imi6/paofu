import "server-only";

import { DataValidationError } from "./db";
import { fingerprint, open, seal } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import type { EmailIdentity } from "./registration-types";

type EmailView = { masked: string; verified: boolean };
type EmailRow = {
  member_id: string;
  email_hash: string;
  email_cipher: Buffer;
  verified_at: number | null;
};

const context = (memberId: string, hash: string) => JSON.stringify(["member-email", memberId, hash]);

export function emailHash(email: EmailIdentity): string {
  return fingerprint("member-email", email.canonical);
}

export async function attachMemberEmail(memberId: string, email: EmailIdentity, verified: boolean): Promise<void> {
  const db = getDatabase();
  if (!db.inTransaction) throw new Error("Member email attachment requires a transaction");
  const hash = emailHash(email);
  const cipher = seal(email.address, context(memberId, hash));
  try {
    await db.prepare(`INSERT INTO member_emails (member_id, email_hash, email_cipher, verified_at)
      VALUES (?, ?, ?, ?)`)
      .run(memberId, hash, cipher, verified ? Date.now() : null);
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "ER_DUP_ENTRY") {
      throw new DataValidationError("该邮箱已被使用，请直接登录。");
    }
    throw error;
  }
}

export async function emailRegistered(email: EmailIdentity): Promise<boolean> {
  return !!await getDatabase().prepare("SELECT 1 FROM member_emails WHERE email_hash = ?").get(emailHash(email));
}

function maskedAddress(row: EmailRow): string {
  const bytes = open(row.email_cipher, context(row.member_id, row.email_hash));
  try {
    const address = bytes.toString("utf8");
    const at = address.lastIndexOf("@");
    if (at < 1 || at === address.length - 1) return "***";
    const [first, second] = address.slice(0, at);
    const masked = `${second ? first : ""}***${address.slice(at)}`;
    return masked === address ? "***" : masked;
  } finally {
    bytes.fill(0);
  }
}

export async function memberEmailViews(ids: string[]): Promise<Map<string, EmailView>> {
  const views = new Map<string, EmailView>();
  const unique = [...new Set(ids)];
  const batchSize = 1000;
  for (let i = 0; i < unique.length; i += batchSize) {
    const batch = unique.slice(i, i + batchSize);
    const rows = await getDatabase().prepare(`SELECT member_id, email_hash, email_cipher, verified_at
      FROM member_emails WHERE member_id IN (${batch.map(() => "?").join(",")})`)
      .all<EmailRow>(...batch);
    for (const row of rows) {
      views.set(row.member_id, { masked: maskedAddress(row), verified: row.verified_at !== null });
    }
  }
  return views;
}

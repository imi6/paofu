import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { DataValidationError } from "./db";
import { fingerprint } from "./field-vault.cjs";
import { parseEmail } from "./email-policy";
import { emailHash } from "./member-email";
import { passwordKey } from "./members";
import { getDatabase } from "./mysql";
import { consumeRegistrationCode, issueEmailCode } from "./registration-codes";
import { registrationMailReady, sendPasswordResetCode } from "./registration-mail";
import { admitEmailSend } from "./registration-rate";

const invalidCode = "邮箱验证码无效或已过期，请重新获取。";

async function localMemberByEmail(email: ReturnType<typeof parseEmail>): Promise<{ id: string; localLogin: string } | null> {
  const row = await getDatabase().prepare(`SELECT m.id, m.local_login AS localLogin
    FROM member_emails e JOIN members m ON m.id = e.member_id WHERE e.email_hash = ?`)
    .get<{ id: string; localLogin: string | null }>(emailHash(email));
  return row?.localLogin ? { id: row.id, localLogin: row.localLogin } : null;
}

export async function requestPasswordResetCode(rawEmail: string, ip: string) {
  const email = parseEmail(rawEmail);
  if (!registrationMailReady()) return { error: "邮箱验证暂不可用，请稍后再试。", status: 503 };
  if (!await admitEmailSend(ip, email.canonical)) {
    return { error: "验证码发送过于频繁，请稍后再试。", status: 429 };
  }
  const member = await localMemberByEmail(email);
  if (!member) {
    // Same response shape for unknown addresses to avoid revealing which emails are registered.
    return { state: "emailSent" as const, emailRef: randomBytes(32).toString("base64url"), retryAfter: 60 };
  }
  const emailRef = await issueEmailCode(email, sendPasswordResetCode);
  return { state: "emailSent" as const, emailRef, retryAfter: 60 };
}

export async function resetPasswordWithCode(rawEmail: string, ref: string, code: string, password: string): Promise<void> {
  const email = parseEmail(rawEmail);
  const length = typeof password === "string" ? Array.from(password).length : 0;
  if (typeof password !== "string" || length < 15 || length > 128 || !password.trim()) {
    throw new DataValidationError("请使用 15–128 位本站专用新密码。");
  }
  const member = await localMemberByEmail(email);
  if (!member) throw new DataValidationError(invalidCode);
  const db = getDatabase();
  const salt = randomBytes(16).toString("hex");
  const key = await passwordKey(password, salt);
  const protectedHash = "p1:" + fingerprint("password", JSON.stringify([member.id, salt, key.toString("hex")]));
  try {
    await db.transaction(async () => {
      const locked = await db.prepare("SELECT id, local_login AS localLogin FROM members WHERE id = ? FOR UPDATE")
        .get<{ id: string; localLogin: string | null }>(member.id);
      if (!locked?.localLogin) throw new DataValidationError(invalidCode);
      if (!await consumeRegistrationCode(email, ref, code)) throw new DataValidationError(invalidCode);
      await db.prepare("UPDATE members SET password_salt = ?, password_hash = ? WHERE id = ?")
        .run(salt, protectedHash, member.id);
      await db.prepare("DELETE FROM member_sessions WHERE member_id = ?").run(member.id);
      await db.prepare("DELETE FROM member_mfa_challenges WHERE member_id = ?").run(member.id);
      const loginHash = createHash("sha256").update(`login:name:${locked.localLogin}`).digest("hex");
      await db.prepare("DELETE FROM member_attempts WHERE bucket = ?").run(loginHash);
    });
  } catch (error) {
    if (error instanceof DataValidationError) throw error;
    throw new DataValidationError(invalidCode);
  }
}

import "server-only";
import { getAdminSecurityConfig } from "./admin-security-settings";
import { fingerprint } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import { matchTotp } from "./totp";

// Admin sign-in stores replay state under "admin-totp". Privileged actions keep
// their own counter so login and actions never share a last_step row.
const loginFactorContext = "admin-totp";
const actionFactorContext = "admin-totp-action";

// Callers must have already authenticated the admin session. Returns false for
// any verification failure (unconfigured, malformed, expired, reused step).
export async function verifyAdminActionTotp(code: unknown, nowMs = Date.now()): Promise<boolean> {
  const trimmed = typeof code === "string" ? code.trim() : "";
  if (!/^\d{6}$/.test(trimmed)) return false;
  const { adminTotpSecret } = await getAdminSecurityConfig();
  if (!adminTotpSecret) return false;
  const step = matchTotp(adminTotpSecret, trimmed, nowMs);
  if (step === null) return false;

  const db = getDatabase();
  const actionFactor = fingerprint(actionFactorContext, adminTotpSecret);
  const loginFactor = fingerprint(loginFactorContext, adminTotpSecret);
  return db.transaction(async () => {
    // Never accept a step that an admin sign-in already consumed.
    const login = await db.prepare("SELECT last_step FROM admin_totp_steps WHERE factor_hash = ?")
      .get<{ last_step: number | string }>(loginFactor);
    if (login && step <= Number(login.last_step)) return false;
    // With FOUND_ROWS disabled, a repeated or older step changes no rows, even across workers.
    const { changes } = await db.prepare(`
      INSERT INTO admin_totp_steps (factor_hash, last_step) VALUES (?, ?)
      ON DUPLICATE KEY UPDATE last_step = GREATEST(last_step, ?)
    `).run(actionFactor, step, step);
    return changes > 0;
  });
}

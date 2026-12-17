import "server-only";
import { getDatabase } from "./mysql";
import { open, seal } from "./field-vault.cjs";
import { matchTotp } from "./totp";

const totpContext = "admin-security:totp";
const turnstileContext = "admin-security:turnstile";
const validTotp = /^[A-Z2-7]{32}$/;
const validHostname = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/;

type SecurityRow = {
  turnstile_site_key: string;
  turnstile_hostname: string;
  turnstile_secret_box: Buffer | null;
  admin_totp_secret_box: Buffer | null;
};

export type AdminSecurityConfig = {
  turnstileSiteKey: string;
  turnstileHostname: string;
  turnstileSecret: string;
  adminTotpSecret: string;
};

export type AdminSecuritySummary = {
  turnstileSiteKey: string;
  turnstileHostname: string;
  turnstileConfigured: boolean;
  adminTotpConfigured: boolean;
};

export class AdminSecurityValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminSecurityValidationError";
  }
}

function decrypt(box: Buffer | null, context: string): string {
  if (!box) return "";
  const value = open(box, context);
  try { return value.toString("utf8"); }
  finally { value.fill(0); }
}

async function readRow(lock = false): Promise<SecurityRow | null> {
  return (await getDatabase().prepare(`SELECT turnstile_site_key, turnstile_hostname,
    turnstile_secret_box, admin_totp_secret_box FROM admin_security_settings WHERE id=1${lock ? " FOR UPDATE" : ""}`)
    .get<SecurityRow>()) ?? null;
}

export async function getAdminSecurityConfig(): Promise<AdminSecurityConfig> {
  const row = await readRow();
  if (!row) return { turnstileSiteKey: "", turnstileHostname: "", turnstileSecret: "", adminTotpSecret: "" };
  return {
    turnstileSiteKey: String(row.turnstile_site_key),
    turnstileHostname: String(row.turnstile_hostname),
    turnstileSecret: decrypt(row.turnstile_secret_box, turnstileContext),
    adminTotpSecret: decrypt(row.admin_totp_secret_box, totpContext),
  };
}

export async function getAdminSecuritySummary(): Promise<AdminSecuritySummary> {
  const config = await getAdminSecurityConfig();
  return {
    turnstileSiteKey: config.turnstileSiteKey,
    turnstileHostname: config.turnstileHostname,
    turnstileConfigured: Boolean(config.turnstileSiteKey && config.turnstileSecret && config.turnstileHostname),
    adminTotpConfigured: Boolean(config.adminTotpSecret),
  };
}

export async function saveAdminSecurityConfig(input: {
  turnstileSiteKey: string;
  turnstileSecret: string;
  turnstileHostname: string;
  adminTotpSecret: string;
  adminTotpCode: string;
  currentAdminTotpCode: string;
  disableTurnstile: boolean;
}): Promise<{ adminTotpChanged: boolean }> {
  const siteKey = input.turnstileSiteKey.trim();
  const hostname = input.turnstileHostname.trim().toLowerCase();
  const suppliedTurnstileSecret = input.turnstileSecret.trim();
  const suppliedTotpSecret = input.adminTotpSecret.trim().toUpperCase();
  const code = input.adminTotpCode.trim();
  const currentCode = input.currentAdminTotpCode.trim();

  if (siteKey.length > 255 || /[\r\n\0]/.test(siteKey)) throw new AdminSecurityValidationError("Cloudflare Site Key 格式无效。");
  if (hostname.length > 253 || (hostname && !validHostname.test(hostname))) throw new AdminSecurityValidationError("Turnstile 域名格式无效。");
  if (suppliedTurnstileSecret.length > 255 || /[\r\n\0]/.test(suppliedTurnstileSecret)) throw new AdminSecurityValidationError("Cloudflare Secret Key 格式无效。");
  if (suppliedTotpSecret && !validTotp.test(suppliedTotpSecret)) throw new AdminSecurityValidationError("管理员验证器密钥必须是 32 位 Base32 字符。");

  const db = getDatabase();
  let adminTotpChanged = false;
  await db.transaction(async () => {
    await db.prepare(`INSERT INTO admin_security_settings
      (id, turnstile_site_key, turnstile_hostname, turnstile_secret_box, admin_totp_secret_box, updated_at)
      VALUES (1, '', '', NULL, NULL, ?) ON DUPLICATE KEY UPDATE id=id`).run(new Date().toISOString());
    const row = await readRow(true);
    if (!row) throw new Error("Security settings unavailable");
    const currentTurnstileSecret = decrypt(row.turnstile_secret_box, turnstileContext);
    const currentTotpSecret = decrypt(row.admin_totp_secret_box, totpContext);

    let nextSiteKey = siteKey;
    let nextHostname = hostname;
    let nextTurnstileSecret = suppliedTurnstileSecret || currentTurnstileSecret;
    if (input.disableTurnstile) {
      nextSiteKey = "";
      nextHostname = "";
      nextTurnstileSecret = "";
    } else if (nextSiteKey || nextHostname || nextTurnstileSecret) {
      if (!nextSiteKey || !nextHostname || !nextTurnstileSecret) {
        throw new AdminSecurityValidationError("启用 Turnstile 时，Site Key、Secret Key 和域名都要填写。");
      }
      if (nextSiteKey === nextTurnstileSecret) throw new AdminSecurityValidationError("Site Key 和 Secret Key 不能相同。");
    }

    let nextTotpSecret = currentTotpSecret;
    if (suppliedTotpSecret && suppliedTotpSecret !== currentTotpSecret) {
      if (currentTotpSecret && matchTotp(currentTotpSecret, currentCode) === null) {
        throw new AdminSecurityValidationError("当前验证器动态码无效，请确认后重试。");
      }
      if (matchTotp(suppliedTotpSecret, code) === null) {
        throw new AdminSecurityValidationError("验证器动态码无效，请确认密钥已导入验证器后重试。");
      }
      nextTotpSecret = suppliedTotpSecret;
      adminTotpChanged = true;
    } else if (suppliedTotpSecret && suppliedTotpSecret === currentTotpSecret) {
      nextTotpSecret = currentTotpSecret;
    }

    await db.prepare(`UPDATE admin_security_settings SET turnstile_site_key=?, turnstile_hostname=?,
      turnstile_secret_box=?, admin_totp_secret_box=?, updated_at=? WHERE id=1`)
      .run(nextSiteKey, nextHostname,
        nextTurnstileSecret ? seal(nextTurnstileSecret, turnstileContext) : null,
        nextTotpSecret ? seal(nextTotpSecret, totpContext) : null,
        new Date().toISOString());
  });
  return { adminTotpChanged };
}

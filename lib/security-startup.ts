import "server-only";
import { activeKeyId, assertBinding, createBinding } from "./field-vault.cjs";
import { getDatabase } from "./mysql";

export async function checkSecurity() {
  activeKeyId();
  const db = getDatabase();
  // 使用 Node 校验密文标记，避免依赖 MySQL 5.7 与 8.x 不同的正则实现。
  const hasSettlementProfile = await db.prepare("SELECT 1 FROM settlement_profiles LIMIT 1").get();
  const passwordRows = await db.prepare(
    "SELECT password_hash AS value FROM members WHERE password_hash IS NOT NULL",
  ).all<{ value: string }>();
  const receiptRows = await db.prepare(`
    SELECT b.receipt AS receipt, v.bill_id AS vaultBillId
    FROM billing_records b LEFT JOIN billing_receipt_vault v ON v.bill_id = b.id
    WHERE b.receipt IS NOT NULL
  `).all<{ receipt: string; vaultBillId: string | null }>();
  const legacy = Boolean(hasSettlementProfile) ||
    passwordRows.some(row => !/^p1:[0-9a-f]{64}$/.test(String(row.value))) ||
    receiptRows.some(row => !row.vaultBillId || !/^br1:[0-9a-f]{64}$/.test(String(row.receipt)));
  if (legacy) throw new Error("Legacy sensitive data detected. Stop writers and run db:protect before starting the site.");
  const protectedRows = async () => {
    for (const table of [
      "settlement_vault", "usage_meters", "member_mfa", "member_mfa_recovery",
      "admin_totp_steps", "billing_receipt_vault",
    ]) {
      if (await db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get()) return true;
    }
    if (await db.prepare(`SELECT 1 FROM admin_security_settings
      WHERE turnstile_secret_box IS NOT NULL OR admin_totp_secret_box IS NOT NULL LIMIT 1`).get()) return true;
    if (await db.prepare(`SELECT 1 FROM runtime_settings WHERE telegram_webhook_secret_box IS NOT NULL
      OR telegram_notify_token_box IS NOT NULL OR agentdata_supplier_token_box IS NOT NULL LIMIT 1`).get()) return true;
    return Boolean(await db.prepare(
      "SELECT 1 FROM members WHERE password_hash IS NOT NULL LIMIT 1",
    ).get());
  };
  await db.transaction(async () => {
    const read = db.prepare("SELECT probe FROM field_vault_binding WHERE id=1 FOR UPDATE");
    let row = await read.get<{ probe: Buffer }>();
    if (!row) {
      if (await protectedRows()) throw new Error("Restore the original FIELD_ENCRYPTION_KEY before starting the site.");
      await db.prepare(`INSERT INTO field_vault_binding (id, probe) VALUES (1, ?)
        ON DUPLICATE KEY UPDATE id=id`).run(createBinding());
      row = await read.get<{ probe: Buffer }>();
    }
    if (!row) throw new Error("Cannot initialize field encryption key binding");
    try {
      assertBinding(row.probe);
    } catch {
      if (await protectedRows()) {
        throw new Error("Database data is encrypted with a different FIELD_ENCRYPTION_KEY. Restore the original key before starting the site.");
      }
      const probe = createBinding();
      await db.prepare("UPDATE field_vault_binding SET probe=? WHERE id=1").run(probe);
    }
  });
}

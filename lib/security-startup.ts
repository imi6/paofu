import "server-only";
import { activeKeyId, assertBinding, createBinding } from "./field-vault.cjs";
import { getDatabase } from "./mysql";

export async function checkSecurity() {
  activeKeyId();
  const db = getDatabase();
  const legacy = await db.prepare(`SELECT 1 WHERE
    EXISTS(SELECT 1 FROM settlement_profiles) OR
    EXISTS(SELECT 1 FROM members WHERE password_hash IS NOT NULL AND NOT (
      CHAR_LENGTH(password_hash) = 67 AND password_hash REGEXP '^p1:[0-9a-f]+$')) OR
    EXISTS(SELECT 1 FROM billing_records b LEFT JOIN billing_receipt_vault v ON v.bill_id=b.id
           WHERE b.receipt IS NOT NULL AND (v.bill_id IS NULL OR NOT (
             CHAR_LENGTH(b.receipt) = 68 AND b.receipt REGEXP '^br1:[0-9a-f]+$'))`).get();
  if (legacy) throw new Error("Legacy sensitive data detected. Stop writers and run db:protect before starting the site.");
  const protectedRows = async () => db.prepare(`SELECT 1 WHERE
    EXISTS(SELECT 1 FROM settlement_vault) OR
    EXISTS(SELECT 1 FROM usage_meters) OR
    EXISTS(SELECT 1 FROM member_mfa) OR
    EXISTS(SELECT 1 FROM member_mfa_recovery) OR
    EXISTS(SELECT 1 FROM admin_totp_steps) OR
    EXISTS(SELECT 1 FROM billing_receipt_vault) OR
    EXISTS(SELECT 1 FROM admin_security_settings WHERE turnstile_secret_box IS NOT NULL OR admin_totp_secret_box IS NOT NULL) OR
    EXISTS(SELECT 1 FROM members WHERE password_hash IS NOT NULL)`).get();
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

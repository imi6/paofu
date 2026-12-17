import "server-only";
import { activeKeyId, assertBinding, createBinding } from "./field-vault.cjs";
import { getDatabase } from "./mysql";

export async function checkSecurity() {
  activeKeyId();
  const db = getDatabase();
  const legacy = await db.prepare(`SELECT 1 WHERE
    EXISTS(SELECT 1 FROM settlement_profiles) OR
    EXISTS(SELECT 1 FROM members WHERE password_hash IS NOT NULL AND password_hash NOT REGEXP '^p1:[0-9a-f]{64}$') OR
    EXISTS(SELECT 1 FROM billing_records b LEFT JOIN billing_receipt_vault v ON v.bill_id=b.id
           WHERE b.receipt IS NOT NULL AND (v.bill_id IS NULL OR b.receipt NOT REGEXP '^br1:[0-9a-f]{64}$'))`).get();
  if (legacy) throw new Error("Legacy sensitive data detected. Stop writers and run db:protect before starting the site.");
  await db.transaction(async () => {
    const read = db.prepare("SELECT probe FROM field_vault_binding WHERE id=1 FOR UPDATE");
    let row = await read.get<{ probe: Buffer }>();
    if (!row) {
      const protectedRows = await db.prepare(`SELECT 1 WHERE EXISTS(SELECT 1 FROM settlement_vault) OR
        EXISTS(SELECT 1 FROM usage_meters) OR
        EXISTS(SELECT 1 FROM member_mfa) OR EXISTS(SELECT 1 FROM billing_receipt_vault) OR
        EXISTS(SELECT 1 FROM members WHERE password_hash IS NOT NULL)`).get();
      if (protectedRows) throw new Error("Restore the missing keyring binding before starting the site.");
      await db.prepare(`INSERT INTO field_vault_binding (id, probe) VALUES (1, ?)
        ON DUPLICATE KEY UPDATE id=id`).run(createBinding());
      row = await read.get<{ probe: Buffer }>();
    }
    if (!row) throw new Error("Cannot initialize keyring binding");
    assertBinding(row.probe);
  });
}

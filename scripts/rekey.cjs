'use strict';
// Maintenance window only: stop all writers, preserve both keyrings and the pre-rotation backup.
const { createConnection } = require('mysql2/promise');
const { connectionOptions, schemaVersion } = require('../lib/mysql-config.cjs');
const { open, seal, envelopeKeyId, activeKeyId, assertBinding, createBinding, fingerprint } = require('../lib/field-vault.cjs');

const targets = [
  {
    table: 'usage_meters', key: 'id', select: 'SELECT id, account_box FROM usage_meters',
    fields: ['account_box'], context: r => ['usage-account', r.id],
  },
  {
    table: 'settlement_vault', key: 'member_id',
    select: 'SELECT member_id, details_box, alipay_box, wechat_box FROM settlement_vault',
    fields: ['details_box', 'alipay_box', 'wechat_box'],
    context: (r, col) => ['settlement', r.member_id, col.slice(0, -4)],
  },
  {
    table: 'member_mfa', key: 'member_id', select: 'SELECT member_id, secret_box FROM member_mfa',
    fields: ['secret_box'], context: r => ['member-mfa', r.member_id],
  },
  {
    table: 'billing_receipt_vault', key: 'bill_id',
    select: 'SELECT v.bill_id, v.receipt_box, b.member_id, b.receipt FROM billing_receipt_vault v JOIN billing_records b ON b.id=v.bill_id',
    fields: ['receipt_box'], context: r => ['billing', r.member_id, r.bill_id, 'receipt'],
  },
];

async function rekey({ apply = false } = {}) {
  if (typeof apply !== 'boolean') throw new TypeError('Invalid apply option');
  const active = activeKeyId();
  const conn = await createConnection(connectionOptions(process.env));
  const counts = { checked: 0, rotate: 0 };
  try {
    await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await conn.query(apply ? 'START TRANSACTION' : 'START TRANSACTION READ ONLY');
    const [[schema]] = await conn.query('SELECT COUNT(*) AS n, MAX(version) AS version FROM schema_migrations');
    if (schema.n !== schemaVersion || schema.version !== schemaVersion) throw new Error('Schema mismatch');
    const lock = apply ? ' FOR UPDATE' : '';
    const [[binding]] = await conn.query('SELECT probe FROM field_vault_binding WHERE id=1' + lock);
    if (!binding) throw new Error('Database is not bound to a keyring');
    assertBinding(binding.probe, true);
    const [legacy] = await conn.query(`SELECT 1 WHERE EXISTS(SELECT 1 FROM settlement_profiles) OR
      EXISTS(SELECT 1 FROM members WHERE password_hash IS NOT NULL AND password_hash NOT REGEXP '^p1:[0-9a-f]{64}$') OR
      EXISTS(SELECT 1 FROM billing_records b LEFT JOIN billing_receipt_vault v ON v.bill_id=b.id
             WHERE b.receipt IS NOT NULL AND v.bill_id IS NULL)`);
    if (legacy.length) throw new Error('Pending data protection');
    for (const { table, key, select, fields, context } of targets) {
      let after;
      while (true) {
        const filter = after === undefined ? '' : ` WHERE ${key} > ?`;
        const [rows] = await conn.execute(`${select}${filter} ORDER BY ${key} LIMIT 8${lock}`, after === undefined ? [] : [after]);
        if (!rows.length) break;
        for (const row of rows) {
          after = row[key];
          for (const field of fields) {
            const box = row[field];
            if (box === null) continue;
            const aad = JSON.stringify(context(row, field));
            const bytes = open(box, aad);
            try {
              if (field === 'receipt_box' && row.receipt !== 'br1:' + fingerprint('receipt', bytes.toString('utf8'))) {
                throw new Error('Receipt index mismatch');
              }
              counts.checked++;
              if (envelopeKeyId(box) === active) continue;
              counts.rotate++;
              if (!apply) continue;
              const next = seal(bytes, aad);
              const check = open(next, aad);
              try { if (!check.equals(bytes)) throw new Error('Re-encryption mismatch'); }
              finally { check.fill(0); }
              // Identifiers are exclusively from the fixed targets above, never CLI or database input.
              const [result] = await conn.execute(`UPDATE ${table} SET ${field}=? WHERE ${key}=?`, [next, after]);
              if (result.affectedRows !== 1 || result.warningStatus) throw new Error('Rotation update failed');
            } finally { bytes.fill(0); }
          }
        }
      }
    }
    if (apply) {
      if (envelopeKeyId(binding.probe) !== active) {
        const next = createBinding();
        assertBinding(next);
        const [result] = await conn.execute('UPDATE field_vault_binding SET probe=? WHERE id=1', [next]);
        if (result.affectedRows !== 1 || result.warningStatus) throw new Error('Binding update failed');
      }
      await conn.commit();
    } else await conn.rollback();
    return counts;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally { await conn.end(); }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--apply')) {
    console.log('npm run db:rekey [-- --apply]');
    if (args.length !== 1 || args[0] !== '--help') process.exitCode = 1;
  } else {
    const apply = args.length === 1;
    rekey({ apply }).then(({ checked, rotate }) => {
      console.log(`${apply ? '已提交' : '只读预检，未写入'}：验证 ${checked} 个字段，${apply ? '已' : '需'}轮换 ${rotate} 个。`);
    }).catch(() => {
      console.error('轮换未完成，请保持停写并核对数据库版本、密钥环、密文和事务状态。');
      process.exitCode = 1;
    });
  }
}
module.exports = { rekey };

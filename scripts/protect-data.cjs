'use strict';
// Node.js / MySQL 8.4. Run offline after the schema migrations, before resuming writers.
const { connectionOptions, schemaVersion } = require('../lib/mysql-config.cjs');

const usage = 'node scripts/protect-data.cjs [--apply]';
const revoke = ['member_sessions', 'admin_sessions', 'member_telegram_challenges', 'member_mfa_challenges'];
class ProtectionError extends Error {}

// Shared by the v8 upgrade and the SQLite importer. Never return a plaintext fallback.
function protectPassword({ id, password_salt: salt, password_hash: hash }) {
  if (typeof salt !== 'string' || !salt || typeof hash !== 'string' || !/^[0-9a-f]{128}$/i.test(hash)) {
    throw new ProtectionError('旧会员 scrypt 摘要或盐无效');
  }
  // The old login decoded hex as bytes; the new login emits lowercase hex.
  const { fingerprint } = require('../lib/field-vault.cjs');
  return 'p1:' + fingerprint('password', JSON.stringify([id, salt, hash.toLowerCase()]));
}

function checkedBox(value, context) {
  const { seal, open } = require('../lib/field-vault.cjs');
  const box = seal(value, context);
  if (box.length > 0xffffff) throw new ProtectionError('密文超过 MEDIUMBLOB 上限');
  if (!open(box, context).equals(Buffer.from(value))) throw new ProtectionError('密文回读核对失败');
  return box;
}

function protectSettlement(row) {
  const { member_id, revision, binance_uid: binanceUid, bsc_address: bscAddress, tron_address: tronAddress } = row;
  const box = (field, value) => value === null ? null : checkedBox(value, JSON.stringify(['settlement', member_id, field]));
  return {
    member_id, revision,
    details_box: box('details', JSON.stringify({ binanceUid, bscAddress, tronAddress })),
    alipay_box: box('alipay', row.alipay), wechat_box: box('wechat', row.wechat),
  };
}

const receiptContext = row => JSON.stringify(['billing', row.member_id, row.id, 'receipt']);
const receiptTag = value => 'br1:' + require('../lib/field-vault.cjs').fingerprint('receipt', value);
function protectReceipt(row) {
  if (typeof row.receipt !== 'string' || !row.receipt.trim()) throw new ProtectionError('旧账单回执为空');
  return { receipt: receiptTag(row.receipt), receipt_box: checkedBox(row.receipt, receiptContext(row)) };
}

async function inspect(conn) {
  const [[state]] = await conn.query(`SELECT VERSION() AS server_version, @@foreign_key_checks AS fks,
    @@unique_checks AS uniques_enabled, @@max_allowed_packet AS packet,
    COUNT(*) AS applied, MIN(version) AS first_version, MAX(version) AS latest FROM schema_migrations`);
  if (!/^8\.4\./.test(state.server_version) || schemaVersion < 13 || state.applied !== schemaVersion ||
      state.first_version !== 1 || state.latest !== schemaVersion || !Number(state.fks) || !Number(state.uniques_enabled)) {
    throw new ProtectionError('请先在 MySQL 8.4 完成当前版本建表迁移并启用外键、唯一性检查');
  }
  const [rows] = await conn.query(`SELECT TABLE_NAME AS tbl FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND ENGINE = 'InnoDB'`);
  const tables = new Set(rows.map(r => r.tbl));
  for (const table of ['members', 'settlement_profiles', 'settlement_vault', 'billing_records', 'billing_receipt_vault', ...revoke]) {
    if (!tables.has(table)) throw new ProtectionError(`目标 InnoDB 表缺失：${table}`);
  }
  return Number(state.packet);
}

// Keyset pages bound client memory. With REPEATABLE READ, locking reads retain the
// scanned rows and gaps until commit. Always scan through the last (empty) page.
async function* scan({ conn, apply }, sql, key, size = 128) {
  let after;
  for (;;) {
    const next = after === undefined ? '' : ` AND ${key} > ?`;
    const [rows] = await conn.execute(`${sql}${next} ORDER BY ${key} LIMIT ${size}${apply ? ' FOR UPDATE' : ''}`,
      after === undefined ? [] : [after]);
    if (!rows.length) return;
    for (const row of rows) yield row;
    after = rows.at(-1)[key.split('.').at(-1)];
  }
}

async function change(conn, sql, args, expected = 1) {
  const [result] = await conn.execute(sql, args);
  if (result.warningStatus || (expected !== null && result.affectedRows !== expected)) {
    throw new ProtectionError('写入行数不符或有警告');
  }
}

async function upgradePasswords(tx) {
  let count = 0;
  for await (const row of scan(tx, `SELECT id, password_salt, password_hash FROM members
    WHERE password_hash IS NOT NULL`, 'id')) {
    if (/^p1:[0-9a-f]{64}$/.test(row.password_hash)) continue;
    const tag = protectPassword(row);
    if (tx.apply) await change(tx.conn, 'UPDATE members SET password_hash = ? WHERE id = ?', [tag, row.id]);
    count++;
  }
  return count;
}

async function upgradeSettlements(tx) {
  const { conn, apply, packet } = tx;
  let count = 0;
  // Read only one pair of potentially large MEDIUMBLOBs at a time.
  for await (const row of scan(tx, `SELECT p.member_id, p.revision, p.binance_uid, p.bsc_address, p.tron_address,
    p.alipay, p.wechat, v.member_id AS existing FROM settlement_profiles p
    LEFT JOIN settlement_vault v ON v.member_id = p.member_id WHERE 1 = 1`, 'p.member_id', 1)) {
    if (row.existing !== null) throw new ProtectionError('收款明文与已有密文冲突，未覆盖');
    const data = protectSettlement(row);
    const values = [data.member_id, data.revision, data.details_box, data.alipay_box, data.wechat_box];
    if (values.reduce((n, v) => n + (v === null ? 0 : Buffer.byteLength(v)) + 16, 1024) > packet) {
      throw new ProtectionError('收款密文超过 MySQL 包大小限制');
    }
    if (apply) {
      await change(conn, `INSERT INTO settlement_vault (member_id, revision, details_box, alipay_box, wechat_box)
        VALUES (?, ?, ?, ?, ?)`, values);
      // Compare stored bytes against the exact envelopes that passed authenticated round-trip verification.
      const [[saved]] = await conn.execute(`SELECT member_id, revision, details_box, alipay_box, wechat_box
        FROM settlement_vault WHERE member_id = ? FOR UPDATE`, [row.member_id]);
      if (!saved || Object.entries(data).some(([k, v]) => Buffer.isBuffer(v) ? !v.equals(saved[k]) : v !== saved[k])) {
        throw new ProtectionError('收款密文入库核对失败');
      }
    }
    count++;
  }
  // No source deletion until every profile has been verified. Never delete a non-matching revision.
  if (apply && count) await change(conn, `DELETE p FROM settlement_profiles p JOIN settlement_vault v
    ON v.member_id = p.member_id AND v.revision = p.revision`, [], count);
  return count;
}

async function upgradeReceipts(tx) {
  const { conn, apply } = tx;
  let count = 0;
  for await (const row of scan(tx, `SELECT b.id, b.member_id, b.receipt, v.receipt_box FROM billing_records b
    LEFT JOIN billing_receipt_vault v ON v.bill_id = b.id WHERE (b.receipt IS NOT NULL OR v.bill_id IS NOT NULL)`, 'b.id')) {
    if (row.receipt_box !== null) {
      const value = require('../lib/field-vault.cjs').open(row.receipt_box, receiptContext(row)).toString('utf8');
      if (row.receipt !== receiptTag(value)) throw new ProtectionError('账单回执指纹与密文不一致');
      continue;
    }
    // An orphaned v13 tag is ambiguous: do not encrypt a fingerprint as if it were the original receipt.
    if (/^br1:[0-9a-f]{64}$/.test(row.receipt)) throw new ProtectionError('账单回执指纹缺少密文');
    const { receipt, receipt_box } = protectReceipt(row);
    if (apply) {
      await change(conn, 'INSERT INTO billing_receipt_vault (bill_id, receipt_box) VALUES (?, ?)', [row.id, receipt_box]);
      await change(conn, 'UPDATE billing_records SET receipt = ? WHERE id = ?', [receipt, row.id]);
    } else {
      const [conflicts] = await conn.execute('SELECT 1 FROM billing_records WHERE receipt = ? LIMIT 1', [receipt]);
      if (conflicts.length) throw new ProtectionError('账单回执指纹冲突');
    }
    count++;
  }
  return count;
}

function connectMySQL() {
  return require('mysql2/promise').createConnection(connectionOptions(process.env));
}

async function protectData({ apply = false, connect = connectMySQL } = {}) {
  if (typeof apply !== 'boolean') throw new ProtectionError(usage);
  let conn, transaction = false;
  let failure = 'MySQL 连接或配置失败';
  try {
    conn = await connect();
    failure = '无法核对目标库结构或密钥配置';
    await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await conn.query(apply ? 'START TRANSACTION' : 'START TRANSACTION READ ONLY');
    transaction = true;
    const tx = { conn, apply, packet: await inspect(conn) };
    const { activeKeyId, assertBinding, createBinding } = require('../lib/field-vault.cjs');
    activeKeyId();
    const [[binding]] = await conn.query('SELECT probe FROM field_vault_binding WHERE id=1' + (apply ? ' FOR UPDATE' : ''));
    if (binding) assertBinding(binding.probe);
    failure = '旧数据转换或核对失败，请检查密钥配置、数据与目标约束';
    const counts = {
      members: await upgradePasswords(tx),
      settlement_profiles: await upgradeSettlements(tx),
      billing_records: await upgradeReceipts(tx),
    };
    if (apply && Object.values(counts).some(n => n > 0)) {
      if (!binding) await change(conn, 'INSERT INTO field_vault_binding (id,probe) VALUES (1,?)', [createBinding()]);
      failure = '未能撤销旧会话及待登录挑战';
      for (const table of revoke) await change(conn, `DELETE FROM ${table}`, [], null);
      failure = '未能确认提交结果，请先核对目标库';
      await conn.commit();
    } else await conn.rollback();
    transaction = false;
    return counts;
  } catch (err) {
    if (transaction) {
      try { await conn.rollback(); }
      catch { throw new ProtectionError('未能确认回滚结果，请先核对目标库'); }
    }
    // Driver and vault errors may include values or connection information.
    throw err instanceof ProtectionError ? err : new ProtectionError(failure);
  } finally {
    try { await conn?.end(); }
    catch { throw new ProtectionError('未能正常关闭连接，请核对目标库'); }
  }
}

async function run(args, { log = console.log, error = console.error, connect } = {}) {
  try {
    if (args.length === 1 && args[0] === '--help') { log(usage); return 0; }
    if (args.length && (args.length !== 1 || args[0] !== '--apply')) throw new ProtectionError(usage);
    const apply = args.length === 1;
    const counts = await protectData({ apply, connect });
    const result = Object.values(counts).some(n => n > 0) ? '已提交，并撤销旧会话及待登录挑战' : '无需升级，未写入';
    log(`${apply ? result : '预检通过，未写入（写入需 --apply）'}：${JSON.stringify(counts)}`);
    return 0;
  } catch (err) {
    error(err instanceof ProtectionError ? err.message : '旧数据保护失败');
    return 1;
  }
}

if (require.main === module) run(process.argv.slice(2)).then(code => { process.exitCode = code; });
module.exports = { protectData, run, protectPassword, protectSettlement, protectReceipt };

'use strict';
// Offline only: stop all writers. The existing index/pepper master never changes.
const mysql = require('mysql2/promise');
const { connectionOptions, isSupportedMysqlVersion } = require('../lib/mysql-config.cjs');
const vault = require('../lib/field-vault.cjs');
const { checkedHistory, migrations } = require('./migrate.cjs');
const { vaultTables } = require('./vault-columns.cjs');

const usage = 'node scripts/rekey.cjs [--apply]  (default: read-only preflight)';
const connectMySQL = () => mysql.createConnection(connectionOptions(process.env));
class RekeyError extends Error {}

async function checkDatabase(conn) {
  const [[state]] = await conn.query('SELECT VERSION() AS version, @@foreign_key_checks AS fks, @@unique_checks AS uniq');
  if (!isSupportedMysqlVersion(state.version) || !Number(state.fks) || !Number(state.uniq)) {
    throw new RekeyError('请核对 MySQL 版本、外键与唯一索引配置。');
  }
  await checkedHistory(conn, migrations(), true);
  const [[legacy]] = await conn.query(`SELECT
    EXISTS(SELECT 1 FROM settlement_profiles) OR
    EXISTS(SELECT 1 FROM members WHERE password_hash IS NOT NULL AND password_hash NOT REGEXP '^p1:[0-9a-f]{64}$') OR
    EXISTS(SELECT 1 FROM billing_records b LEFT JOIN billing_receipt_vault v ON v.bill_id=b.id
      WHERE (b.receipt IS NULL AND v.bill_id IS NOT NULL) OR
        (b.receipt IS NOT NULL AND (v.bill_id IS NULL OR b.receipt NOT REGEXP '^br1:[0-9a-f]{64}$'))) AS found`);
  if (Number(legacy.found)) throw new RekeyError('存在旧明文或回执不完整，请先用原配置核对 db:protect。');
}

function convert(reader, box, context, receipt) {
  const plain = reader.open(box, context);
  let verified;
  try {
    if (receipt !== undefined && receipt !== 'br1:' + vault.fingerprint('receipt', plain.toString('utf8'))) {
      throw new RekeyError('账单回执校验不一致，已停止。');
    }
    if (reader.current) return null;
    const target = vault.seal(plain, context);
    verified = vault.open(target, context);
    if (target.length !== box.length || !verified.equals(plain)) throw new RekeyError('新密文回读校验失败。');
    return target;
  } finally {
    verified?.fill(0);
    plain.fill(0);
  }
}

// The descriptors are repository constants, never identifiers from user input.
async function migrateTable(conn, reader, spec, apply, counts) {
  const { table, pk, extra, columns, join = '' } = spec;
  const names = [pk, ...extra, ...Object.keys(columns)];
  if (table === 'billing_receipt_vault') names.push('receipt');
  const select = `SELECT ${names.join(',')} FROM ${table} ${join}`;
  const pageSize = table === 'settlement_vault' ? 4 : 64;
  let last;
  for (;;) {
    const where = last === undefined ? '' : ` WHERE ${pk}>?`;
    const [rows] = await conn.execute(`${select}${where} ORDER BY ${pk} LIMIT ${pageSize}${apply ? ' FOR UPDATE' : ''}`,
      last === undefined ? [] : [last]);
    if (!rows.length) break;
    for (const row of rows) {
      const updates = [], values = [];
      for (const [column, context] of Object.entries(columns)) {
        if (row[column] === null) continue;
        counts.scanned++;
        const box = convert(reader, row[column], context(row), row.receipt);
        if (!box) continue;
        counts.changed++;
        updates.push(`${column}=?`);
        values.push(box);
      }
      if (apply && updates.length) {
        const [result] = await conn.execute(`UPDATE ${table} SET ${updates.join(',')} WHERE ${pk}=?`, [...values, row[pk]]);
        if (result.affectedRows !== 1) throw new RekeyError('目标行已变化，请确认已停止所有写入。');
      }
      last = row[pk];
    }
  }
}

async function rekey({ apply = false, connect = connectMySQL } = {}) {
  if (typeof apply !== 'boolean') throw new RekeyError(usage);
  let conn, reader, transaction = false;
  let failure = '请检查字段主密钥和 ML-KEM 文件。';
  const counts = { scanned: 0, changed: 0, applied: false };
  try {
    if (vault.vaultMode() !== 'PFV3') throw new RekeyError('必须配置 PFV3 目标密钥，禁止降级。');
    failure = '无法连接或核对数据库，请先检查 db:migrate -- --check。';
    conn = await connect();
    await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await conn.query(apply ? 'START TRANSACTION' : 'START TRANSACTION READ ONLY');
    transaction = true;
    await checkDatabase(conn);
    failure = '原密钥与绑定不符或旧 PQ 文件缺失。请恢复原密钥，勿更换主密钥。';
    const [[row]] = await conn.query('SELECT probe FROM field_vault_binding WHERE id=1' + (apply ? ' FOR UPDATE' : ''));
    if (!row) throw new RekeyError('缺少密钥绑定，禁止自动重建。新库请直接以 PFV3 启动。');
    reader = vault.migrationReader(row.probe);
    for (const spec of vaultTables) {
      failure = `${spec.table} 密文或表结构校验失败。`;
      await migrateTable(conn, reader, spec, apply, counts);
    }
    if (apply && !reader.current) {
      failure = '无法确认新数据库绑定。';
      const probe = vault.createBinding();
      const [updated] = await conn.execute('UPDATE field_vault_binding SET probe=? WHERE id=1 AND probe=?', [probe, row.probe]);
      if (updated.affectedRows !== 1) throw new RekeyError('密钥绑定已变化，停止迁移。');
      const [[saved]] = await conn.query('SELECT probe FROM field_vault_binding WHERE id=1');
      vault.assertBinding(saved.probe);
      failure = '提交状态不确定，请先使用只读预检核对数据库。';
      await conn.commit();
      counts.applied = true;
    } else await conn.rollback();
    transaction = false;
    return counts;
  } catch (error) {
    if (transaction) {
      try { await conn.rollback(); } catch { throw new RekeyError('无法确认回滚结果。请保持停写并核对数据库。'); }
    }
    throw error instanceof RekeyError ? error : new RekeyError(failure);
  } finally {
    reader?.close();
    try { await conn?.end(); } catch { throw new RekeyError('连接关闭异常，请核对数据库状态。'); }
  }
}

async function run(args, { log = console.log, error = console.error, connect } = {}) {
  if (args.length === 1 && args[0] === '--help') { log(usage); return 0; }
  if (args.length && (args.length !== 1 || args[0] !== '--apply')) { error(usage); return 1; }
  try {
    const result = await rekey({ apply: args.length === 1, connect });
    log(`${result.applied ? '已完成 PFV3 重封装' : '只读核对通过，未写入'}：${JSON.stringify(result)}`);
    return 0;
  } catch (e) {
    error(e instanceof RekeyError ? e.message : '字段重封装失败。');
    return 1;
  }
}

if (require.main === module) run(process.argv.slice(2)).then(code => { process.exitCode = code; });
module.exports = { rekey, run };

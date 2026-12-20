"use strict";
// Node >= 24.7. Use a standalone SQLite backup, not the live application's WAL files.
const { existsSync, realpathSync, statSync } = require('node:fs');
const { pathToFileURL } = require('node:url');
const { connectionOptions, schemaVersion, isSupportedMysqlVersion } = require('../lib/mysql-config.cjs');
const { protectPassword, protectSettlement, protectReceipt } = require('./protect-data.cjs');

// 53f0085, parents first. Modules were initialized lazily, so whole tables may
// be absent. Never infer what to copy from either database's list of tables.
const columns = {
  stations: `id name service_types model_tags platform_tags model_description account_tags requirement_text
    collection_status publication_status public_note internal_note source_text website_url is_pinned
    instant_settlement sort_order version created_at updated_at public_updated_at`,
  members: 'id name telegram_id local_login password_salt password_hash last_active_at',
  site_settings: 'id site_name introduction announcement cooperation_text channel_url contact_url site_url updated_at',
  station_quotes: 'id station_id label amount price_increased unit_text note sort_order',
  change_logs: 'id station_id station_name action actor changes_json created_at',
  public_daily_visitors: 'visit_date visitor_hash first_seen_at',
  public_price_history: 'id station_id label unit_text effective_ms amount previous_amount',
  market_notices: 'id station_id title body published_at withdrawn_at',
  market_model_directories: 'station_id models_json revision',
  market_settings: 'id reference_rate',
  member_telegram_links: 'member_id telegram_id',
  settlement_profiles: 'member_id binance_uid bsc_address tron_address alipay wechat revision',
  station_inventory: 'station_id mode message revision updated_at',
  inventory_seats: `id code added_at available_station_id member_id claimed_station_id claimed_station_name claimed_at`,
  opening_requests: 'id member_id station_id station_name status created_at reviewed_at',
  billing_records: `id member_id station_id station_name quote_id quote_label unit_text amount rate start_date
    end_date usage_units cny_fen usdt receipt created_at verified_at paid_at`,
  telegram_bot_locales: 'telegram_id locale',
  telegram_subscriptions: 'member_id recipient_hash',
  telegram_activity: 'bot last_update last_login',
  telegram_receipts: 'bot update_id outcome at',
};
// No sessions, attempts, challenges, pending links/choices, locks or notification outbox.
const vaultColumns = {
  settlement_vault: 'member_id revision details_box alipay_box wechat_box',
  billing_receipt_vault: 'bill_id receipt_box',
};
const quote = name => '`' + name + '`';
const usage = 'node scripts/import-sqlite.cjs --source <file> [--apply]';
class ImportError extends Error {}

function openSnapshot(source) {
  const { DatabaseSync } = require('node:sqlite');
  const file = realpathSync(source);
  // immutable prevents SQLite creating -wal/-shm even for a WAL-mode backup.
  // Refuse sidecars: ignoring an uncheckpointed WAL would silently lose rows.
  if (!statSync(file).isFile() || ['-wal', '-shm', '-journal'].some(suffix => existsSync(file + suffix))) {
    throw new ImportError('请提供无 WAL 或日志旁文件的独立 SQLite 快照');
  }
  return new DatabaseSync(`${pathToFileURL(file)}?mode=ro&immutable=1`, { readOnly: true });
}

function inspectSnapshot(db) {
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN');
  if (db.prepare('PRAGMA quick_check(1)').get().quick_check !== 'ok' ||
      db.prepare('PRAGMA encoding').get().encoding !== 'UTF-8') {
    throw new ImportError('SQLite 快照完整性或编码检查失败');
  }
  const tables = new Set();
  for (const row of db.prepare('PRAGMA main.table_list').all()) {
    if (!Object.hasOwn(columns, row.name)) continue;
    if (row.type !== 'table') throw new ImportError('SQLite 源表类型不符');
    tables.add(row.name);
  }
  if (!tables.size) throw new ImportError('未找到可导入的 SQLite 业务表');
  if (tables.has('member_telegram_links') && (!tables.has('members') || db.prepare(`
    SELECT 1 FROM member_telegram_links l
    LEFT JOIN members owner ON owner.id = l.member_id
    LEFT JOIN members direct ON direct.telegram_id = l.telegram_id
    WHERE owner.id IS NULL OR owner.telegram_id IS NOT NULL OR direct.id IS NOT NULL LIMIT 1
  `).get())) throw new ImportError('Telegram 历史绑定缺失会员或与直接登录身份冲突');
  return tables;
}

async function inspectTarget(conn) {
  const [[state]] = await conn.query(`SELECT VERSION() AS server_version, @@foreign_key_checks AS fks,
    @@unique_checks AS uniques_enabled, @@max_allowed_packet AS packet,
    COUNT(*) AS applied, MAX(version) AS latest FROM schema_migrations`);
  if (!isSupportedMysqlVersion(state.server_version) || schemaVersion < 13 || state.applied !== schemaVersion || state.latest !== schemaVersion) {
    throw new ImportError('请先在 MySQL 5.7 或 8.x 上完成当前版本的建表迁移');
  }
  if (!Number(state.fks) || !Number(state.uniques_enabled)) throw new ImportError('目标库必须启用外键和唯一性检查');
  const [metadata] = await conn.query(`SELECT c.TABLE_NAME AS tbl, t.ENGINE AS engine, c.COLUMN_NAME AS col,
    c.DATA_TYPE AS kind, c.COLUMN_TYPE AS definition, c.IS_NULLABLE AS nullable, c.EXTRA AS attrs,
    c.CHARACTER_MAXIMUM_LENGTH AS max_chars, c.CHARACTER_OCTET_LENGTH AS max_bytes
    FROM information_schema.COLUMNS c JOIN information_schema.TABLES t
      ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
    WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME <> 'schema_migrations' ORDER BY c.TABLE_NAME`);
  const tables = new Map();
  for (const field of metadata) {
    if (field.engine !== 'InnoDB' || !/^[a-zA-Z0-9_]+$/.test(field.tbl)) throw new ImportError('目标表结构或存储引擎不符');
    if (!tables.has(field.tbl)) tables.set(field.tbl, new Map());
    tables.get(field.tbl).set(field.col, field);
  }
  for (const [table, names] of Object.entries({ ...columns, ...vaultColumns })) {
    if (!names.split(/\s+/).every(name => tables.get(table)?.has(name))) {
      throw new ImportError(`目标表或列缺失：${table}`);
    }
  }
  return { tables, packet: Number(state.packet) };
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const bits = { tinyint: 8n, smallint: 16n, mediumint: 24n, int: 32n, bigint: 64n };
function bind(field, value) {
  const label = `${field.tbl}.${field.col}`;
  if (value === null && field.nullable === 'YES') return null;
  if (typeof value === 'bigint' && Object.hasOwn(bits, field.kind)) {
    const unsigned = field.definition.includes('unsigned');
    const limit = 1n << (bits[field.kind] - (unsigned ? 0n : 1n));
    if (value < (unsigned ? 0n : -limit) || value >= limit || (value === 0n && field.attrs.includes('auto_increment'))) {
      throw new ImportError(`整数越界或无法保留自增编号：${label}`);
    }
    // Never pass a 64-bit integer through JS Number or mysql2's DOUBLE binding.
    return value.toString();
  }
  if (value instanceof Uint8Array && /^(?:char|varchar|text|mediumtext|mediumblob)$/.test(field.kind)) {
    if (value.byteLength > Number(field.max_bytes)) throw new ImportError(`数据超过目标列字节限制：${label}`);
    if (field.kind === 'mediumblob') return Buffer.from(value);
    const text = utf8.decode(value);
    if ((text.length > field.max_chars && [...text].length > field.max_chars) ||
        (field.kind === 'char' && text.endsWith(' '))) throw new ImportError(`文本无法无损保存：${label}`);
    return text;
  }
  throw new ImportError(`数据类型、空值或精度不符：${label}`);
}

async function insertRows(conn, table, rows) {
  const names = (vaultColumns[table] ?? columns[table]).split(/\s+/);
  const placeholders = '(' + names.map(() => '?').join(',') + ')';
  const sql = `INSERT INTO ${quote(table)} (${names.map(quote).join(',')}) VALUES `;
  const [result] = await conn.execute(sql + rows.map(() => placeholders).join(','), rows.flat());
  if (result.affectedRows !== rows.length || result.warningStatus) throw new ImportError(`写入数量不符或有警告：${table}`);
}

const rowBytes = values => values.reduce((n, v) => n + 16 + (v === null ? 0 : Buffer.byteLength(v)), 0);

async function copyTable(db, conn, table, fields, packet, apply) {
  const names = fields.map(f => quote(f.col));
  const from = `FROM ${quote(table)}`;
  if (db.prepare(`PRAGMA main.foreign_key_check(${quote(table)})`).get()) {
    throw new ImportError(`SQLite 外键检查失败：${table}`);
  }
  const expected = db.prepare(`SELECT COUNT(*) AS n ${from}`).get().n;
  // node:sqlite can truncate TEXT at an embedded NUL. Read the original UTF-8
  // bytes instead, without coercing a BLOB/REAL in a text column to text.
  const select = names.map((name, i) => /^(?:char|varchar|text|mediumtext)$/.test(fields[i].kind)
    ? `CASE typeof(${name}) WHEN 'text' THEN CAST(${name} AS BLOB) WHEN 'null' THEN NULL ELSE 0 END AS ${name}`
    : name);
  const stmt = db.prepare(`SELECT ${select.join(',')} ${from} ORDER BY rowid`);
  stmt.setReadBigInts(true);
  const target = table === 'settlement_profiles' ? 'settlement_vault' : table;
  const targetNames = (vaultColumns[target] ?? columns[target]).split(/\s+/);
  const batch = [], receiptBatch = [];
  let bytes = 0, count = 0, receipts = 0;
  async function flush() {
    await insertRows(conn, target, batch);
    // The parent bills and their boxes are always in the same transaction.
    if (receiptBatch.length) await insertRows(conn, 'billing_receipt_vault', receiptBatch);
    batch.length = receiptBatch.length = bytes = 0;
  }
  for (const row of stmt.iterate()) {
    // Validate against the original column types/limits *before* protecting values.
    // Never put legacy password digests, settlement details or receipts in a MySQL batch.
    let record = Object.fromEntries(fields.map(f => [f.col, bind(f, row[f.col])]));
    let receiptRow;
    if (table === 'members' && (record.local_login !== null || record.password_hash !== null)) {
      record.password_hash = protectPassword(record);
    } else if (table === 'settlement_profiles') {
      record = protectSettlement(record);
    } else if (table === 'billing_records' && record.receipt !== null) {
      const protectedReceipt = protectReceipt(record);
      record.receipt = protectedReceipt.receipt;
      receiptRow = [record.id, protectedReceipt.receipt_box];
      receipts++;
    }
    const values = targetNames.map(name => record[name]);
    const size = rowBytes(values), receiptSize = receiptRow ? rowBytes(receiptRow) : 0;
    if (Math.max(size, receiptSize) + 1024 > packet) throw new ImportError(`单行超过 MySQL 包大小限制：${table}`);
    count++;
    if (!apply) continue;
    if (batch.length && (batch.length >= 128 || bytes + size + receiptSize > Math.min(1024 * 1024, packet - 1024))) await flush();
    batch.push(values);
    if (receiptRow) receiptBatch.push(receiptRow);
    bytes += size + receiptSize;
  }
  if (batch.length) await flush();
  if (count !== expected) throw new ImportError(`SQLite 读取数量不符：${table}`);
  return { target, count, receipts };
}

function connectMySQL() {
  return require('mysql2/promise').createConnection(connectionOptions(process.env));
}

async function importSqlite({ source, apply = false, connect = connectMySQL }) {
  if (typeof source !== 'string' || !source || typeof apply !== 'boolean') throw new ImportError(usage);
  let db, conn, transaction = false;
  let failure = '无法只读打开 SQLite 快照，请检查文件和 Node.js 版本（>=24.7）';
  try {
    db = openSnapshot(source);
    failure = 'SQLite 快照损坏或不兼容';
    const present = inspectSnapshot(db);
    failure = 'MySQL 连接或配置失败';
    conn = await connect();
    failure = '目标库未初始化或无法检查目标结构';
    const { tables, packet } = await inspectTarget(conn);
    const { createBinding, activeKeyId } = require('../lib/field-vault.cjs');
    activeKeyId();
    if (apply) {
      // Lock even the empty ranges against concurrent inserts through COMMIT.
      await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await conn.beginTransaction();
      transaction = true;
    }
    for (const table of tables.keys()) {
      const [rows] = await conn.query(`SELECT 1 FROM ${quote(table)} LIMIT 1${apply ? ' FOR UPDATE' : ''}`);
      if (rows.length) throw new ImportError('目标库非空，已停止导入');
    }
    const counts = {}, targetCounts = {};
    for (const [table, list] of Object.entries(columns)) {
      if (!present.has(table)) continue;
      failure = `${table} 读取、类型检查或写入失败，请检查快照列和目标约束`;
      const fields = list.split(/\s+/).map(name => tables.get(table).get(name));
      const { target, count, receipts } = await copyTable(db, conn, table, fields, packet, apply);
      counts[table] = count;
      targetCounts[target] = count;
      if (receipts) targetCounts.billing_receipt_vault = receipts;
    }
    if (apply) {
      failure = '无法核对目标行数';
      for (const table of tables.keys()) {
        const [[{ n }]] = await conn.query(`SELECT COUNT(*) AS n FROM ${quote(table)}`);
        if (n !== (targetCounts[table] ?? 0)) throw new ImportError('目标行数核对失败');
      }
      await conn.execute('INSERT INTO field_vault_binding (id,probe) VALUES (1,?)', [createBinding()]);
      failure = '未能确认提交结果，请先核对目标库';
      await conn.commit();
      transaction = false;
    }
    return counts;
  } catch (err) {
    if (transaction) {
      try { await conn.rollback(); }
      catch { throw new ImportError('未能确认回滚结果，请先核对目标库'); }
    }
    // Driver messages may contain values, credentials, SQL and absolute paths.
    throw err instanceof ImportError ? err : new ImportError(failure);
  } finally {
    try { db?.close(); }
    finally {
      try { await conn?.end(); }
      catch { throw new ImportError('未能正常关闭连接，请核对目标库'); }
    }
  }
}

async function run(args, { log = console.log, error = console.error, connect } = {}) {
  try {
    if (args.length === 1 && args[0] === '--help') { log(usage); return 0; }
    const apply = args[0] === '--apply' || args[2] === '--apply';
    const [flag, source] = args[0] === '--apply' ? args.slice(1) : args;
    if (args.length !== (apply ? 3 : 2) || flag !== '--source' || !source || source.startsWith('-')) {
      throw new ImportError(usage);
    }
    const counts = await importSqlite({ source, apply, connect });
    log(`${apply ? '已提交' : '预检通过，未写入（写入需 --apply）'}：${JSON.stringify(counts)}`);
    return 0;
  } catch (err) {
    error(err instanceof ImportError ? err.message : '导入失败，请检查连接及文件');
    return 1;
  }
}

if (require.main === module) run(process.argv.slice(2)).then(code => { process.exitCode = code; });
module.exports = { importSqlite, run };

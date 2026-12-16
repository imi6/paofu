'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, readdirSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const { importSqlite, run } = require('../scripts/import-sqlite.cjs');
const { open, fingerprint } = require('../lib/field-vault.cjs');
const { connectionOptions } = require('../lib/mysql-config.cjs');

beforeEach(resetDatabase);

function snapshot(t, sql) {
  const folder = mkdtempSync(join(process.env.PI_SCRATCH_DIR || tmpdir(), 'sqlite-import-'));
  const file = 'PRIVATE 快照 #1.sqlite';
  const source = join(folder, file);
  let original;
  t.after(() => {
    try {
      assert.deepEqual(readdirSync(folder), [file], 'no temporary file or WAL sidecar');
      assert.deepEqual(readFileSync(source), original, 'source must be unchanged');
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });
  const sqlite = new DatabaseSync(source);
  try { sqlite.exec('PRAGMA journal_mode=WAL; ' + sql); }
  finally { sqlite.close(); }
  original = readFileSync(source);
  return source;
}

async function cli(args, connect) {
  const output = [];
  const print = line => output.push(line);
  const code = await run(args, { connect, log: print, error: print });
  const text = output.join('\n');
  assert.doesNotMatch(text, /PRIVATE|41723816|7890123456789|\.sqlite|INSERT INTO|password_hash/i);
  return { code, text };
}

const legacyHash = 'ac02'.repeat(32);
const accounts = `
  CREATE TABLE members(id TEXT PRIMARY KEY, name TEXT, telegram_id TEXT UNIQUE, local_login TEXT,
    password_salt TEXT, password_hash TEXT, last_active_at TEXT);
  INSERT INTO members VALUES ('m','本地',NULL,'login','PRIVATE_SALT','${legacyHash}','2025-03-21'),
    ('other','TG','41723816',NULL,NULL,NULL,'2025-01-13');
  CREATE TABLE member_telegram_links(member_id TEXT PRIMARY KEY REFERENCES members(id), telegram_id TEXT UNIQUE);
`;

const transient = ['member_sessions', 'admin_sessions', 'member_attempts', 'member_telegram_challenges', 'member_mfa_challenges',
  'member_telegram_link_requests', 'telegram_opening_choices', 'telegram_notification_outbox'];

test('预检默认只读；显式提交保留绑定、偏好、收款码及历史，不复制临时状态', async t => {
  const source = snapshot(t, accounts + `
    INSERT INTO member_telegram_links VALUES ('m','41723817');
    CREATE TABLE settlement_profiles(member_id TEXT REFERENCES members(id), binance_uid TEXT, bsc_address TEXT,
      tron_address TEXT, alipay BLOB, wechat BLOB, revision TEXT);
    INSERT INTO settlement_profiles VALUES ('m','12345678901234567890','','',X'895000FF',X'FFD800','rev');
    CREATE TABLE telegram_bot_locales(telegram_id TEXT, locale TEXT);
    INSERT INTO telegram_bot_locales VALUES ('41723817','en');
    CREATE TABLE telegram_subscriptions(member_id TEXT, recipient_hash TEXT);
    INSERT INTO telegram_subscriptions VALUES ('m','${'a'.repeat(64)}');
    CREATE TABLE telegram_receipts(bot TEXT, update_id INTEGER, outcome TEXT, at INTEGER);
    INSERT INTO telegram_receipts VALUES ('PRIVATE_BOT',42,'handled',1700000000001),
      ('PRIVATE_BOT',NULL,'duplicate',1700000000002);
    CREATE TABLE telegram_activity(bot TEXT, last_update INTEGER, last_login INTEGER);
    INSERT INTO telegram_activity VALUES ('PRIVATE_BOT',1700000000002,NULL);
    CREATE TABLE opening_requests(id TEXT, member_id TEXT, station_id TEXT, station_name TEXT,
      status TEXT, created_at TEXT, reviewed_at TEXT);
    INSERT INTO opening_requests VALUES ('z','m','removed','历史','rejected','2025-01-13','2025-02-10'),
      ('a','m','removed','历史','approved','2025-01-13','2025-03-10');
    CREATE TABLE billing_records(id TEXT, member_id TEXT, station_id TEXT, station_name TEXT, quote_id TEXT,
      quote_label TEXT, unit_text TEXT, amount TEXT, rate TEXT, start_date TEXT, end_date TEXT, usage_units INTEGER,
      cny_fen INTEGER, usdt TEXT, receipt TEXT, created_at TEXT, verified_at TEXT, paid_at TEXT);
    INSERT INTO billing_records VALUES ('b','m','removed','历史','q','单价','元','1.2000','7.000001','2025-01-01',
      '2025-02-01',1234567890123,9007199254740991,'100.00','PRIVATE_RECEIPT','2025-02-03','2025-02-04','2025-02-05');
    INSERT INTO billing_records VALUES ('pending','m','removed','历史','q2','单价','元','1.2000','7.000001',
      '2025-01-01','2025-02-01',NULL,NULL,NULL,NULL,'2025-02-03',NULL,NULL);
    ${[...transient, 'unknown_extension'].map(name =>
      `CREATE TABLE ${name}(ignored TEXT); INSERT INTO ${name} VALUES ('PRIVATE');`).join('\n')}
  `);
  const args = ['--source', source];
  const preview = await cli(args);
  assert.equal(preview.code, 0, preview.text);
  assert.match(preview.text, /未写入.*"members":2/);
  assert.doesNotMatch(preview.text, /member_sessions|telegram_notification_outbox|unknown_extension/);
  assert.equal(await db.prepare('SELECT 1 FROM members').get(), undefined);
  // Inspect the actual bound values, not just the committed end state.
  const applied = await cli([...args, '--apply'], async () => {
    const conn = await require('mysql2/promise').createConnection(connectionOptions(process.env));
    const execute = conn.execute.bind(conn);
    conn.execute = (sql, values) => {
      assert.doesNotMatch(sql, /INSERT INTO `settlement_profiles`/i);
      for (const value of values) {
        assert.ok(![legacyHash, '12345678901234567890', 'PRIVATE_RECEIPT'].includes(value));
        if (Buffer.isBuffer(value)) assert.ok(!['895000ff', 'ffd800'].includes(value.toString('hex')));
      }
      return execute(sql, values);
    };
    return conn;
  });
  assert.equal(applied.code, 0, applied.text);
  assert.match(applied.text, /已提交/);
  assert.equal(await db.prepare('SELECT 1 FROM settlement_profiles').get(), undefined);
  assert.deepEqual(await db.prepare(`SELECT m.password_hash, l.telegram_id, s.revision,
    b.locale, t.recipient_hash FROM members m JOIN member_telegram_links l ON l.member_id = m.id
    JOIN settlement_vault s ON s.member_id = m.id JOIN telegram_bot_locales b ON b.telegram_id = l.telegram_id
    JOIN telegram_subscriptions t ON t.member_id = m.id`).get(), {
    password_hash: 'p1:' + fingerprint('password', JSON.stringify(['m', 'PRIVATE_SALT', legacyHash])),
    telegram_id: '41723817', revision: 'rev', locale: 'en', recipient_hash: 'a'.repeat(64),
  });
  assert.equal((await db.prepare("SELECT password_hash FROM members WHERE id = 'other'").get()).password_hash, null);
  const settlement = await db.prepare("SELECT * FROM settlement_vault WHERE member_id = 'm'").get();
  const unpack = field => open(settlement[field + '_box'], JSON.stringify(['settlement', 'm', field]));
  assert.deepEqual(JSON.parse(unpack('details').toString()), { binanceUid: '12345678901234567890', bscAddress: '', tronAddress: '' });
  assert.deepEqual(unpack('alipay'), Buffer.from('895000ff', 'hex'));
  assert.deepEqual(unpack('wechat'), Buffer.from('ffd800', 'hex'));
  const bill = await db.prepare(`SELECT b.receipt, v.receipt_box FROM billing_records b
    JOIN billing_receipt_vault v ON v.bill_id = b.id WHERE b.id = 'b'`).get();
  assert.equal(bill.receipt, 'br1:' + fingerprint('receipt', 'PRIVATE_RECEIPT'));
  assert.equal(open(bill.receipt_box, JSON.stringify(['billing', 'm', 'b', 'receipt'])).toString(), 'PRIVATE_RECEIPT');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM billing_receipt_vault').get()).n, 1);
  assert.equal((await db.prepare("SELECT receipt FROM billing_records WHERE id = 'pending'").get()).receipt, null);
  assert.deepEqual(await db.prepare('SELECT id FROM opening_requests ORDER BY seq').all(), [{ id: 'z' }, { id: 'a' }]);
  assert.deepEqual(await db.prepare("SELECT amount, rate, usage_units, cny_fen, usdt FROM billing_records WHERE id = 'b'").get(), {
    amount: '1.2000', rate: '7.000001', usage_units: 1234567890123, cny_fen: 9007199254740991, usdt: '100.00',
  });
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM telegram_receipts').get()).n, 2);
  for (const name of transient) assert.equal(await db.prepare(`SELECT 1 FROM ${name}`).get(), undefined);
  await assert.rejects(importSqlite({ source, apply: true }), /非空/);
});

test('按依赖顺序导入，保留原始整数、文本、JSON、报价历史与自增编号', async t => {
  const source = snapshot(t, `
    CREATE TABLE stations(id TEXT PRIMARY KEY, name TEXT, service_types TEXT, model_tags TEXT,
      model_description TEXT, account_tags TEXT, requirement_text TEXT, collection_status TEXT,
      publication_status TEXT, public_note TEXT, internal_note TEXT, is_pinned INTEGER, sort_order INTEGER,
      version INTEGER, created_at TEXT, updated_at TEXT, public_updated_at TEXT, platform_tags TEXT,
      source_text TEXT, website_url TEXT, instant_settlement INTEGER);
    INSERT INTO stations VALUES ('s','号台🧾','[]','[]','','[]','','unknown','published','','PRIVATE'||char(0)||'笔记',
      0,2,10,'2025-01-03','2025-01-03',NULL,'[ "x" ]','','',1);
    CREATE TABLE station_quotes(id TEXT, station_id TEXT REFERENCES stations(id), label TEXT, amount TEXT,
      unit_text TEXT, note TEXT, sort_order INTEGER, price_increased INTEGER);
    INSERT INTO station_quotes VALUES ('q','s','x','1.2300','元','',9,1);
    CREATE TABLE public_price_history(id INTEGER PRIMARY KEY, station_id TEXT REFERENCES stations(id),
      label TEXT, unit_text TEXT, effective_ms INTEGER, amount TEXT, previous_amount TEXT);
    INSERT INTO public_price_history VALUES (81,'s','x','元',1700000000001,'1.2300','1.0000');
    CREATE TABLE station_inventory(station_id TEXT PRIMARY KEY REFERENCES stations(id), mode TEXT,
      message TEXT, revision INTEGER, updated_at TEXT);
    INSERT INTO station_inventory VALUES ('s','open','',2,'2025-01-02');
    CREATE TABLE inventory_seats(id INTEGER PRIMARY KEY, code TEXT, added_at TEXT,
      available_station_id TEXT REFERENCES station_inventory(station_id), member_id TEXT,
      claimed_station_id TEXT, claimed_station_name TEXT, claimed_at TEXT);
    INSERT INTO inventory_seats VALUES (72,'code-A','2025-01-02','s',NULL,NULL,NULL,NULL);
    CREATE TABLE change_logs(id INTEGER PRIMARY KEY, station_id TEXT, station_name TEXT,
      action TEXT, actor TEXT, changes_json TEXT, created_at TEXT);
    INSERT INTO change_logs VALUES (9007199254740993,NULL,'旧站','delete','PRIVATE','[]','2025-01-03');
    CREATE TABLE site_settings(id INTEGER PRIMARY KEY, site_name TEXT, introduction TEXT, announcement TEXT,
      cooperation_text TEXT, channel_url TEXT, contact_url TEXT, site_url TEXT, updated_at TEXT);
    INSERT INTO site_settings VALUES (1,'历史站点','','','','','','','');
    CREATE TABLE public_daily_visitors(visit_date TEXT, visitor_hash TEXT, first_seen_at TEXT);
    INSERT INTO public_daily_visitors VALUES ('2025-01-03','${'b'.repeat(64)}','2025-01-03');
    CREATE TABLE market_notices(id TEXT, station_id TEXT REFERENCES stations(id), title TEXT, body TEXT,
      published_at TEXT, withdrawn_at TEXT);
    INSERT INTO market_notices VALUES ('n','s','公告','已撤回','2025-01-03','2025-01-04');
    CREATE TABLE market_model_directories(station_id TEXT REFERENCES stations(id), models_json TEXT, revision INTEGER);
    INSERT INTO market_model_directories VALUES ('s','[]',3);
    CREATE TABLE market_settings(id INTEGER PRIMARY KEY, reference_rate TEXT);
    INSERT INTO market_settings VALUES (1,'7.000100');
  `);
  const counts = await importSqlite({ source, apply: true });
  assert.deepEqual(counts, {
    stations: 1, site_settings: 1, station_quotes: 1, change_logs: 1, public_daily_visitors: 1,
    public_price_history: 1, market_notices: 1, market_model_directories: 1, market_settings: 1,
    station_inventory: 1, inventory_seats: 1,
  });
  assert.equal((await db.prepare('SELECT reference_rate FROM market_settings').get()).reference_rate, '7.000100');
  assert.deepEqual(await db.prepare('SELECT name, internal_note, platform_tags FROM stations').get(),
    { name: '号台🧾', internal_note: 'PRIVATE\0笔记', platform_tags: '[ "x" ]' });
  assert.deepEqual(await db.prepare('SELECT id, amount, previous_amount, effective_ms FROM public_price_history').get(),
    { id: 81, amount: '1.2300', previous_amount: '1.0000', effective_ms: 1700000000001 });
  assert.equal((await db.prepare('SELECT CAST(id AS CHAR) AS exact_id FROM change_logs').get()).exact_id, '9007199254740993');
  assert.equal((await db.prepare('SELECT id FROM inventory_seats').get()).id, 72);
});

test('后续批次唯一键冲突时回滚已写表和同表前一批，不输出原始错误', async t => {
  const source = snapshot(t, accounts + `
    CREATE TABLE settlement_profiles(member_id TEXT, binance_uid TEXT, bsc_address TEXT,
      tron_address TEXT, alipay BLOB, wechat BLOB, revision TEXT);
    INSERT INTO settlement_profiles VALUES ('m','PRIVATE','','',NULL,NULL,'rev');
    CREATE TABLE billing_records(id TEXT, member_id TEXT, station_id TEXT, station_name TEXT, quote_id TEXT,
      quote_label TEXT, unit_text TEXT, amount TEXT, rate TEXT, start_date TEXT, end_date TEXT, usage_units INTEGER,
      cny_fen INTEGER, usdt TEXT, receipt TEXT, created_at TEXT, verified_at TEXT, paid_at TEXT);
    INSERT INTO billing_records VALUES ('b','m','s','','q','','','2','7','2025-01-01','2025-02-01',
      3,600,'1.00','PRIVATE_RECEIPT','2025-02-03','2025-02-04','2025-02-05');
    CREATE TABLE telegram_receipts(bot TEXT, update_id INTEGER, outcome TEXT, at INTEGER);
    WITH RECURSIVE nums(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nums WHERE n<140)
    INSERT INTO telegram_receipts SELECT 'PRIVATE_BOT', n, 'handled', 1700000000001 FROM nums;
    INSERT INTO telegram_receipts VALUES ('PRIVATE_BOT',1,'handled',1700000000002);
  `);
  const result = await cli(['--apply', '--source', source]);
  assert.equal(result.code, 1);
  assert.match(result.text, /telegram_receipts/);
  assert.equal(await db.prepare('SELECT 1 FROM members').get(), undefined);
  assert.equal(await db.prepare('SELECT 1 FROM telegram_receipts').get(), undefined);
  for (const table of ['settlement_vault', 'settlement_profiles', 'billing_records', 'billing_receipt_vault']) {
    assert.equal(await db.prepare(`SELECT 1 FROM ${table}`).get(), undefined);
  }
});

test('目标仅有临时数据也必须拒绝；原表原行保持不变', async t => {
  const source = snapshot(t, accounts);
  await db.prepare('INSERT INTO member_attempts (bucket, attempts, expires_at) VALUES (?,1,5)').run('c'.repeat(64));
  for (const apply of [false, true]) await assert.rejects(importSqlite({ source, apply }), /非空/);
  assert.equal(await db.prepare('SELECT 1 FROM members').get(), undefined);
  assert.equal((await db.prepare('SELECT attempts FROM member_attempts').get()).attempts, 1);
});

test('拒绝历史 Telegram 身份、绑定跨表冲突及给直接登录会员重复绑定', async t => {
  for (const link of ["'m','41723816'", "'other','41723817'"]) {
    const source = snapshot(t, accounts + `INSERT INTO member_telegram_links VALUES (${link});`);
    for (const apply of [false, true]) {
      await assert.rejects(importSqlite({ source, apply }), /Telegram.*冲突/);
    }
  }
  assert.equal(await db.prepare('SELECT 1 FROM members').get(), undefined);
});

test('预检拒绝非整数和过长文本，缺失的源文件不会被创建，错误脱敏', async t => {
  const source = snapshot(t, `CREATE TABLE telegram_activity(bot TEXT, last_update INTEGER, last_login INTEGER);
    INSERT INTO telegram_activity VALUES ('PRIVATE_BOT',123.5,NULL)`);
  await assert.rejects(importSqlite({ source }), /精度/);
  const long = snapshot(t, `CREATE TABLE telegram_bot_locales(telegram_id TEXT, locale TEXT);
    INSERT INTO telegram_bot_locales VALUES ('41723817','PRIVATE_TOO_LONG')`);
  await assert.rejects(importSqlite({ source: long }), /文本|限制/);
  let attempts = 0;
  const fail = () => { attempts++; throw new Error('PRIVATE MYSQL PASSWORD'); };
  for (const args of [[], ['--apply'], ['--source', source, '--apply', '--apply'], ['--source', source, '--unknown'],
    ['--source', '--apply', source], ['--source', source + '.missing', '--apply']]) assert.equal((await cli(args, fail)).code, 1);
  assert.equal(attempts, 0);
  assert.equal((await cli(['--source', source], fail)).code, 1);
  assert.equal(attempts, 1);
});

test('旧密码摘要格式不合法时预检及导入均失败，不把错误值写入日志', async t => {
  const source = snapshot(t, accounts.replace(legacyHash, 'PRIVATE_NON_HEX'.padEnd(128, '0')));
  for (const options of [[], ['--apply']]) assert.equal((await cli(['--source', source, ...options])).code, 1);
  assert.equal(await db.prepare('SELECT 1 FROM members').get(), undefined);
});

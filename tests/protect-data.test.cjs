'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const { connectionOptions } = require('../lib/mysql-config.cjs');
const { open, fingerprint } = require('../lib/field-vault.cjs');
const { protectData, run } = require('../scripts/protect-data.cjs');

test.beforeEach(() => resetDatabase());

const hash = 'bc19'.repeat(32);
const receipt = 'PRIVATE_回执🌙';
const sessions = ['member_sessions', 'admin_sessions', 'member_telegram_challenges', 'member_mfa_challenges'];
const count = async table => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).n;
const password = async () => (await db.prepare("SELECT password_hash FROM members WHERE id = 'm'").get()).password_hash;

async function loginState() {
  const token = 'd'.repeat(64);
  await db.prepare("INSERT INTO member_sessions (member_id, session_hash, expires_at) VALUES ('m', ?, 5000)").run(token);
  await db.prepare('INSERT INTO admin_sessions (account_hash, session_hash, expires_at) VALUES (?, ?, 5000)').run(token, token);
  await db.prepare('INSERT INTO member_telegram_challenges (browser_hash, start_hash, expires_at) VALUES (?, ?, 5000)').run(token, token);
  await db.prepare("INSERT INTO member_mfa_challenges (member_id, challenge_hash, expires_at) VALUES ('m', ?, 5000)").run(token);
}

async function legacy() {
  await db.prepare(`INSERT INTO members (id, name, local_login, password_salt, password_hash, telegram_id, last_active_at)
    VALUES ('m', '本地', 'local', 'PRIVATE_SALT', ?, NULL, 'now'), ('tg', 'TG', NULL, NULL, NULL, '31325', 'now')`).run(hash);
  await db.prepare(`INSERT INTO settlement_profiles (member_id, binance_uid, bsc_address, tron_address, alipay, wechat, revision)
    VALUES ('m', '12345678901234567890', 'PRIVATE_BSC', 'PRIVATE_TRON', ?, NULL, 'rev-1'),
    ('tg', '', '', '', NULL, ?, 'rev-2')`).run(Buffer.from('00ff0099', 'hex'), Buffer.from('ab0012', 'hex'));
  await db.prepare(`INSERT INTO billing_records (id, member_id, station_id, station_name, quote_id, quote_label, unit_text,
    amount, rate, start_date, end_date, usage_units, cny_fen, usdt, receipt, created_at, verified_at, paid_at)
    VALUES ('b', 'm', 's', 'S', 'q', 'Q', '元', '1.2300', '7.000001', '2025-01-01', '2025-02-01',
    1234, 9007199254740993, '1.00', ?, 'created', 'verified', 'paid'),
    ('pending', 'm', 's', 'S', 'q2', 'Q', '元', '2', '7', '2025-01-01', '2025-02-01',
    NULL, NULL, NULL, NULL, 'created', NULL, NULL)`).run(receipt);
  await db.prepare('INSERT INTO member_attempts (bucket, attempts, expires_at) VALUES (?, 2, 5000)').run('f'.repeat(64));
  await loginState();
}

async function cli(args, connect) {
  const lines = [];
  const print = line => lines.push(line);
  const code = await run(args, { log: print, error: print, connect });
  const text = lines.join('\n');
  assert.doesNotMatch(text, /PRIVATE|bc19bc19|12345678901234567890|31325|br1:|p1:|INSERT INTO|DELETE FROM/i);
  return { code, text };
}

async function assertLegacy() {
  assert.equal(await password(), hash);
  assert.equal(await count('settlement_profiles'), 2);
  assert.equal(await count('settlement_vault'), 0);
  assert.equal(await count('billing_receipt_vault'), 0);
  assert.equal((await db.prepare("SELECT receipt FROM billing_records WHERE id = 'b'").get()).receipt, receipt);
  for (const table of sessions) assert.equal(await count(table), 1);
}

test('默认仅预检；显式升级核对全部收款资料和回执、保留金额精度；重复执行不重写密文或踢出新会话', async () => {
  await legacy();
  const preview = await cli([]);
  assert.equal(preview.code, 0, preview.text);
  assert.match(preview.text, /未写入.*"members":1.*"settlement_profiles":2.*"billing_records":1/);
  await assertLegacy();
  const applied = await cli(['--apply']);
  assert.equal(applied.code, 0, applied.text);
  assert.match(applied.text, /已提交/);
  for (const table of sessions) assert.equal(await count(table), 0);
  assert.equal(await count('member_attempts'), 1);
  const expectedHash = 'p1:' + fingerprint('password', JSON.stringify(['m', 'PRIVATE_SALT', hash]));
  assert.equal(await password(), expectedHash);
  assert.equal((await db.prepare("SELECT password_hash FROM members WHERE id = 'tg'").get()).password_hash, null);
  assert.equal(await count('settlement_profiles'), 0);
  const profiles = await db.prepare('SELECT * FROM settlement_vault ORDER BY member_id').all();
  assert.equal(profiles.length, 2);
  const [m, tg] = profiles;
  assert.equal(m.revision, 'rev-1');
  assert.equal(tg.revision, 'rev-2');
  const read = (row, field) => open(row[field + '_box'], JSON.stringify(['settlement', row.member_id, field]));
  assert.deepEqual(JSON.parse(read(m, 'details').toString()), {
    binanceUid: '12345678901234567890', bscAddress: 'PRIVATE_BSC', tronAddress: 'PRIVATE_TRON',
  });
  assert.deepEqual(read(m, 'alipay'), Buffer.from('00ff0099', 'hex'));
  assert.deepEqual(read(tg, 'wechat'), Buffer.from('ab0012', 'hex'));
  assert.equal(m.wechat_box, null);
  assert.equal(tg.alipay_box, null);
  const bill = await db.prepare(`SELECT receipt, CAST(cny_fen AS CHAR) AS fen, amount, rate, usdt, paid_at
    FROM billing_records WHERE id = 'b'`).get();
  assert.deepEqual(bill, { receipt: 'br1:' + fingerprint('receipt', receipt), fen: '9007199254740993',
    amount: '1.2300', rate: '7.000001', usdt: '1.00', paid_at: 'paid' });
  assert.equal((await db.prepare("SELECT receipt FROM billing_records WHERE id = 'pending'").get()).receipt, null);
  assert.equal(await count('billing_receipt_vault'), 1);
  const box = async () => (await db.prepare("SELECT receipt_box FROM billing_receipt_vault WHERE bill_id = 'b'").get()).receipt_box;
  const saved = await box();
  assert.equal(open(saved, JSON.stringify(['billing', 'm', 'b', 'receipt'])).toString(), receipt);
  await loginState();
  assert.deepEqual(await protectData({ apply: true }), { members: 0, settlement_profiles: 0, billing_records: 0 });
  for (const table of sessions) assert.equal(await count(table), 1);
  assert.equal(await password(), expectedHash);
  assert.deepEqual(await box(), saved);
  assert.deepEqual(await db.prepare('SELECT * FROM settlement_vault ORDER BY member_id').all(), profiles);
});

test('最后撤销登录挑战失败也回滚整批数据和已删会话，不暴露驱动错误', async () => {
  await legacy();
  let injected = false;
  const result = await cli(['--apply'], async () => {
    const conn = await require('mysql2/promise').createConnection(connectionOptions(process.env));
    const execute = conn.execute.bind(conn);
    conn.execute = (sql, values) => {
      if (/DELETE FROM member_mfa_challenges/.test(sql)) {
        injected = true;
        throw new Error('PRIVATE connection details');
      }
      return execute(sql, values);
    };
    return conn;
  });
  assert.ok(injected, result.text);
  assert.equal(result.code, 1);
  await assertLegacy();
});

test('已有收款密文冲突时拒绝覆盖，保留全部旧资料', async () => {
  await legacy();
  const existing = Buffer.from('unrelated');
  await db.prepare("INSERT INTO settlement_vault (member_id, revision, details_box) VALUES ('tg', 'new', ?)").run(existing);
  for (const apply of [false, true]) await assert.rejects(protectData({ apply }), /冲突/);
  assert.equal(await count('settlement_profiles'), 2);
  assert.equal(await count('settlement_vault'), 1);
  assert.deepEqual((await db.prepare("SELECT details_box FROM settlement_vault WHERE member_id = 'tg'").get()).details_box, existing);
  assert.equal(await password(), hash);
});

test('缺失回执密文或畸形密码摘要时拒绝升级，预检和写入均不抹除历史', async () => {
  await legacy();
  await db.prepare("UPDATE billing_records SET receipt = ? WHERE id = 'b'").run('br1:' + 'a'.repeat(64));
  for (const apply of [false, true]) await assert.rejects(protectData({ apply }), /缺少密文/);
  assert.equal(await count('settlement_profiles'), 2);
  assert.equal(await count('settlement_vault'), 0);
  assert.equal(await password(), hash);
  await db.prepare("UPDATE members SET password_hash = ? WHERE id = 'm'").run('PRIVATE_INVALID');
  for (const apply of [false, true]) await assert.rejects(protectData({ apply }), /scrypt/);
  for (const table of sessions) assert.equal(await count(table), 1);
});

test('未知参数、重复写入标记或非布尔写入参数不会连接数据库', async () => {
  let calls = 0;
  const fail = () => { calls++; throw new Error('PRIVATE MySQL'); };
  for (const args of [['--apply', '--apply'], ['--yes'], ['--apply', '--unknown']]) {
    assert.equal((await cli(args, fail)).code, 1);
  }
  await assert.rejects(protectData({ apply: 'true', connect: fail }));
  assert.equal(calls, 0);
  assert.equal((await cli([], fail)).code, 1);
  assert.equal(calls, 1);
});

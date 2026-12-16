'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync, unlinkSync } = require('node:fs');
const { dirname, join } = require('node:path');
require('./register.cjs'); // Only the disposable keyring created by the test bootstrap.
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const vault = require('../lib/field-vault.cjs');
const { checkSecurity } = require('../lib/security-startup.ts');
const { createMeter, listMeters, stopMeter } = require('../lib/usage-meters.ts');
const { generateKeyring } = require('../scripts/security-keys.cjs');
const { rekey } = require('../scripts/rekey.cjs');

const original = process.env.FIELD_KEYRING_FILE;
const rotated = join(dirname(original), 'usage-next.keyring');
const account = 'Manual-Supplier_ID-7'.padEnd(128, 'x');
const context = id => JSON.stringify(['usage-account', id]);

test.before(() => {
  writeFileSync(rotated, generateKeyring(readFileSync(original, 'utf8')), { flag: 'wx', mode: 0o600 });
});
test.after(() => unlinkSync(rotated));
test.afterEach(() => { process.env.FIELD_KEYRING_FILE = original; });

test.beforeEach(async t => {
  await resetDatabase();
  t.mock.method(Date, 'now', () => Date.parse('2026-05-02T04:00:00Z'));
  await checkSecurity();
  await db.exec(`INSERT INTO members (id,name,telegram_id,last_active_at) VALUES ('alice','Alice','101','')`);
  await db.exec(`INSERT INTO stations (id,name,publication_status,created_at,updated_at) VALUES ('s','Desk','published','','')`);
  await db.exec(`INSERT INTO inventory_seats (code,added_at,member_id,claimed_station_id,claimed_station_name,claimed_at)
    VALUES ('A1','','alice','s','Desk','')`);
  const quote = db.prepare(`INSERT INTO station_quotes (id,station_id,label,amount,unit_text) VALUES (?,'s',?,'2.5','积分')`);
  for (let i = 1; i <= 9; i++) await quote.run(`q${i}`, `报价${i}`);
});

function manual(n, accountId = `demo-supplier-${n}`) {
  return createMeter({ memberId: 'alice', stationId: 's', quoteId: `q${n}`, source: 'manual',
    accountId, initial: '12.3456', tiers: '' }, 'fixture');
}

async function snapshot() {
  const rows = await db.prepare('SELECT * FROM usage_meters ORDER BY id').all();
  return {
    probe: (await db.prepare('SELECT probe FROM field_vault_binding WHERE id=1').get())?.probe,
    boxes: Object.fromEntries(rows.map(row => [row.id, row.account_box])),
    history: {
      meters: rows.map(({ account_box, ...rest }) => rest),
      days: await db.prepare('SELECT * FROM usage_days ORDER BY meter_id,day_key').all(),
      readings: await db.prepare('SELECT * FROM usage_readings ORDER BY id').all(),
      segments: await db.prepare('SELECT * FROM usage_segments ORDER BY id').all(),
    },
  };
}

test('手工账号按表加密，跨报价按指纹去重，会员和管理视图不泄露账号、指纹或密文', async () => {
  const id = await manual(1, ` ${account} `);
  const { boxes, history } = await snapshot();
  const box = boxes[id];
  const hash = history.meters[0].account_hash;
  assert.equal(vault.envelopeKeyId(box), vault.activeKeyId());
  assert.equal(vault.open(box, context(id)).toString(), account);
  assert.equal(box.includes(account), false);
  assert.equal(JSON.stringify(history).includes(account), false);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(hash, vault.fingerprint('usage-account', account));
  assert.notEqual(hash, createHash('sha256').update(account).digest('hex'));
  for (const rows of [await listMeters(), await listMeters('alice')]) {
    assert.deepEqual(rows.map(row => row.id), [id]);
    const text = JSON.stringify(rows);
    assert.doesNotMatch(text, /"(?:account\w*|box|field|field_path)":/i);
    for (const value of [account, hash, JSON.stringify(box), box.toString('base64')]) {
      assert.equal(text.includes(value), false);
    }
  }
  await assert.rejects(manual(2, account), error => {
    assert.equal(error.name, 'DataValidationError');
    assert.match(error.message, /已有计量记录/);
    assert.equal(error.message.includes(account) || error.message.includes(hash), false);
    return true;
  });
  const other = await manual(2);
  // Exercise the database constraints independently of createMeter's conflict check.
  await assert.rejects(db.prepare('UPDATE usage_meters SET account_hash=? WHERE id=?').run(hash, other), { code: 'ER_DUP_ENTRY' });
  await assert.rejects(db.prepare('UPDATE usage_meters SET account_box=NULL WHERE id=?').run(id), { code: 'ER_BAD_NULL_ERROR' });
});

test('只有计量账号受保护时，丢失绑定也不得在启动或轮换时自动重建', async () => {
  await manual(1);
  await db.exec('DELETE FROM field_vault_binding WHERE id=1');
  const before = await snapshot();
  await assert.rejects(checkSecurity(), /missing keyring binding/);
  await assert.rejects(rekey({ apply: true }), /not bound/);
  assert.deepEqual(await snapshot(), before);
});

test('跨批次预检只读，轮换含停表账号，指纹、读数和分段不变，重跑幂等且旧密钥失效', async () => {
  const closed = await manual(1, account);
  await stopMeter(closed, '15.7890', 1);
  // One more than the rotation batch size, including a closed meter with real history.
  for (let i = 2; i <= 9; i++) await manual(i);
  const before = await snapshot();
  assert.equal(before.history.days.length, 9);
  assert.equal(before.history.readings.length, 10);
  assert.deepEqual(before.history.segments.map(s => [s.meter_id, s.from_units, s.to_units]), [[closed, 123456, 157890]]);
  const oldKey = vault.activeKeyId();
  process.env.FIELD_KEYRING_FILE = rotated;
  assert.notEqual(vault.activeKeyId(), oldKey);
  await assert.rejects(checkSecurity(), /do not match/);
  assert.deepEqual(await rekey(), { checked: 9, rotate: 9 });
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await rekey({ apply: true }), { checked: 9, rotate: 9 });
  await checkSecurity();
  const after = await snapshot();
  assert.deepEqual(after.history, before.history);
  assert.equal(vault.envelopeKeyId(after.probe), vault.activeKeyId());
  for (const { id, account_hash } of before.history.meters) {
    assert.equal(vault.envelopeKeyId(before.boxes[id]), oldKey);
    assert.equal(vault.envelopeKeyId(after.boxes[id]), vault.activeKeyId());
    const plain = vault.open(after.boxes[id], context(id));
    assert.deepEqual(plain, vault.open(before.boxes[id], context(id)));
    assert.equal(vault.fingerprint('usage-account', plain.toString()), account_hash);
  }
  assert.deepEqual(await rekey(), { checked: 9, rotate: 0 });
  assert.deepEqual(await rekey({ apply: true }), { checked: 9, rotate: 0 });
  assert.deepEqual(await snapshot(), after);
  process.env.FIELD_KEYRING_FILE = original;
  assert.throws(() => vault.open(after.boxes[closed], context(closed)), /authentication/);
  await assert.rejects(checkSecurity(), /authentication/);
  await assert.rejects(rekey({ apply: true }), /authentication/);
  assert.deepEqual(await snapshot(), after);
});

test('后两块表的密文换位时预检拒绝，应用失败回滚首块表及绑定', async () => {
  for (let i = 1; i <= 3; i++) await manual(i);
  const { history, boxes } = await snapshot();
  // Rotation visits rows in ID order, not creation order. Leave the first row valid.
  const [, left, right] = history.meters;
  const put = db.prepare('UPDATE usage_meters SET account_box=? WHERE id=?');
  await put.run(boxes[left.id], right.id);
  await put.run(boxes[right.id], left.id);
  const swapped = await snapshot();
  await assert.rejects(rekey(), /authentication/);
  process.env.FIELD_KEYRING_FILE = rotated;
  await assert.rejects(rekey(), /authentication/);
  assert.deepEqual(await snapshot(), swapped);
  await assert.rejects(rekey({ apply: true }), /authentication/);
  assert.deepEqual(await snapshot(), swapped);
});

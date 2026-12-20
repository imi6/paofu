'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
require('./register.cjs'); // Only the disposable key created by the test bootstrap.
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const vault = require('../lib/field-vault.cjs');
const { checkSecurity } = require('../lib/security-startup.ts');
const { createMeter, listMeters, stopMeter } = require('../lib/usage-meters.ts');

const original = process.env.FIELD_ENCRYPTION_KEY;
const account = 'Manual-Supplier_ID-7'.padEnd(128, 'x');
const context = id => JSON.stringify(['usage-account', id]);

test.afterEach(() => { process.env.FIELD_ENCRYPTION_KEY = original; });

test.beforeEach(async t => {
  await resetDatabase();
  t.mock.method(Date, 'now', () => Date.parse('2026-05-02T04:00:00Z'));
  await checkSecurity();
  await db.exec(`INSERT INTO members (id,name,telegram_id,last_active_at) VALUES ('alice','Alice','101','')`);
  await db.exec(`INSERT INTO stations (id, name, service_types, model_tags, platform_tags, model_description, account_tags, requirement_text, public_note, internal_note, source_text, website_url,publication_status,created_at,updated_at) VALUES ('s','Desk','[]','[]','[]','','[]','','','','','','published','','')`);
  await db.exec(`INSERT INTO inventory_seats (code,added_at,member_id,claimed_station_id,claimed_station_name,claimed_at)
    VALUES ('A1','','alice','s','Desk','')`);
  const quote = db.prepare(`INSERT INTO station_quotes (id,station_id,label,amount,unit_text,note) VALUES (?,'s',?,'2.5','积分','')`);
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

test('只有计量账号受保护时，丢失绑定也不得在启动时自动重建', async () => {
  await manual(1);
  await db.exec('DELETE FROM field_vault_binding WHERE id=1');
  const before = await snapshot();
  await assert.rejects(checkSecurity(), /original FIELD_ENCRYPTION_KEY/);
  assert.deepEqual(await snapshot(), before);
});

test('更换密钥时拒绝重绑，原密钥仍可读取计量账号和历史读数', async () => {
  const closed = await manual(1, account);
  await stopMeter(closed, '15.7890', 1);
  for (let i = 2; i <= 9; i++) await manual(i);
  const before = await snapshot();
  assert.equal(before.history.days.length, 9);
  assert.equal(before.history.readings.length, 10);
  assert.deepEqual(before.history.segments.map(s => [s.meter_id, s.from_units, s.to_units]), [[closed, 123456, 157890]]);
  process.env.FIELD_ENCRYPTION_KEY = require('node:crypto').randomBytes(16).toString('hex');
  await assert.rejects(checkSecurity(), /different FIELD_ENCRYPTION_KEY/);
  assert.deepEqual(await snapshot(), before);
  process.env.FIELD_ENCRYPTION_KEY = original;
  await checkSecurity();
  const after = await snapshot();
  assert.deepEqual(after, before);
  for (const { id, account_hash } of before.history.meters) {
    assert.equal(vault.envelopeKeyId(after.boxes[id]), vault.activeKeyId());
    const plain = vault.open(after.boxes[id], context(id));
    assert.equal(vault.fingerprint('usage-account', plain.toString()), account_hash);
  }
});

test('计量密文换位后认证失败', async () => {
  for (let i = 1; i <= 3; i++) await manual(i);
  const { history, boxes } = await snapshot();
  // Rotation visits rows in ID order, not creation order. Leave the first row valid.
  const [, left, right] = history.meters;
  const put = db.prepare('UPDATE usage_meters SET account_box=? WHERE id=?');
  await put.run(boxes[left.id], right.id);
  await put.run(boxes[right.id], left.id);
  const swapped = await snapshot();
  assert.throws(() => vault.open(swapped.boxes[left.id], context(left.id)), /authentication/);
  assert.throws(() => vault.open(swapped.boxes[right.id], context(right.id)), /authentication/);
  assert.deepEqual(await snapshot(), swapped);
});

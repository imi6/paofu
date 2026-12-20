'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { encapsulate, generateKeyPairSync } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
require('./register.cjs'); // Disposable master key, no deployment settings.
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const { checkSecurity } = require('../lib/security-startup.ts');
const { fingerprint, open } = require('../lib/field-vault.cjs');
const { createMeter, stopMeter } = require('../lib/usage-meters.ts');
const { closeUsageBill } = require('../lib/usage-billing.ts');
const { markBillPaid, getMemberBills, getAdminBills } = require('../lib/billing.ts');

test('PFV2 → PFV3 保留已付回执、唯一指纹、手工计量账号和计费历史', async t => {
  const env = process.env;
  const dir = mkdtempSync(join(env.PI_SCRATCH_DIR || tmpdir(), 'pq-billing-'));
  t.after(() => {
    process.env = env;
    rmSync(dir, { recursive: true, force: true });
  });
  process.env = { ...env, NODE_ENV: 'test' };
  const day = '2026-05-02';
  let now = Date.parse(`${day}T04:00:00Z`);
  t.mock.method(Date, 'now', () => now);
  await resetDatabase();
  await checkSecurity();

  await db.exec(`INSERT INTO members (id, name, telegram_id, last_active_at) VALUES ('alice', 'Alice', '101', '')`);
  await db.exec(`INSERT INTO stations (id, name, service_types, model_tags, platform_tags, model_description,
    account_tags, requirement_text, public_note, internal_note, source_text, website_url, publication_status, created_at, updated_at)
    VALUES ('s', 'Desk', '[]', '[]', '[]', '', '[]', '', '', '', '', '', 'published', '', '')`);
  await db.exec(`INSERT INTO inventory_seats (code, added_at, member_id, claimed_station_id, claimed_station_name, claimed_at)
    VALUES ('A1', '', 'alice', 's', 'Desk', '')`);
  await db.exec(`INSERT INTO station_quotes (id, station_id, label, amount, unit_text, note) VALUES ('q', 's', 'Pro', '2', '积分', '')`);
  await db.exec(`INSERT INTO market_settings (id, reference_rate) VALUES (1, '5')`);

  const accountId = 'fixture-manual-01';
  const receipt = '合成回执-001';
  const meterId = await createMeter({ memberId: 'alice', stationId: 's', quoteId: 'q',
    source: 'manual', accountId, initial: '1', tiers: '' }, 'fixture');
  now += 60_000;
  await stopMeter(meterId, '3.5');
  const billId = await closeUsageBill(meterId, day);
  await markBillPaid('alice', billId, receipt);

  async function snapshot(mode) {
    const { probe } = await db.prepare('SELECT probe FROM field_vault_binding WHERE id=1').get();
    const { receipt_box } = await db.prepare('SELECT receipt_box FROM billing_receipt_vault WHERE bill_id=?').get(billId);
    const { account_box, ...meter } = await db.prepare('SELECT * FROM usage_meters WHERE id=?').get(meterId);
    for (const box of [probe, receipt_box, account_box]) assert.equal(box.toString('utf8', 0, 4), mode);
    assert.equal(open(account_box, JSON.stringify(['usage-account', meterId])).toString(), accountId);
    return {
      meter, bills: await getMemberBills('alice'),
      records: await db.prepare('SELECT * FROM billing_records ORDER BY id').all(),
      days: await db.prepare('SELECT * FROM usage_days ORDER BY meter_id, day_key').all(),
      readings: await db.prepare('SELECT * FROM usage_readings ORDER BY id').all(),
      segments: await db.prepare('SELECT * FROM usage_segments ORDER BY id').all(),
    };
  }
  const before = await snapshot('PFV2');
  const [bill] = before.bills;
  assert.deepEqual([bill.id, bill.status, bill.receipt, bill.usage, bill.cnyFen], [billId, 'paid', receipt, 2.5, 500]);
  assert.equal(bill.segments.length, 1);
  assert.equal(before.readings.length, 2);
  assert.equal(before.records[0].receipt, `br1:${fingerprint('receipt', receipt)}`);
  assert.equal(before.meter.account_hash, fingerprint('usage-account', accountId));

  const { publicKey, privateKey } = generateKeyPairSync('ml-kem-1024');
  const { ciphertext, sharedKey } = encapsulate(publicKey);
  sharedKey.fill(0);
  process.env.FIELD_PQ_KEY_FILE = join(dir, 'key.pem');
  process.env.FIELD_PQ_CAPSULE_FILE = join(dir, 'capsule.bin');
  const options = { flag: 'wx', mode: 0o600 };
  writeFileSync(process.env.FIELD_PQ_KEY_FILE, privateKey.export({ type: 'pkcs8', format: 'pem' }), options);
  writeFileSync(process.env.FIELD_PQ_CAPSULE_FILE, ciphertext, options);
  await require('../scripts/rekey.cjs').rekey({ apply: true });
  await checkSecurity();
  assert.deepEqual(await snapshot('PFV3'), before);
  assert.deepEqual(await getAdminBills(), before.bills);
});

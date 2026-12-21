'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { encapsulate, generateKeyPairSync, randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
require('./register.cjs');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const { activeKeyId, assertBinding, envelopeKeyId, fingerprint } = require('../lib/field-vault.cjs');
const { checkSecurity } = require('../lib/security-startup.ts');
const { getSettlementProfile, getSettlementImage } = require('../lib/settlement-profile.ts');
const { getMemberBills } = require('../lib/billing.ts');
const { protectData } = require('../scripts/protect-data.cjs');

function enablePQ(t) {
  const dir = mkdtempSync(join(process.env.PI_SCRATCH_DIR || tmpdir(), 'pq-protect-'));
  const previousKey = process.env.FIELD_ENCRYPTION_KEY;
  t.after(() => {
    process.env.FIELD_ENCRYPTION_KEY = previousKey;
    delete process.env.FIELD_PQ_KEY_FILE;
    delete process.env.FIELD_PQ_CAPSULE_FILE;
    rmSync(dir, { recursive: true, force: true });
  });
  const { privateKey, publicKey } = generateKeyPairSync('ml-kem-1024');
  const { ciphertext, sharedKey } = encapsulate(publicKey);
  sharedKey.fill(0);
  process.env.FIELD_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  process.env.FIELD_PQ_KEY_FILE = join(dir, 'private.pem');
  process.env.FIELD_PQ_CAPSULE_FILE = join(dir, 'capsule.bin');
  const options = { flag: 'wx', mode: 0o600 };
  writeFileSync(process.env.FIELD_PQ_KEY_FILE, privateKey.export({ type: 'pkcs8', format: 'pem' }), options);
  writeFileSync(process.env.FIELD_PQ_CAPSULE_FILE, ciphertext, options);
}

async function snapshot() {
  return {
    binding: await db.prepare('SELECT probe FROM field_vault_binding WHERE id=1').get(),
    member: await db.prepare("SELECT password_salt, password_hash FROM members WHERE id='m'").get(),
    profiles: await db.prepare('SELECT * FROM settlement_profiles').all(),
    settlement: await db.prepare("SELECT * FROM settlement_vault WHERE member_id='m'").get(),
    bill: await db.prepare("SELECT * FROM billing_records WHERE id='b'").get(),
    receipt: await db.prepare("SELECT receipt_box FROM billing_receipt_vault WHERE bill_id='b'").get(),
  };
}

test('未绑定旧明文库直接保护为 PFV3；预检、重复保护和后续 rekey 不重写密文或探针', async t => {
  await resetDatabase();
  enablePQ(t);
  const hash = 'AC12'.repeat(32);
  const salt = 'synthetic-salt';
  const details = { binanceUid: '12345678901234567890', bscAddress: 'fixture-bsc', tronAddress: 'fixture-tron' };
  const alipay = Buffer.from('89504e470d0a1a0a00ff123400', 'hex');
  const wechat = Buffer.from('ffd8ffdb000a00fe8012ffd9', 'hex');
  const receipt = '合成回执-直接升级🌙';
  await db.prepare(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at)
    VALUES ('m', 'Demo', 'local', ?, ?, 'now')`).run(salt, hash);
  await db.prepare(`INSERT INTO settlement_profiles (member_id, revision, binance_uid, bsc_address, tron_address, alipay, wechat)
    VALUES ('m', 'rev-1', ?, ?, ?, ?, ?)`).run(details.binanceUid, details.bscAddress, details.tronAddress, alipay, wechat);
  await db.prepare(`INSERT INTO billing_records (id, member_id, station_id, station_name, quote_id, quote_label, unit_text,
    amount, rate, start_date, end_date, usage_units, cny_fen, usdt, receipt, created_at, verified_at, paid_at)
    VALUES ('b', 'm', 's', 'S', 'q', 'Q', '元', '2', '5', '2026-01-01', '2026-01-02',
    25000, 500, '1.00', ?, 'created', 'verified', 'paid')`).run(receipt);

  const before = await snapshot();
  assert.equal(before.binding, undefined);
  assert.equal(before.settlement, undefined);
  assert.equal(before.receipt, undefined);
  await assert.rejects(checkSecurity(), /db:protect/);
  const counts = { members: 1, settlement_profiles: 1, billing_records: 1 };
  assert.deepEqual(await protectData(), counts);
  assert.deepEqual(await snapshot(), before);

  assert.deepEqual(await protectData({ apply: true }), counts);
  const saved = await snapshot();
  assert.deepEqual(saved.profiles, []);
  assert.equal(saved.member.password_salt, salt);
  assert.equal(saved.member.password_hash, 'p1:' + fingerprint('password', JSON.stringify(['m', salt, hash.toLowerCase()])));
  assert.deepEqual(saved.bill, { ...before.bill, receipt: 'br1:' + fingerprint('receipt', receipt) });
  const { details_box, alipay_box, wechat_box } = saved.settlement;
  for (const box of [saved.binding.probe, details_box, alipay_box, wechat_box, saved.receipt.receipt_box]) {
    assert.equal(box.toString('latin1', 0, 4), 'PFV3');
    assert.equal(envelopeKeyId(box), activeKeyId());
    for (const plain of [...Object.values(details), alipay, wechat, receipt, hash]) assert.equal(box.includes(plain), false);
  }
  assertBinding(saved.binding.probe);
  await checkSecurity();
  assert.deepEqual(await getSettlementProfile('m'), {
    ...details, binanceUsername: '', payoutMethod: 'binance', okxId: '', okxUsername: '', alipay: true, wechat: true, revision: 'rev-1',
  });
  assert.deepEqual(await getSettlementImage('m', 'alipay', 'rev-1'), { bytes: alipay, type: 'image/png' });
  assert.deepEqual(await getSettlementImage('m', 'wechat', 'rev-1'), { bytes: wechat, type: 'image/jpeg' });
  const [bill] = await getMemberBills('m');
  assert.deepEqual([bill.id, bill.status, bill.receipt, bill.cnyFen], ['b', 'paid', receipt, 500]);

  const unchanged = { members: 0, settlement_profiles: 0, billing_records: 0 };
  assert.deepEqual(await protectData(), unchanged);
  assert.deepEqual(await snapshot(), saved);
  assert.deepEqual(await protectData({ apply: true }), unchanged);
  assert.deepEqual(await snapshot(), saved);
  const { rekey } = require('../scripts/rekey.cjs');
  assert.equal((await rekey()).changed, 0);
  assert.deepEqual(await snapshot(), saved);
  assert.equal((await rekey({ apply: true })).changed, 0);
  assert.deepEqual(await snapshot(), saved);
});

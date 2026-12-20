'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, createHash } = require('node:crypto');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const vault = require('../lib/field-vault.cjs');
const { checkSecurity } = require('../lib/security-startup.ts');
const { requireRecentMember } = require('../lib/session-fresh.ts');
const { totpCode, matchTotp } = require('../lib/totp.ts');
const { getSettlementProfile } = require('../lib/settlement-profile.ts');
const { getMemberBills } = require('../lib/billing.ts');
const { beginEnrollment, confirmEnrollment } = require('../lib/member-mfa.ts');
const { protectData } = require('../scripts/protect-data.cjs');

const originalKey = process.env.FIELD_ENCRYPTION_KEY;
test.beforeEach(() => resetDatabase());
test.afterEach(() => { process.env.FIELD_ENCRYPTION_KEY = originalKey; });

async function protectedFixture() {
  await db.prepare(`INSERT INTO members (id,name,local_login,password_salt,password_hash,last_active_at)
    VALUES ('member','Demo','demo','fixture',?,'now')`).run(randomBytes(64).toString('hex'));
  await db.prepare(`INSERT INTO settlement_profiles (member_id,revision,binance_uid,bsc_address,tron_address,alipay,wechat)
    VALUES ('member','v1','1234','','',?,?)`).run(randomBytes(80),randomBytes(80));
  await db.prepare(`INSERT INTO billing_records (id,member_id,station_id,station_name,quote_id,quote_label,unit_text,
    amount,rate,start_date,end_date,usage_units,cny_fen,usdt,receipt,created_at,verified_at,paid_at)
    VALUES ('bill','member','s','S','q','Q','元','1','7','2026-01-01','2026-01-02',100,100,'1','sample receipt','c','v','p')`).run();
  await assert.rejects(checkSecurity(), /Legacy sensitive data/);
  await protectData({apply:true});
  await checkSecurity();
  return beginEnrollment('member');
}

test('AES-128-GCM envelopes are randomized, scoped to each owner and column, authenticated and fail closed', () => {
  const sample = Buffer.from('sample\0收款资料');
  const first = vault.seal(sample, 'one');
  assert.notDeepEqual(first, vault.seal(sample, 'one'));
  assert.deepEqual(vault.open(first, 'one'), sample);
  assert.equal(vault.envelopeKeyId(first), vault.activeKeyId());
  assert.throws(() => vault.open(first, 'two'), /authentication/);
  for (const offset of [0, 8, 20, 31, first.length - 1]) {
    const changed = Buffer.from(first); changed[offset] ^= 1;
    assert.throws(() => vault.open(changed, 'one'), /authentication/);
  }
  assert.throws(() => vault.open(sample, 'one'), /authentication/);
  assert.notEqual(vault.fingerprint('receipt','test'), vault.fingerprint('password','test'));
  process.env.FIELD_ENCRYPTION_KEY = randomBytes(16).toString('hex');
  assert.throws(() => vault.open(first, 'one'), /authentication/);
  delete process.env.FIELD_ENCRYPTION_KEY;
  assert.throws(() => vault.seal(sample, 'one'), /FIELD_ENCRYPTION_KEY/);
});

test('a different 128-bit key cannot rebind a database containing encrypted records', async () => {
  const enrollment = await protectedFixture();
  const bindingBefore = await db.prepare('SELECT probe FROM field_vault_binding WHERE id=1').get();
  const boxesBefore = await db.prepare(`SELECT details_box FROM settlement_vault WHERE member_id='member'`).get();
  const receiptBefore = await db.prepare(`SELECT receipt_box FROM billing_receipt_vault WHERE bill_id='bill'`).get();
  const tag = vault.fingerprint('receipt', 'sample receipt');

  process.env.FIELD_ENCRYPTION_KEY = randomBytes(16).toString('hex');
  await assert.rejects(checkSecurity(), /different FIELD_ENCRYPTION_KEY/);
  assert.deepEqual(await db.prepare('SELECT probe FROM field_vault_binding WHERE id=1').get(), bindingBefore);
  assert.deepEqual(await db.prepare(`SELECT details_box FROM settlement_vault WHERE member_id='member'`).get(), boxesBefore);
  assert.deepEqual(await db.prepare(`SELECT receipt_box FROM billing_receipt_vault WHERE bill_id='bill'`).get(), receiptBefore);

  process.env.FIELD_ENCRYPTION_KEY = originalKey;
  await checkSecurity();
  assert.equal(vault.fingerprint('receipt', 'sample receipt'), tag);
  assert.equal((await getSettlementProfile('member')).binanceUid, '1234');
  assert.equal((await getMemberBills('member'))[0].receipt, 'sample receipt');
  assert.equal((await confirmEnrollment('member', totpCode(enrollment.secret))).length, 10);
});

test('tampered encrypted receipt is rejected', async () => {
  await protectedFixture();
  const row = await db.prepare(`SELECT receipt_box FROM billing_receipt_vault WHERE bill_id='bill'`).get();
  const damaged = Buffer.from(row.receipt_box);
  damaged[damaged.length - 1] ^= 1;
  await db.prepare(`UPDATE billing_receipt_vault SET receipt_box=? WHERE bill_id='bill'`).run(damaged);
  await assert.rejects(getMemberBills('member'), /Field authentication failed/);
});

function startupFixture(t, nodeEnv = 'production') {
  for (const name of ['NODE_ENV', 'FIELD_ENCRYPTION_KEY', 'FIELD_ENCRYPTION_KEY_FILE',
    'FIELD_PQ_KEY_FILE', 'FIELD_PQ_CAPSULE_FILE', 'FIELD_VAULT_ALLOW_LEGACY', 'FIELD_VAULT_REQUIRE_PQ']) {
    const previous = process.env[name];
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
    delete process.env[name];
  }
  process.env.NODE_ENV = nodeEnv;
  process.env.FIELD_ENCRYPTION_KEY = randomBytes(16).toString('hex');
  return db.prepare('SELECT probe FROM field_vault_binding WHERE id=1');
}

function startupPQFiles(t) {
  const { generateKeyPairSync, encapsulate } = require('node:crypto');
  const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
  const { join } = require('node:path');
  const dir = mkdtempSync(join(process.env.PI_SCRATCH_DIR || require('node:os').tmpdir(), 'field-startup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync('ml-kem-1024');
  const keyFile = join(dir, 'private.pem');
  const capsuleFile = join(dir, 'capsule.bin');
  writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  writeFileSync(capsuleFile, encapsulate(publicKey).ciphertext, { mode: 0o600 });
  return { FIELD_PQ_KEY_FILE: keyFile, FIELD_PQ_CAPSULE_FILE: capsuleFile };
}

test('production startup rejects PFV2 when PQ is explicitly required, and initializes PFV2 by default', async t => {
  const binding = startupFixture(t);
  process.env.FIELD_VAULT_REQUIRE_PQ = 'true';
  await assert.rejects(checkSecurity(), /Production requires PQ keys \(PFV3\)/);
  assert.equal(await binding.get(), undefined);

  delete process.env.FIELD_VAULT_REQUIRE_PQ;
  process.env.FIELD_VAULT_ALLOW_LEGACY = 'false';
  await assert.rejects(checkSecurity(), /Production requires PQ keys \(PFV3\)/);
  assert.equal(await binding.get(), undefined);

  delete process.env.FIELD_VAULT_ALLOW_LEGACY;
  await checkSecurity();
  const created = await binding.get();
  assert.equal(created.probe.toString('latin1', 0, 4), 'PFV2');
});

test('production startup supports existing PFV2 bindings seamlessly while rejecting wrong keys and unmigrated PQ', async t => {
  const binding = startupFixture(t, 'development');
  const key = process.env.FIELD_ENCRYPTION_KEY;
  await checkSecurity();
  const original = await binding.get();
  assert.equal(original.probe.toString('latin1', 0, 4), 'PFV2');

  process.env.NODE_ENV = 'production';
  await checkSecurity();
  assert.deepEqual(await binding.get(), original);

  process.env.FIELD_VAULT_REQUIRE_PQ = 'true';
  await assert.rejects(checkSecurity(), /Production requires PQ keys \(PFV3\)/);
  delete process.env.FIELD_VAULT_REQUIRE_PQ;
  assert.deepEqual(await binding.get(), original);

  process.env.FIELD_ENCRYPTION_KEY = randomBytes(16).toString('hex');
  await assert.rejects(checkSecurity(), /different FIELD_ENCRYPTION_KEY/);
  assert.deepEqual(await binding.get(), original);
  process.env.FIELD_ENCRYPTION_KEY = key;
  await checkSecurity();
  assert.deepEqual(await binding.get(), original);

  Object.assign(process.env, startupPQFiles(t));
  await assert.rejects(checkSecurity(), /Field vault mode mismatch/);
  assert.deepEqual(await binding.get(), original);
});

test('production startup binds PFV3 once, rejects replacement keys and prevents downgrade', async t => {
  const binding = startupFixture(t);
  const key = process.env.FIELD_ENCRYPTION_KEY;
  const tag = vault.fingerprint('receipt', 'sample receipt');
  const pq = startupPQFiles(t);
  Object.assign(process.env, pq);
  assert.equal(await binding.get(), undefined);
  await checkSecurity();
  const original = await binding.get();
  assert.equal(original.probe.toString('latin1', 0, 4), 'PFV3');
  assert.equal(vault.fingerprint('receipt', 'sample receipt'), tag);
  const box = vault.seal('production secret', 'production-test');

  process.env.FIELD_ENCRYPTION_KEY = randomBytes(16).toString('hex');
  await assert.rejects(checkSecurity(), /different FIELD_ENCRYPTION_KEY/);
  assert.throws(() => vault.open(box, 'production-test'), /authentication/);
  assert.deepEqual(await binding.get(), original);
  process.env.FIELD_ENCRYPTION_KEY = key;
  Object.assign(process.env, startupPQFiles(t));
  await assert.rejects(checkSecurity(), /different FIELD_ENCRYPTION_KEY/);
  assert.deepEqual(await binding.get(), original);

  delete process.env.FIELD_PQ_KEY_FILE;
  delete process.env.FIELD_PQ_CAPSULE_FILE;
  await assert.rejects(checkSecurity(), /Field vault mode mismatch/);
  process.env.FIELD_VAULT_REQUIRE_PQ = 'true';
  await assert.rejects(checkSecurity(), /Production requires PQ keys \(PFV3\)/);
  delete process.env.FIELD_VAULT_REQUIRE_PQ;
  assert.deepEqual(await binding.get(), original);

  Object.assign(process.env, pq);
  await checkSecurity();
  assert.deepEqual(await binding.get(), original);
  assert.equal(vault.fingerprint('receipt', 'sample receipt'), tag);
  assert.equal(vault.open(box, 'production-test').toString(), 'production secret');
});

test('recent login is tied to the current member and expires after ten minutes', async t => {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  t.mock.method(require('next/headers'), 'cookies', async () => ({get:()=>({value:token})}));
  await db.exec("INSERT INTO members (id,name,telegram_id,last_active_at) VALUES ('a','Demo','123','now')");
  await db.prepare("INSERT INTO member_sessions (member_id, session_hash, expires_at) VALUES ('a',?,?)")
    .run(createHash('sha256').update(token).digest('hex'), now + 7 * 86400000);
  assert.equal(await requireRecentMember('a'),true);
  assert.equal(await requireRecentMember('b'),false);
  t.mock.method(Date, 'now', () => now + 600001);
  assert.equal(await requireRecentMember('a'),false);
});

test('six-digit TOTP uses 30-second steps, one step of skew, and rejects invalid input', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // RFC 6238 public test vector, six digits
  assert.equal(totpCode(secret,59000),'287082');
  assert.equal(matchTotp(secret,'287082',59000),1);
  assert.equal(matchTotp(secret,'287082',89000),1);
  assert.equal(matchTotp(secret,'287082',90000),null);
  assert.equal(matchTotp(secret,'12345',59000),null);
  assert.equal(matchTotp('','287082',59000),null);
});

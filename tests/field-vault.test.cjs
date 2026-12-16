'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, writeFileSync, mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { randomBytes, createHash } = require('node:crypto');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const vault = require('../lib/field-vault.cjs');
const { generateKeyring } = require('../scripts/security-keys.cjs');
const { rekey } = require('../scripts/rekey.cjs');
const { checkSecurity } = require('../lib/security-startup.ts');
const { requireRecentMember } = require('../lib/session-fresh.ts');
const { totpCode, matchTotp, newTotpSecret } = require('../lib/totp.ts');
const { getSettlementProfile } = require('../lib/settlement-profile.ts');
const { getMemberBills } = require('../lib/billing.ts');
const { beginEnrollment, confirmEnrollment } = require('../lib/member-mfa.ts');
const { protectData } = require('../scripts/protect-data.cjs');

const original = process.env.FIELD_KEYRING_FILE;
test.beforeEach(() => resetDatabase());
function switchKeys(t, previous) {
  const folder = mkdtempSync(join(process.env.PI_SCRATCH_DIR || require('node:os').tmpdir(), 'ring-check-'));
  t.after(() => {
    process.env.FIELD_KEYRING_FILE = original;
    rmSync(folder, { recursive: true, force: true });
  });
  const file = join(folder, 'new.keyring');
  writeFileSync(file, generateKeyring(previous ? readFileSync(previous, 'utf8') : undefined), { flag: 'wx', mode: 0o600 });
  process.env.FIELD_KEYRING_FILE = file;
  return file;
}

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

test('ML-KEM field envelopes are randomized, scoped to each owner and column, authenticated and fail closed', t => {
  const sample = Buffer.from('sample\0收款资料');
  const first = vault.seal(sample, 'one');
  assert.notDeepEqual(first, vault.seal(sample, 'one'));
  assert.deepEqual(vault.open(first, 'one'), sample);
  assert.equal(vault.envelopeKeyId(first), vault.activeKeyId());
  assert.throws(() => vault.open(first, 'two'), /authentication/);
  for (const offset of [0, 8, 108, 1119, 1120, first.length - 1]) {
    const changed = Buffer.from(first); changed[offset] ^= 1;
    assert.throws(() => vault.open(changed, 'one'), /authentication/);
  }
  assert.throws(() => vault.open(sample, 'one'));
  assert.notEqual(vault.fingerprint('receipt','test'), vault.fingerprint('password','test'));
  switchKeys(t);
  assert.throws(() => vault.open(first, 'one'));
  delete process.env.FIELD_KEYRING_FILE;
  assert.throws(() => vault.seal(sample, 'one'));
});

test('rotation keeps index fingerprints, authenticates all five fields and updates the database binding atomically', async t => {
  const enrollment = await protectedFixture();
  const initial = vault.activeKeyId();
  const tag = vault.fingerprint('receipt', 'sample receipt');
  const file = switchKeys(t, original);
  assert.notEqual(vault.activeKeyId(), initial);
  await assert.rejects(checkSecurity(), /do not match/);
  assert.deepEqual(await rekey(), {checked:5,rotate:5});
  const read = () => db.prepare('SELECT details_box FROM settlement_vault').get();
  assert.equal(vault.envelopeKeyId((await read()).details_box), initial);
  assert.deepEqual(await rekey({apply:true}), {checked:5,rotate:5});
  assert.deepEqual(await rekey(), {checked:5,rotate:0});
  assert.equal(vault.envelopeKeyId((await read()).details_box), vault.activeKeyId());
  await checkSecurity();
  assert.equal(tag, vault.fingerprint('receipt', 'sample receipt'));
  assert.equal((await getSettlementProfile('member')).binanceUid, '1234');
  assert.equal((await getMemberBills('member'))[0].receipt, 'sample receipt');
  assert.equal((await confirmEnrollment('member', totpCode(enrollment.secret))).length,10);
  process.env.FIELD_KEYRING_FILE = original;
  await assert.rejects(checkSecurity(), /authentication/);
  process.env.FIELD_KEYRING_FILE = file;
  await checkSecurity();
});

test('failed authentication of a later receipt rolls back earlier rotation writes', async t => {
  await protectedFixture();
  const read = () => db.prepare('SELECT details_box, secret_box, probe FROM settlement_vault, member_mfa, field_vault_binding').get();
  const before = await read();
  await db.prepare('UPDATE billing_receipt_vault SET receipt_box=?').run(Buffer.from('invalid'));
  switchKeys(t, original);
  await assert.rejects(rekey({apply:true}), /authentication/);
  assert.deepEqual(await read(), before);
});

test('production startup requires configured verification, strong administrator MFA and the right keyring', async t => {
  const previous = process.env.NODE_ENV;
  t.after(() => {
    if(previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
    for(const k of ['ADMIN_USERNAME','ADMIN_PASSWORD','SESSION_SECRET','ADMIN_TOTP_SECRET','TURNSTILE_SITE_KEY','TURNSTILE_SECRET_KEY','TURNSTILE_HOSTNAME']) delete process.env[k];
  });
  process.env.NODE_ENV = 'production';
  await assert.rejects(checkSecurity(), /Turnstile/);
  Object.assign(process.env, { TURNSTILE_SITE_KEY: 'site-fixture', TURNSTILE_SECRET_KEY: 'server-fixture', TURNSTILE_HOSTNAME:'test.example' });
  await assert.rejects(checkSecurity(), /ADMIN_TOTP_SECRET/);
  Object.assign(process.env, {ADMIN_USERNAME:'fixture', ADMIN_PASSWORD:randomBytes(24).toString('hex'), SESSION_SECRET:randomBytes(32).toString('hex'), ADMIN_TOTP_SECRET:newTotpSecret()});
  await checkSecurity();
  switchKeys(t);
  await assert.rejects(checkSecurity(), /authentication/);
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

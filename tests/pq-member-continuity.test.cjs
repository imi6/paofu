'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { encapsulate, generateKeyPairSync, randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const headers = require('next/headers');
const { activeKeyId, envelopeKeyId, open, seal, vaultMode } = require('../lib/field-vault.cjs');
const { checkSecurity } = require('../lib/security-startup.ts');
const { currentMember, localAccess, logoutMember } = require('../lib/members.ts');
const { submitBinding, reviewBinding, memberBindings, adminBindings } = require('../lib/station-bindings.ts');

function enablePQ(t) {
  const dir = mkdtempSync(join(process.env.PI_SCRATCH_DIR || tmpdir(), 'pq-member-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync('ml-kem-1024');
  const { ciphertext, sharedKey } = encapsulate(publicKey);
  sharedKey.fill(0);
  assert.equal(ciphertext.length, 1568);
  const keyFile = join(dir, 'private.pem');
  const capsuleFile = join(dir, 'capsule.bin');
  writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
  writeFileSync(capsuleFile, ciphertext, { flag: 'wx', mode: 0o600 });
  process.env.FIELD_PQ_KEY_FILE = keyFile;
  process.env.FIELD_PQ_CAPSULE_FILE = capsuleFile;
}

async function snapshot(memberId, bindingId, mode) {
  assert.equal(vaultMode(), mode);
  const row = await db.prepare(`SELECT v.probe, m.password_salt, m.password_hash,
      e.email_hash, e.email_cipher, b.account_hash, b.account_box, s.password_box
    FROM members m JOIN member_emails e ON e.member_id=m.id
    JOIN station_bindings b ON b.member_id=m.id JOIN station_binding_secrets s ON s.binding_id=b.id
    JOIN field_vault_binding v ON v.id=1
    WHERE m.id=? AND b.id=? AND b.status='approved'`).get(memberId, bindingId);
  assert.ok(row);
  for (const views of [await memberBindings(memberId), (await adminBindings(1, 'approved')).records]) {
    assert.deepEqual(views.map(view => view.id), [bindingId]);
    assert.equal('password' in views[0], false);
    assert.equal('rejectionReason' in views[0], false);
  }
  for (const box of [row.probe, row.email_cipher, row.account_box, row.password_box]) {
    assert.equal(box.toString('latin1', 0, 4), mode);
    assert.equal(envelopeKeyId(box), activeKeyId());
  }
  return row;
}

test('PFV2 → PFV3 重封装会员密文，保留密码、邮箱和已批准号台别名的登录与去重', async t => {
  await resetDatabase();
  // tests/register.cjs supplies a disposable master key and clears all deployment FIELD_* settings.
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = { ...env, NODE_ENV: 'test', MEMBER_REGISTRATION: 'true' };
  const jar = new Map();
  t.mock.method(headers, 'cookies', async () => ({
    get: key => jar.get(key), has: key => jar.has(key),
    set: (key, value, options) => options.maxAge ? jar.set(key, { value, ...options }) : jar.delete(key),
  }));
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected HTTP request'); });

  await checkSecurity();
  const password = 'synthetic member password';
  const ip = '127.0.0.1';
  const email = 'member+original@example.test';
  const accountId = 'Desk-42';
  const register = (name, address) => localAccess('register', name, password, ip, { email: address });
  assert.equal(await register('Alice', email), null);
  const { id } = await currentMember();
  await db.exec(`INSERT INTO stations (id, name, service_types, model_tags, platform_tags,
    model_description, account_tags, requirement_text, public_note, internal_note, source_text,
    website_url, publication_status, created_at, updated_at)
    VALUES ('desk', '测试号台', '[]', '[]', '[]', '', '[]', '', '', '', '', '', 'published', 'now', 'now')`);
  const bindingId = await submitBinding(id, 'desk', accountId);
  await reviewBinding(bindingId, true, 'test-reviewer');
  await logoutMember();
  assert.deepEqual(await db.prepare('SELECT binding_id FROM station_binding_secrets').all(), []);

  // Only this fixture adds a legacy field; its bytes are unrelated to member login.
  const legacyBytes = randomBytes(32);
  const passwordContext = JSON.stringify(['station-binding-password', bindingId]);
  await db.prepare('INSERT INTO station_binding_secrets (binding_id,password_box) VALUES (?,?)')
    .run(bindingId, seal(legacyBytes, passwordContext));
  const before = await snapshot(id, bindingId, 'PFV2');
  assert.deepEqual(open(before.password_box, passwordContext), legacyBytes);

  enablePQ(t);
  await require('../scripts/rekey.cjs').rekey({ apply: true });
  assert.ok(process.env.FIELD_ENCRYPTION_KEY === env.FIELD_ENCRYPTION_KEY);
  await checkSecurity();
  const after = await snapshot(id, bindingId, 'PFV3');
  for (const key of ['password_salt', 'password_hash', 'email_hash', 'account_hash']) {
    assert.equal(after[key], before[key], key);
  }
  for (const key of ['probe', 'email_cipher', 'account_box', 'password_box']) {
    assert.notDeepEqual(after[key], before[key], key);
  }
  // Login only uses indexes; also verify the original unmasked values in their field contexts.
  const emailContext = JSON.stringify(['member-email', id, before.email_hash]);
  const accountContext = JSON.stringify(['station-binding', bindingId, id, 'desk']);
  assert.deepEqual(open(after.email_cipher, emailContext), Buffer.from(email));
  assert.deepEqual(open(after.account_box, accountContext), Buffer.from(accountId));
  assert.deepEqual(open(after.password_box, passwordContext), legacyBytes);

  for (const login of ['alice', email, `#${accountId.toLowerCase()}`]) {
    assert.equal(await currentMember(), null);
    assert.equal(await localAccess('login', login, password, ip), null, login);
    assert.equal((await currentMember()).id, id, login);
    await logoutMember();
  }
  assert.match(await register('Bob', 'MEMBER+other@example.test'), /邮箱已被使用/);
  assert.equal(await currentMember(), null);
  // Another member avoids a false positive from the one-binding-per-member-per-station rule.
  assert.equal(await register('Bob', 'bob@example.test'), null);
  const other = await currentMember();
  assert.notEqual(other.id, id);
  await assert.rejects(submitBinding(other.id, 'desk', accountId.toUpperCase()), /已有绑定/);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { encapsulate, generateKeyPairSync, randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const { activeKeyId, envelopeKeyId, fingerprint, open, seal } = require('../lib/field-vault.cjs');
const { checkSecurity } = require('../lib/security-startup.ts');
const { rekey } = require('../scripts/rekey.cjs');

const secret = Buffer.from('GEZDGNBVGY3TQOJQ');
const context = JSON.stringify(['member-mfa', 'm']);

function writePair(dir, name) {
  const { privateKey, publicKey } = generateKeyPairSync('ml-kem-1024');
  const { ciphertext, sharedKey } = encapsulate(publicKey);
  sharedKey.fill(0);
  const keyFile = join(dir, `${name}.pem`);
  const capsuleFile = join(dir, `${name}.bin`);
  const options = { flag: 'wx', mode: 0o600 };
  writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), options);
  writeFileSync(capsuleFile, ciphertext, options);
  return { FIELD_PQ_KEY_FILE: keyFile, FIELD_PQ_CAPSULE_FILE: capsuleFile };
}

async function snapshot() {
  return {
    binding: await db.prepare('SELECT * FROM field_vault_binding WHERE id=1').get(),
    mfa: await db.prepare("SELECT * FROM member_mfa WHERE member_id='m'").get(),
  };
}

function assertReadable({ binding, mfa }, keyId) {
  for (const box of [binding.probe, mfa.secret_box]) {
    assert.equal(box.toString('latin1', 0, 4), 'PFV3');
    assert.equal(envelopeKeyId(box), keyId);
  }
  assert.deepEqual(open(mfa.secret_box, context), secret);
}

test('PFV3 A → B 必须提供旧 PQ 文件；轮换后仅 B 可启动，邮箱指纹不变', async t => {
  await resetDatabase();
  const host = process.env;
  const dir = mkdtempSync(join(host.PI_SCRATCH_DIR || tmpdir(), 'pq-rotation-'));
  t.after(() => {
    process.env = host;
    rmSync(dir, { recursive: true, force: true });
  });
  const base = { ...host, NODE_ENV: 'test', FIELD_ENCRYPTION_KEY: randomBytes(32).toString('hex') };
  delete base.FIELD_ENCRYPTION_KEY_FILE;
  delete base.FIELD_PREVIOUS_PQ_KEY_FILE;
  delete base.FIELD_PREVIOUS_PQ_CAPSULE_FILE;
  const a = { ...base, ...writePair(dir, 'a') };
  const b = { ...base, ...writePair(dir, 'b') };

  process.env = a;
  await checkSecurity();
  const idA = activeKeyId();
  const emailHash = fingerprint('member-email', 'rotation@example.test');
  await db.exec("INSERT INTO members (id,name,telegram_id,last_active_at) VALUES ('m','Demo','123','now')");
  await db.prepare("INSERT INTO member_mfa (member_id,secret_box,enabled_at,last_step) VALUES ('m',?,1000,1)")
    .run(seal(secret, context));
  const before = await snapshot();
  assertReadable(before, idA);

  process.env = b;
  const idB = activeKeyId();
  assert.notEqual(idB, idA);
  await assert.rejects(rekey({ apply: true }));
  assert.deepEqual(await snapshot(), before);

  process.env = {
    ...b,
    FIELD_PREVIOUS_PQ_KEY_FILE: a.FIELD_PQ_KEY_FILE,
    FIELD_PREVIOUS_PQ_CAPSULE_FILE: a.FIELD_PQ_CAPSULE_FILE,
  };
  const result = await rekey({ apply: true });
  assert.equal(result.applied, true);
  assert.equal(result.changed, 1);

  process.env = b;
  const after = await snapshot();
  await checkSecurity();
  assertReadable(after, idB);
  assert.equal(fingerprint('member-email', 'rotation@example.test'), emailHash);

  process.env = a;
  await assert.rejects(checkSecurity(), /different FIELD_ENCRYPTION_KEY/);
  assert.throws(() => open(after.mfa.secret_box, context), /authentication/i);
  assert.deepEqual(await snapshot(), after);
});

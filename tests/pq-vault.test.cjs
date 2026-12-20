'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { encapsulate, generateKeyPairSync, randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const context = 'member:1:receipt';
const text = 'sample\0收款资料';
const masterKey = () => randomBytes(16).toString('hex');

function fixture(t, mode = 'PFV3') {
  const host = process.env;
  const dir = mkdtempSync(join(host.PI_SCRATCH_DIR || tmpdir(), 'pq-vault-'));
  t.after(() => {
    process.env = host;
    rmSync(dir, { recursive: true, force: true });
  });

  function save(name, data) {
    const path = join(dir, name);
    writeFileSync(path, data, { flag: 'wx', mode: 0o600 });
    return path;
  }

  const { publicKey, privateKey } = generateKeyPairSync('ml-kem-1024');
  const pem = key => key.export({ type: 'pkcs8', format: 'pem' });
  function capsule(name) {
    const { ciphertext, sharedKey } = encapsulate(publicKey);
    sharedKey.fill(0);
    assert.equal(ciphertext.length, 1568);
    return save(name, ciphertext);
  }

  const pq = {
    FIELD_PQ_KEY_FILE: save('key.pem', pem(privateKey)),
    FIELD_PQ_CAPSULE_FILE: capsule('capsule.bin'),
  };
  // Never read or copy the host's field keys, even while loading the module.
  process.env = { FIELD_ENCRYPTION_KEY: masterKey() };
  if (mode === 'PFV3') Object.assign(process.env, pq);
  return {
    vault: require('../lib/field-vault.cjs'),
    pq,
    replacement: {
      FIELD_ENCRYPTION_KEY: masterKey,
      FIELD_PQ_KEY_FILE: () => save('other.pem', pem(generateKeyPairSync('ml-kem-1024').privateKey)),
      FIELD_PQ_CAPSULE_FILE: () => capsule('other.bin'),
    },
  };
}

function checkEnvelope(vault, box, mode) {
  assert.ok(Buffer.isBuffer(box));
  // The version marker is public; the rest of the envelope is opaque.
  assert.equal(box.toString('utf8', 0, 4), mode);
  const id = vault.activeKeyId();
  assert.equal(typeof id, 'string');
  assert.equal(vault.envelopeKeyId(box), id);
}

test('PFV3 AES-256-GCM envelopes are randomized and bound to the field context', t => {
  const { vault } = fixture(t);
  const first = vault.seal(text, context);
  const second = vault.seal(text, context);
  checkEnvelope(vault, first, 'PFV3');
  checkEnvelope(vault, second, 'PFV3');
  assert.notDeepEqual(first, second);
  assert.deepEqual(vault.open(first, context), Buffer.from(text));
  assert.deepEqual(vault.open(second, context), Buffer.from(text));
  assert.throws(() => vault.open(first, 'member:2:receipt'), /authentication/i);
  assert.throws(() => vault.open(first, 'member:1:profile'), /authentication/i);
});

test('PFV3 accepts a 2 MiB binary field and rejects one byte more', t => {
  const { vault } = fixture(t);
  const data = randomBytes(2 * 1024 * 1024);
  const box = vault.seal(data, context);
  checkEnvelope(vault, box, 'PFV3');
  assert.ok(data.equals(vault.open(box, context)));
  assert.throws(() => vault.seal(Buffer.alloc(data.length + 1), context), TypeError);
});

test('PFV3 binding accepts its own probe, not an ordinary field', t => {
  const { vault } = fixture(t);
  const probe = vault.createBinding();
  checkEnvelope(vault, probe, 'PFV3');
  vault.assertBinding(probe);
  const field = vault.seal(text, context);
  assert.throws(() => vault.assertBinding(field));
});

for (const name of ['FIELD_ENCRYPTION_KEY', 'FIELD_PQ_KEY_FILE', 'FIELD_PQ_CAPSULE_FILE']) {
  test(`PFV3 rejects a changed ${name} for fields and probes, then recovers`, t => {
    const { vault, replacement } = fixture(t);
    const box = vault.seal(text, context);
    const probe = vault.createBinding();
    const original = process.env[name];
    process.env[name] = replacement[name]();
    assert.throws(() => vault.open(box, context), /authentication/i);
    assert.throws(() => vault.assertBinding(probe));
    process.env[name] = original;
    assert.deepEqual(vault.open(box, context), Buffer.from(text));
    vault.assertBinding(probe);
    checkEnvelope(vault, box, 'PFV3');
  });
}

test('vaultMode follows the configured files in the same process', t => {
  const { vault } = fixture(t);
  assert.equal(vault.vaultMode(), 'PFV3');
  delete process.env.FIELD_PQ_KEY_FILE;
  delete process.env.FIELD_PQ_CAPSULE_FILE;
  assert.equal(vault.vaultMode(), 'PFV2');
});

test('PFV2 fields and binding probes work without PQ files', t => {
  const { vault } = fixture(t, 'PFV2');
  const legacy = vault.seal(text, context);
  checkEnvelope(vault, legacy, 'PFV2');
  assert.deepEqual(vault.open(legacy, context), Buffer.from(text));
  vault.assertBinding(vault.createBinding());
});

test('enabling PQ preserves fingerprints but refuses PFV2 fields', t => {
  const { vault, pq } = fixture(t, 'PFV2');
  const legacy = vault.seal(text, context);
  const fingerprint = vault.fingerprint('receipt', text);
  assert.notEqual(fingerprint, vault.fingerprint('profile', text));

  Object.assign(process.env, pq);
  assert.equal(vault.fingerprint('receipt', text), fingerprint);
  assert.throws(() => vault.open(legacy, context), /authentication/i);
  checkEnvelope(vault, vault.seal(text, context), 'PFV3');
});

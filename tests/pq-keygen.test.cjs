'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createPrivateKey, decapsulate } = require('node:crypto');
const { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');

const script = join(__dirname, '..', 'scripts', 'security-keys.cjs');
const names = ['field.key', 'mlkem-capsule.bin', 'mlkem-private.pem'];

function sandbox(t) {
  const root = mkdtempSync(join(process.env.PI_SCRATCH_DIR || tmpdir(), 'pq-keygen-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function run(dir) {
  const root = dirname(dir);
  const { error, signal, status, stdout, stderr } = spawnSync(process.execPath, [script, 'pq', dir], {
    cwd: root, env: { TMPDIR: root, TEMP: root, TMP: root }, timeout: 15000,
  });
  assert.ifError(error);
  assert.equal(signal, null);
  const output = Buffer.concat([stdout, stderr]);
  // A failed invocation can generate a new secret before discovering the directory exists.
  assert.ok(!/-----(?:BEGIN|END) PRIVATE KEY-----|[a-f0-9]{64}|<Buffer [a-f0-9]{2} /i.test(output.toString()),
    'CLI printed a private key marker, 64-digit hex value or buffer dump');
  return { status, output };
}

function snapshot(dir) {
  assert.ok(lstatSync(dir).isDirectory());
  assert.deepEqual(readdirSync(dir).sort(), names);
  return Object.fromEntries(names.map(name => {
    const file = join(dir, name);
    assert.ok(lstatSync(file).isFile(), `${name} must be a regular file`);
    return [name, readFileSync(file)];
  }));
}

function assertNoSecrets(output, secrets) {
  // Keep the captured output and key material out of assertion diagnostics, even on failure.
  const text = output.toString().replace(/\s+/g, '');
  const lower = text.toLowerCase();
  for (const secret of secrets) {
    assert.ok(!output.includes(secret), 'CLI printed raw key material');
    const hex = secret.toString('hex').match(/.{16}/g);
    const base64 = secret.toString('base64').match(/.{16}/g);
    assert.ok(!hex.some(part => lower.includes(part)), 'CLI printed hex key material');
    assert.ok(!base64.some(part => text.includes(part)), 'CLI printed base64 key material');
  }
}

function generate(dir) {
  const { status, output } = run(dir);
  assert.equal(status, 0, 'pq must succeed for a new directory');
  const files = snapshot(dir);
  const pem = files['mlkem-private.pem'].toString();
  const match = /^-----BEGIN PRIVATE KEY-----\r?\n([A-Za-z0-9+/=\r\n]+)\r?\n-----END PRIVATE KEY-----(?:\r?\n)?$/.exec(pem);
  assert.ok(match, 'expected PKCS#8 PEM');
  const der = Buffer.from(match[1], 'base64');
  const key = createPrivateKey({ key: pem, format: 'pem', type: 'pkcs8' });
  assert.equal(key.asymmetricKeyType, 'ml-kem-1024');
  const capsule = files['mlkem-capsule.bin'];
  assert.equal(capsule.length, 1568);
  assert.ok(capsule.some(byte => byte > 127), 'expected a raw binary capsule, not encoded text');
  const shared = decapsulate(key, capsule);
  assert.equal(shared.length, 32);
  const field = files['field.key'].toString();
  assert.ok(/^[a-f0-9]{64}(?:\r?\n)?$/i.test(field), 'expected 64 hex digits in field.key');
  const secrets = [der, shared, Buffer.from(field.trim(), 'hex')];
  assertNoSecrets(output, secrets);
  return { files, secrets };
}

test('pq writes fresh ML-KEM-1024 and field keys without disclosing secrets on stdout or stderr', t => {
  const root = sandbox(t);
  const first = generate(join(root, 'first keys'));
  const second = generate(join(root, 'second keys'));
  for (const name of names) assert.ok(!first.files[name].equals(second.files[name]), `${name} was reused`);
});

test('pq refuses a populated directory and preserves every original byte', t => {
  const dir = join(sandbox(t), 'keys');
  const { files, secrets } = generate(dir);
  const { status, output } = run(dir);
  assert.ok(status > 0, 'expected nonzero exit for existing keys');
  assertNoSecrets(output, secrets);
  const after = snapshot(dir);
  for (const name of names) assert.ok(after[name].equals(files[name]), `${name} changed on retry`);
});

test('pq refuses even an existing empty directory', t => {
  const dir = join(sandbox(t), 'empty');
  mkdirSync(dir);
  assert.ok(run(dir).status > 0, 'expected nonzero exit for existing directory');
  assert.deepEqual(readdirSync(dir), []);
});

test('pq restricts the directory to 0700 and all files to 0600 on Unix', { skip: process.platform === 'win32' }, t => {
  const dir = join(sandbox(t), 'keys');
  generate(dir);
  assert.equal(lstatSync(dir).mode & 0o777, 0o700);
  for (const name of names) assert.equal(lstatSync(join(dir, name)).mode & 0o777, 0o600, name);
});

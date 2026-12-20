'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { basename, join } = require('node:path');
const { inspect } = require('node:util');

// Replace the environment only for a synchronous call; never copy host key values.
function withEnv(env, fn) {
  const previous = process.env;
  try {
    process.env = env;
    return fn();
  } finally { process.env = previous; }
}

const { readMasterKey, readPQFiles } = withEnv({}, () => require('../lib/vault-files.cjs'));
const shortHex = '00112233445566778899AaBbCcDdEeFf';
const longHex = shortHex + 'FeDcBa98765432100123456789ABCDEF';
// Only the PKCS#8 PEM envelope is under test. The payload is a synthetic marker.
const pemLine = Buffer.from('FAKE-PKCS8-DATA-'.repeat(3)).toString('base64');
const pem = `-----BEGIN PRIVATE KEY-----\n${pemLine}\n-----END PRIVATE KEY-----\n`;
const capsule = Buffer.alloc(1568, 0xa5);
capsule.set([0x20, 0, 0xff, 0x80]);
capsule[capsule.length - 1] = 0x0a;

function fixture(t) {
  const dir = mkdtempSync(join(process.env.PI_SCRATCH_DIR || tmpdir(), 'vf-hidden-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const master = { FIELD_ENCRYPTION_KEY_FILE: join(dir, 'vf-hidden-master.txt') };
  const pq = {
    FIELD_PQ_KEY_FILE: join(dir, 'vf-hidden-key.pem'),
    FIELD_PQ_CAPSULE_FILE: join(dir, 'vf-hidden-capsule.bin'),
  };
  writeFileSync(master.FIELD_ENCRYPTION_KEY_FILE, shortHex);
  writeFileSync(pq.FIELD_PQ_KEY_FILE, pem);
  writeFileSync(pq.FIELD_PQ_CAPSULE_FILE, capsule);
  return { dir, master, pq };
}

function rejects(reader, env, label) {
  assert.throws(() => withEnv(env, reader), error => {
    assert.ok(error instanceof Error, label);
    // Include wrapped filesystem errors and their path properties, not just message.
    const details = inspect(error, { depth: 5 });
    for (const marker of ['vf-hidden-', shortHex.slice(0, 16), pemLine.slice(0, 16)]) {
      assert.ok(!details.includes(marker), `${label}: error disclosed key material or a path`);
    }
    return true;
  }, label);
}

for (const hex of [shortHex, longHex]) {
  test(`readMasterKey decodes ${hex.length} hex characters from the environment or a text file`, t => {
    const { master } = fixture(t);
    writeFileSync(master.FIELD_ENCRYPTION_KEY_FILE, `${hex}\r\n`);
    for (const env of [{ FIELD_ENCRYPTION_KEY: hex }, master]) {
      const key = withEnv(env, readMasterKey);
      assert.ok(Buffer.isBuffer(key));
      assert.deepEqual(key, Buffer.from(hex, 'hex'));
    }
  });
}

test('readMasterKey requires exactly one source, even when both contain the same key', t => {
  const { master } = fixture(t);
  rejects(readMasterKey, {}, 'no master key');
  rejects(readMasterKey, { ...master, FIELD_ENCRYPTION_KEY: shortHex }, 'conflicting sources');
  rejects(readMasterKey, { ...master, FIELD_ENCRYPTION_KEY: '' }, 'empty direct source plus file');
});

test('readMasterKey rejects empty, malformed, truncated and oversized input', t => {
  const { master } = fixture(t);
  for (const value of ['', '  \n', shortHex.slice(0, -1), shortHex + '0', longHex.slice(0, -1),
    longHex + '0', shortHex.slice(0, -1) + 'z', longHex.slice(0, -1) + 'z', shortHex + '\n' + shortHex]) {
    rejects(readMasterKey, { FIELD_ENCRYPTION_KEY: value }, `invalid environment value (${value.length})`);
    writeFileSync(master.FIELD_ENCRYPTION_KEY_FILE, value);
    rejects(readMasterKey, master, `invalid file value (${value.length})`);
  }
  writeFileSync(master.FIELD_ENCRYPTION_KEY_FILE, Buffer.alloc(32, 0xff));
  rejects(readMasterKey, master, 'binary rather than hex text');
  writeFileSync(master.FIELD_ENCRYPTION_KEY_FILE, shortHex.padEnd(1025));
  rejects(readMasterKey, master, 'oversized file before trimming');
});

test('readPQFiles returns null only for an absent pair and rejects either half alone', t => {
  const { pq } = fixture(t);
  assert.equal(withEnv({}, readPQFiles), null);
  rejects(readPQFiles, { FIELD_PQ_KEY_FILE: pq.FIELD_PQ_KEY_FILE }, 'key alone');
  rejects(readPQFiles, { FIELD_PQ_CAPSULE_FILE: pq.FIELD_PQ_CAPSULE_FILE }, 'capsule alone');
  rejects(readPQFiles, { FIELD_PQ_KEY_FILE: '', FIELD_PQ_CAPSULE_FILE: '' }, 'empty paths');
});

test('readPQFiles preserves the PEM and all 1568 raw capsule bytes as Buffers', t => {
  const { pq } = fixture(t);
  const files = withEnv(pq, readPQFiles);
  assert.ok(Buffer.isBuffer(files.privateKey));
  assert.ok(Buffer.isBuffer(files.capsule));
  assert.deepEqual(files, { privateKey: Buffer.from(pem), capsule });
});

test('readPQFiles rejects malformed, non-PKCS#8 and oversized PEM files', t => {
  const { pq } = fixture(t);
  for (const [label, text] of [
    ['empty', ''], ['unwrapped', pemLine], ['missing footer', pem.split('-----END')[0]],
    ['public key', pem.replaceAll('PRIVATE KEY', 'PUBLIC KEY')],
    ['legacy key', pem.replaceAll('PRIVATE KEY', 'RSA PRIVATE KEY')],
    ['empty body', pem.replace(pemLine, '')],
    ['invalid base64', pem.replace(pemLine, pemLine.slice(0, -1) + '!')],
    ['encrypted key', pem.replaceAll('PRIVATE KEY', 'ENCRYPTED PRIVATE KEY')],
    ['oversized', pem.replace(pemLine, Array(256).fill(pemLine).join('\n'))],
  ]) {
    writeFileSync(pq.FIELD_PQ_KEY_FILE, text);
    rejects(readPQFiles, pq, label);
  }
});

test('readPQFiles rejects empty, short, long and text-encoded capsules', t => {
  const { pq } = fixture(t);
  for (const data of [Buffer.alloc(0), capsule.subarray(1), Buffer.concat([capsule, Buffer.of(0)]),
    capsule.toString('base64')]) {
    writeFileSync(pq.FIELD_PQ_CAPSULE_FILE, data);
    rejects(readPQFiles, pq, `invalid capsule (${data.length} bytes)`);
  }
});

for (const field of ['FIELD_ENCRYPTION_KEY_FILE', 'FIELD_PQ_KEY_FILE', 'FIELD_PQ_CAPSULE_FILE']) {
  test(`${field} rejects directories, missing paths and existing relative files without leaking paths`, t => {
    const { dir, master, pq } = fixture(t);
    const [reader, env] = field in master ? [readMasterKey, master] : [readPQFiles, pq];
    rejects(reader, { ...env, [field]: dir }, 'directory');
    rejects(reader, { ...env, [field]: join(dir, 'vf-hidden-missing') }, 'missing file');
    // A relative file really exists, even if the scratch directory is on another drive.
    const cwd = process.cwd();
    try {
      process.chdir(dir);
      rejects(reader, { ...env, [field]: basename(env[field]) }, 'relative path');
    } finally { process.chdir(cwd); }
  });
}

'use strict';
// Server-only field vault. Both formats: version (4) | key id (16) | IV (12) | ciphertext | GCM tag (16).
const {
  createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey,
  decapsulate, hkdfSync, randomBytes, timingSafeEqual,
} = require('node:crypto');
const { readMasterKey, readPQFiles } = require('./vault-files.cjs');

const idEnd = 20;
const headerEnd = 32;
const tagLength = 16;
const maxSize = 2 * 1024 * 1024;
const binding = 'paofu-field-key-check-v2';
let cached;

function deriveRoot(master, files) {
  if (!files) {
    if (master.length !== 16) throw new Error('A 256-bit field key requires both PQ files');
    return Buffer.from(hkdfSync('sha256', master, 'paofu-field-v2', 'paofu-aes-128-gcm', 16));
  }
  let shared, input;
  try {
    const key = createPrivateKey({ key: files.privateKey, format: 'pem', type: 'pkcs8' });
    if (key.asymmetricKeyType !== 'ml-kem-1024') throw new Error();
    shared = decapsulate(key, files.capsule);
    if (shared.length !== 32) throw new Error();
    // One KEM capsule per deployment, not per cell. The capsule stays outside SQL.
    input = Buffer.concat([master, shared]);
    return Buffer.from(hkdfSync('sha512', input, files.capsule, 'paofu-field-v3:root', 32));
  } catch {
    throw new Error('ML-KEM-1024 key loading failed; check the runtime and PQ key files');
  } finally {
    files.privateKey.fill(0);
    files.capsule.fill(0);
    shared?.fill(0);
    input?.fill(0);
  }
}

function loadKeys(source = 'current') {
  const master = readMasterKey();
  try {
    const files = source === 'legacy' ? null : readPQFiles(source === 'previous' ? 'FIELD_PREVIOUS_PQ' : 'FIELD_PQ');
    if (source === 'previous' && !files) throw new Error('Previous PQ key files required');
    const root = deriveRoot(master, files);
    const mode = files ? 'PFV3' : 'PFV2';
    const id = files
      ? createHash('sha256').update('paofu-field-key-v3').update(root).digest().subarray(0, 16)
      : createHash('sha256').update('paofu-field-key-v2').update(master).digest().subarray(0, 16);
    // Password pepper, unique indexes and receipt tags must survive encryption key rotation.
    const index = Buffer.from(hkdfSync('sha256', master, 'paofu-field-v2', 'paofu-fingerprint-hmac-sha256', 32));
    return { root, index, mode, id, algorithm: files ? 'aes-256-gcm' : 'aes-128-gcm' };
  } finally { master.fill(0); }
}

function dispose(keys) {
  keys.root.fill(0);
  keys.index.fill(0);
}

// Files are immutable for the life of a process. Rotate offline and restart all readers.
function keys() {
  const identity = createHash('sha256').update(JSON.stringify([
    process.env.FIELD_ENCRYPTION_KEY, process.env.FIELD_ENCRYPTION_KEY_FILE,
    process.env.FIELD_PQ_KEY_FILE, process.env.FIELD_PQ_CAPSULE_FILE,
  ])).digest('hex');
  if (cached?.identity !== identity) {
    const next = loadKeys();
    if (cached) dispose(cached);
    cached = { ...next, identity };
  }
  return cached;
}

function vaultMode() { return keys().mode; }
function activeKeyId() { return keys().id.toString('hex'); }

function fingerprint(purpose, value) {
  if (typeof purpose !== 'string' || !purpose || typeof value !== 'string') throw new TypeError('Invalid fingerprint input');
  return createHmac('sha256', keys().index).update(JSON.stringify(['paofu-hmac-v2', purpose, value])).digest('hex');
}

function envelopeKeyId(envelope) {
  if (!Buffer.isBuffer(envelope) || envelope.length < headerEnd + tagLength || envelope.length > headerEnd + tagLength + maxSize ||
      !['PFV2', 'PFV3'].includes(envelope.toString('latin1', 0, 4))) throw new Error('Invalid field envelope');
  return envelope.subarray(4, idEnd).toString('hex');
}

function cipherFor(config, context, header, create) {
  if (typeof context !== 'string' || !context || Buffer.byteLength(context) > 4096) throw new TypeError('Invalid field context');
  const aad = Buffer.concat([header, Buffer.from(context, 'utf8')]);
  const iv = header.subarray(idEnd, headerEnd);
  const key = config.mode === 'PFV3'
    ? Buffer.from(hkdfSync('sha256', config.root, iv, createHash('sha256').update(aad).digest(), 32))
    : config.root;
  try {
    const cipher = create(config.algorithm, key, iv, { authTagLength: tagLength });
    cipher.setAAD(aad);
    return cipher;
  } finally { if (key !== config.root) key.fill(0); }
}

function seal(plaintext, context) {
  if ((!Buffer.isBuffer(plaintext) && typeof plaintext !== 'string') || Buffer.byteLength(plaintext) > maxSize) {
    throw new TypeError('Invalid field input');
  }
  const config = keys();
  const header = Buffer.concat([Buffer.from(config.mode), config.id, randomBytes(12)]);
  const cipher = cipherFor(config, context, header, createCipheriv);
  return Buffer.concat([header, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

function decrypt(config, envelope, context) {
  let output;
  try {
    envelopeKeyId(envelope);
    if (envelope.toString('latin1', 0, 4) !== config.mode || !timingSafeEqual(config.id, envelope.subarray(4, idEnd))) {
      throw new Error();
    }
    const decipher = cipherFor(config, context, envelope.subarray(0, headerEnd), createDecipheriv);
    decipher.setAuthTag(envelope.subarray(-tagLength));
    output = decipher.update(envelope.subarray(headerEnd, -tagLength));
    decipher.final();
    return output;
  } catch {
    output?.fill(0);
    throw new Error('Field authentication failed');
  }
}

function open(envelope, context) { return decrypt(keys(), envelope, context); }
function createBinding() { return seal(fingerprint('binding', binding), binding); }

function verifyProbe(config, probe) {
  const expected = Buffer.from(fingerprint('binding', binding));
  let actual;
  try {
    actual = decrypt(config, probe, binding);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error('Database key mismatch');
  } finally { expected.fill(0); actual?.fill(0); }
}
function assertBinding(probe) { verifyProbe(keys(), probe); }

// A separate, read-only handle is available only after the old database probe authenticates.
function migrationReader(probe) {
  if (vaultMode() !== 'PFV3') throw new Error('Migration requires a PFV3 destination');
  if (envelopeKeyId(probe) === activeKeyId()) {
    assertBinding(probe);
    return { current: true, open, close() {} };
  }
  const config = loadKeys(probe.toString('latin1', 0, 4) === 'PFV2' ? 'legacy' : 'previous');
  try { verifyProbe(config, probe); } catch (error) { dispose(config); throw error; }
  return {
    current: false,
    open: (box, context) => decrypt(config, box, context),
    close: () => dispose(config),
  };
}

module.exports = { seal, open, fingerprint, activeKeyId, envelopeKeyId, createBinding, assertBinding, vaultMode, migrationReader };

'use strict';
// Server-only: shared by the application and the offline import/rotation tools.
const { readFileSync, statSync } = require('node:fs');
const { isAbsolute } = require('node:path');
const {
  createPrivateKey, createPublicKey, createHash, createHmac, createCipheriv, createDecipheriv,
  randomBytes, hkdfSync, encapsulate, decapsulate, timingSafeEqual,
} = require('node:crypto');

// PFV1 | 16-byte key ID | ML-KEM-768 encapsulation | IV | ciphertext | GCM tag
const magic = Buffer.from('PFV1');
const idEnd = 20, kemEnd = idEnd + 1088, headerEnd = kemEnd + 12, tagLength = 16;
const maxSize = 2 * 1024 * 1024;
let cached;

function decode(value, length) {
  if (typeof value !== 'string' || !value.length || value.length > 8192) throw new Error('Invalid key');
  const data = Buffer.from(value, 'base64url');
  if (data.toString('base64url') !== value || (length && data.length !== length)) throw new Error('Invalid key');
  return data;
}

function keyId(publicKey) {
  return createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 32);
}

function parseKeyring(input) {
  const doc = JSON.parse(input);
  if (doc.version !== 1 || !Array.isArray(doc.keys) || !doc.keys.length || doc.keys.length > 32) throw new Error('Invalid keyring');
  const indexKey = decode(doc.indexKey, 32);
  const keys = new Map();
  for (const entry of doc.keys) {
    const bytes = decode(entry.pkcs8);
    let privateKey;
    try { privateKey = createPrivateKey({ key: bytes, type: 'pkcs8', format: 'der' }); }
    finally { bytes.fill(0); }
    if (privateKey.asymmetricKeyType !== 'ml-kem-768') throw new Error('Invalid key type');
    const publicKey = createPublicKey(privateKey);
    const id = keyId(publicKey);
    const salt = decode(entry.salt, 32);
    if (entry.id !== id || keys.has(id) || timingSafeEqual(indexKey, salt)) throw new Error('Invalid key ID');
    const probe = encapsulate(publicKey);
    const recovered = decapsulate(privateKey, probe.ciphertext);
    const valid = timingSafeEqual(probe.sharedKey, recovered);
    probe.sharedKey.fill(0);
    recovered.fill(0);
    if (!valid) throw new Error('Invalid key pair');
    keys.set(id, { privateKey, publicKey, salt });
  }
  if (!keys.has(doc.active)) throw new Error('Unknown active key');
  return { keys, active: doc.active, indexKey };
}

function decodeEnvironmentKeyring(value) {
  if (typeof value !== 'string' || !value.length || value.length > 400000 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error('Invalid environment keyring');
  }
  const bytes = Buffer.from(value, 'base64url');
  try {
    if (bytes.toString('base64url') !== value) throw new Error('Invalid environment keyring');
    return bytes.toString('utf8');
  } finally { bytes.fill(0); }
}

function keyring() {
  const environmentValue = process.env.FIELD_KEYRING?.trim();
  if (environmentValue) {
    if (cached?.source === 'environment' && cached.identity === environmentValue) return cached;
    try {
      cached = { ...parseKeyring(decodeEnvironmentKeyring(environmentValue)), source: 'environment', identity: environmentValue };
      return cached;
    } catch {
      throw new Error('Cannot load FIELD_KEYRING. Check the generated value and Node.js ML-KEM support.');
    }
  }

  const file = process.env.FIELD_KEYRING_FILE;
  if (!file || !isAbsolute(file)) throw new Error('FIELD_KEYRING_FILE must point to a private keyring');
  if (cached?.source === 'file' && cached.identity === file) return cached;
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 300000) throw new Error('Invalid keyring file');
    cached = { ...parseKeyring(readFileSync(file, 'utf8')), source: 'file', identity: file };
    return cached;
  } catch {
    throw new Error('Cannot load field keyring. Check permissions, contents and Node.js ML-KEM support.');
  }
}

function activeKeyId() { return keyring().active; }
function fingerprint(purpose, value) {
  if (typeof purpose !== 'string' || !purpose || typeof value !== 'string') throw new TypeError('Invalid fingerprint input');
  return createHmac('sha256', keyring().indexKey).update(JSON.stringify(['paofu-hmac-v1', purpose, value])).digest('hex');
}

function envelopeKeyId(box) {
  if (!Buffer.isBuffer(box) || box.length < headerEnd + tagLength || box.length > headerEnd + tagLength + maxSize ||
      !box.subarray(0, 4).equals(magic)) throw new Error('Invalid field envelope');
  return box.subarray(4, idEnd).toString('hex');
}

function derive(shared, salt, context) {
  try {
    if (typeof context !== 'string' || !context || Buffer.byteLength(context) > 4096) throw new TypeError('Invalid field context');
    // Independent off-database secret salt: possession of a public key alone cannot mint authenticated rows.
    return Buffer.from(hkdfSync('sha256', shared, salt, `paofu-field-v1:${context}`, 32));
  } finally { shared.fill(0); }
}

function seal(plaintext, context) {
  if ((!Buffer.isBuffer(plaintext) && typeof plaintext !== 'string') || Buffer.byteLength(plaintext) > maxSize) {
    throw new TypeError('Invalid field input');
  }
  const { active, keys } = keyring();
  const key = keys.get(active);
  const { sharedKey, ciphertext } = encapsulate(key.publicKey);
  const dek = derive(sharedKey, key.salt, context);
  try {
    const iv = randomBytes(12);
    const header = Buffer.concat([magic, Buffer.from(active, 'hex'), ciphertext, iv]);
    const cipher = createCipheriv('aes-256-gcm', dek, iv, { authTagLength: tagLength });
    cipher.setAAD(header);
    return Buffer.concat([header, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  } finally { dek.fill(0); }
}

function open(envelope, context) {
  let dek, output;
  try {
    const key = keyring().keys.get(envelopeKeyId(envelope));
    if (!key) throw new Error('Unknown key');
    const shared = decapsulate(key.privateKey, envelope.subarray(idEnd, kemEnd));
    dek = derive(shared, key.salt, context);
    const decipher = createDecipheriv('aes-256-gcm', dek, envelope.subarray(kemEnd, headerEnd), { authTagLength: tagLength });
    decipher.setAAD(envelope.subarray(0, headerEnd));
    decipher.setAuthTag(envelope.subarray(-tagLength));
    output = decipher.update(envelope.subarray(headerEnd, -tagLength));
    decipher.final();
    return output;
  } catch {
    output?.fill(0);
    throw new Error('Field authentication failed');
  } finally { dek?.fill(0); }
}

// An encrypted canary binds both the private key and the stable HMAC key to the database.
const binding = 'paofu-keyring-check-v1';
function createBinding() {
  return seal(fingerprint('binding', binding), binding);
}
function assertBinding(probe, allowPrevious = false) {
  const expected = Buffer.from(fingerprint('binding', binding));
  const actual = open(probe, binding);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected) ||
      (!allowPrevious && envelopeKeyId(probe) !== activeKeyId())) {
    throw new Error('Database and field keyring do not match');
  }
}

module.exports = { seal, open, fingerprint, activeKeyId, envelopeKeyId, keyId, parseKeyring, createBinding, assertBinding };

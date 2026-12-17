'use strict';
// Server-only AES-128-GCM field encryption and keyed fingerprints.
const { createHash, createHmac, createCipheriv, createDecipheriv, randomBytes, hkdfSync, timingSafeEqual } = require('node:crypto');

// PFV2 | 16-byte key ID | 12-byte IV | ciphertext | 16-byte GCM tag
const magic = Buffer.from('PFV2');
const idEnd = 20;
const headerEnd = 32;
const tagLength = 16;
const maxSize = 2 * 1024 * 1024;
let cached;

function keyMaterial() {
  const configured = process.env.FIELD_ENCRYPTION_KEY?.trim();
  if (!configured || !/^[0-9a-fA-F]{32}$/.test(configured)) {
    throw new Error('FIELD_ENCRYPTION_KEY must be a 32-character hexadecimal 128-bit key');
  }
  const identity = configured.toLowerCase();
  if (cached?.identity === identity) return cached;

  const master = Buffer.from(identity, 'hex');
  try {
    const salt = Buffer.from('paofu-field-v2');
    const encryptionKey = Buffer.from(hkdfSync('sha256', master, salt, 'paofu-aes-128-gcm', 16));
    const indexKey = Buffer.from(hkdfSync('sha256', master, salt, 'paofu-fingerprint-hmac-sha256', 32));
    const active = createHash('sha256').update('paofu-field-key-v2').update(master).digest().subarray(0, 16).toString('hex');
    cached = { identity, encryptionKey, indexKey, active };
    return cached;
  } finally { master.fill(0); }
}

function contextBytes(context) {
  if (typeof context !== 'string' || !context || Buffer.byteLength(context) > 4096) {
    throw new TypeError('Invalid field context');
  }
  return Buffer.from(context, 'utf8');
}

function activeKeyId() { return keyMaterial().active; }

function fingerprint(purpose, value) {
  if (typeof purpose !== 'string' || !purpose || typeof value !== 'string') throw new TypeError('Invalid fingerprint input');
  return createHmac('sha256', keyMaterial().indexKey).update(JSON.stringify(['paofu-hmac-v2', purpose, value])).digest('hex');
}

function envelopeKeyId(envelope) {
  if (!Buffer.isBuffer(envelope) || envelope.length < headerEnd + tagLength || envelope.length > headerEnd + tagLength + maxSize ||
      !envelope.subarray(0, 4).equals(magic)) throw new Error('Invalid field envelope');
  return envelope.subarray(4, idEnd).toString('hex');
}

function seal(plaintext, context) {
  if ((!Buffer.isBuffer(plaintext) && typeof plaintext !== 'string') || Buffer.byteLength(plaintext) > maxSize) {
    throw new TypeError('Invalid field input');
  }
  const config = keyMaterial();
  const contextValue = contextBytes(context);
  const iv = randomBytes(12);
  const header = Buffer.concat([magic, Buffer.from(config.active, 'hex'), iv]);
  const cipher = createCipheriv('aes-128-gcm', config.encryptionKey, iv, { authTagLength: tagLength });
  cipher.setAAD(Buffer.concat([header, contextValue]));
  return Buffer.concat([header, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

function open(envelope, context) {
  let output;
  try {
    const config = keyMaterial();
    const id = envelopeKeyId(envelope);
    const expectedId = Buffer.from(config.active, 'hex');
    const actualId = Buffer.from(id, 'hex');
    const matches = timingSafeEqual(expectedId, actualId);
    expectedId.fill(0);
    actualId.fill(0);
    if (!matches) throw new Error('Unknown field key');

    const contextValue = contextBytes(context);
    const iv = envelope.subarray(idEnd, headerEnd);
    const decipher = createDecipheriv('aes-128-gcm', config.encryptionKey, iv, { authTagLength: tagLength });
    decipher.setAAD(Buffer.concat([envelope.subarray(0, headerEnd), contextValue]));
    decipher.setAuthTag(envelope.subarray(-tagLength));
    output = decipher.update(envelope.subarray(headerEnd, -tagLength));
    decipher.final();
    return output;
  } catch {
    output?.fill(0);
    throw new Error('Field authentication failed');
  }
}

const binding = 'paofu-field-key-check-v2';
function createBinding() { return seal(fingerprint('binding', binding), binding); }

function assertBinding(probe) {
  const expected = Buffer.from(fingerprint('binding', binding));
  let actual;
  try {
    actual = open(probe, binding);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected) || envelopeKeyId(probe) !== activeKeyId()) {
      throw new Error('Database and field encryption key do not match');
    }
  } finally {
    expected.fill(0);
    actual?.fill(0);
  }
}

module.exports = { seal, open, fingerprint, activeKeyId, envelopeKeyId, createBinding, assertBinding };

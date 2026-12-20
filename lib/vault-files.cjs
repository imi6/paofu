'use strict';

const fs = require('node:fs');
const path = require('node:path');

const maxMasterBytes = 1024;
const maxPemBytes = 16 * 1024;
const capsuleBytes = 1568;
const readFlags = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0) | (fs.constants.O_NOFOLLOW ?? 0);

function within(directory, file) {
  const relative = path.relative(directory, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function secretPath(file) {
  if (!path.isAbsolute(file) || (process.platform === 'win32' && path.parse(file).root.length === 1)) {
    throw new Error();
  }
  const requested = path.resolve(file);
  const roots = [path.resolve('public'), path.resolve('.next', 'static')];
  if (roots.some(root => within(root, requested))) throw new Error();

  // Secret volumes may use symlinks. Check both the configured path and its actual target.
  const target = fs.realpathSync.native(requested);
  for (const root of roots) {
    if (within(root, target) || (fs.existsSync(root) && within(fs.realpathSync.native(root), target))) {
      throw new Error();
    }
  }
  return target;
}

function readSecretFile(setting, maxBytes, minBytes = 1) {
  let data;
  try {
    const target = secretPath(process.env[setting].trim());
    const expected = fs.statSync(target, { bigint: true });
    if (!expected.isFile() || expected.size < minBytes || expected.size > maxBytes) throw new Error();

    const fd = fs.openSync(target, readFlags);
    try {
      const actual = fs.fstatSync(fd, { bigint: true });
      if (!actual.isFile() || actual.dev !== expected.dev || actual.ino !== expected.ino || actual.size !== expected.size) {
        throw new Error();
      }
      // Bound the read even if the file grows after the size check.
      data = Buffer.alloc(Number(actual.size));
      let offset = 0;
      while (offset < data.length) {
        const count = fs.readSync(fd, data, offset, data.length - offset, null);
        if (!count) throw new Error();
        offset += count;
      }
      if (fs.fstatSync(fd).size !== data.length) throw new Error();
      return data;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    data?.fill(0);
    // Never propagate filesystem errors: they can include the secret path.
    throw new Error(`Invalid or unreadable ${setting}`);
  }
}

function readMasterKey() {
  const direct = process.env.FIELD_ENCRYPTION_KEY;
  const fromFile = process.env.FIELD_ENCRYPTION_KEY_FILE !== undefined;
  if ((direct !== undefined) === fromFile) {
    throw new Error('Set exactly one of FIELD_ENCRYPTION_KEY and FIELD_ENCRYPTION_KEY_FILE');
  }
  const data = fromFile ? readSecretFile('FIELD_ENCRYPTION_KEY_FILE', maxMasterBytes) : null;
  try {
    const hex = (data ? data.toString('utf8') : direct).trim();
    if (!/^(?:[0-9a-fA-F]{32}){1,2}$/.test(hex)) {
      throw new Error('Field master key must contain 32 or 64 hexadecimal characters');
    }
    const master = Buffer.alloc(hex.length / 2);
    master.write(hex, 'hex');
    return master;
  } finally {
    data?.fill(0);
  }
}

// Check only the unencrypted PKCS#8 PEM envelope; the caller validates the key.
function isPrivateKeyPem(data) {
  const lines = data.toString('utf8').trim().split(/\r?\n/);
  if (lines.shift() !== '-----BEGIN PRIVATE KEY-----' || lines.pop() !== '-----END PRIVATE KEY-----') return false;
  const body = lines.join('');
  return !lines.includes('') && body.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(body);
}

function readPQFiles(prefix = 'FIELD_PQ') {
  if (prefix !== 'FIELD_PQ' && prefix !== 'FIELD_PREVIOUS_PQ') throw new Error('Invalid PQ configuration');
  const keySetting = `${prefix}_KEY_FILE`;
  const capsuleSetting = `${prefix}_CAPSULE_FILE`;
  const hasKey = process.env[keySetting] !== undefined;
  const hasCapsule = process.env[capsuleSetting] !== undefined;
  if (!hasKey && !hasCapsule) return null;
  if (!hasKey || !hasCapsule) throw new Error(`Set both ${keySetting} and ${capsuleSetting}`);

  const privateKey = readSecretFile(keySetting, maxPemBytes);
  try {
    if (!isPrivateKeyPem(privateKey)) throw new Error(`${keySetting} must contain a PKCS#8 PEM private key`);
    const capsule = readSecretFile(capsuleSetting, capsuleBytes, capsuleBytes);
    return { privateKey, capsule };
  } catch (error) {
    privateKey.fill(0);
    throw error;
  }
}

module.exports = { readMasterKey, readPQFiles };

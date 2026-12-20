'use strict';
const { randomBytes, generateKeyPairSync, encapsulate, decapsulate, timingSafeEqual } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function generatePq(output) {
  // Resolve the existing parent so a symlink cannot redirect the new directory into the project.
  const target = path.resolve(output);
  const parent = fs.realpathSync.native(path.dirname(target));
  const root = fs.realpathSync.native(path.resolve(__dirname, '..'));
  const relative = path.relative(root, parent);
  if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)) {
    throw new Error('External directory required');
  }
  const dir = path.join(parent, path.basename(target));
  const { privateKey, publicKey } = generateKeyPairSync('ml-kem-1024');
  const { sharedKey, ciphertext } = encapsulate(publicKey);
  let recovered, pem, field, fieldLine;
  try {
    recovered = decapsulate(privateKey, ciphertext);
    if (ciphertext.length !== 1568 || sharedKey.length !== 32 || !timingSafeEqual(sharedKey, recovered)) {
      throw new Error('ML-KEM-1024 self-test failed');
    }
    pem = Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' }));
    field = randomBytes(32);
    fieldLine = Buffer.from(`${field.toString('hex')}\n`, 'ascii');

    fs.mkdirSync(dir, { mode: 0o700 });
    const options = { flag: 'wx', mode: 0o600 };
    fs.writeFileSync(path.join(dir, 'mlkem-private.pem'), pem, options);
    fs.writeFileSync(path.join(dir, 'mlkem-capsule.bin'), ciphertext, options);
    fs.writeFileSync(path.join(dir, 'field.key'), fieldLine, options);
  } finally {
    sharedKey.fill(0);
    recovered?.fill(0);
    ciphertext.fill(0);
    pem?.fill(0);
    field?.fill(0);
    fieldLine?.fill(0);
  }
}

function main([purpose, ...extra]) {
  if (!extra.length && purpose === 'field') {
    console.log(randomBytes(16).toString('hex'));
  } else if (!extra.length && purpose === 'admin') {
    const { Secret } = require('otpauth');
    console.log(new Secret({ size: 20 }).base32);
  } else if (purpose === 'pq' && extra.length === 1 && extra[0].trim()) {
    try {
      generatePq(extra[0]);
      console.log('已生成 ML-KEM-1024 文件。field.key 仅用于新库，旧库请勿替换原 field.key。');
    } catch {
      console.error('生成失败。请使用 Node.js 24.13+ 和项目外尚不存在的新目录。请勿使用不完整的文件。');
      process.exitCode = 1;
    }
  } else {
    console.log('node scripts/security-keys.cjs field | admin | pq <external-new-dir>');
    if (purpose !== '--help') process.exitCode = 1;
  }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { main };

'use strict';
const { generateKeyPairSync, randomBytes } = require('node:crypto');
const { readFileSync, realpathSync, writeFileSync } = require('node:fs');
const { dirname, basename, isAbsolute, join, relative, resolve, sep } = require('node:path');
const { keyId, parseKeyring } = require('../lib/field-vault.cjs');

function generateKeyring(previous) {
  if (previous) parseKeyring(previous);
  const doc = previous ? JSON.parse(previous) : { version: 1, indexKey: randomBytes(32).toString('base64url'), keys: [] };
  const { privateKey, publicKey } = generateKeyPairSync('ml-kem-768');
  const id = keyId(publicKey);
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'der' });
  try {
    doc.keys.push({ id, pkcs8: pkcs8.toString('base64url'), salt: randomBytes(32).toString('base64url') });
    doc.active = id;
    const result = JSON.stringify(doc) + '\n';
    parseKeyring(result);
    return result;
  } finally { pkcs8.fill(0); }
}

function privateOutput(path, contents) {
  if (!path || !isAbsolute(path)) throw new Error('Use an absolute output path');
  const dir = realpathSync(dirname(path));
  const rel = relative(realpathSync(resolve(__dirname, '..')), dir);
  if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) throw new Error('Write keys outside the project');
  writeFileSync(join(dir, basename(path)), contents, { flag: 'wx', mode: 0o600 });
}

function environmentKeyring(existingPath) {
  const contents = existingPath ? readFileSync(existingPath, 'utf8') : generateKeyring();
  parseKeyring(contents);
  return Buffer.from(contents.trim(), 'utf8').toString('base64url');
}

function main([action, first, second, ...extra]) {
  if (action === 'env' && !second && !extra.length) {
    console.log(environmentKeyring(first));
    return;
  } else if (!extra.length && first && !second && action === 'init') {
    privateOutput(first, generateKeyring());
  } else if (!extra.length && first && second && action === 'rotate') {
    privateOutput(second, generateKeyring(readFileSync(first, 'utf8')));
  } else if (!extra.length && first && !second && action === 'admin') {
    const { Secret } = require('otpauth');
    privateOutput(first, `${new Secret({ size: 20 }).base32}\n`);
  } else {
    console.log('npm run security:keys -- env [existing-keyring] | init <absolute-output> | rotate <existing> <absolute-output> | admin <absolute-output>');
    if (action !== '--help') process.exitCode = 1;
    return;
  }
  console.log('已生成独立密钥文件。请限制读取权限，离线备份，不要提交、复制到聊天或随数据库分发。');
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    console.error(error.code === 'EEXIST' ? '文件已存在，未覆盖。' : '生成失败，请检查 Node 版本、库外绝对路径、目录权限及原密钥文件。');
    process.exitCode = 1;
  }
}
module.exports = { generateKeyring };

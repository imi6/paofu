'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { encapsulate, generateKeyPairSync, randomBytes } = require('node:crypto');
const { mkdtempDisposableSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { basename, join } = require('node:path');
const { format } = require('node:util');
const { connectionOptions } = require('../lib/mysql-config.cjs');

function offlineConfig(t) {
  const dir = mkdtempDisposableSync(join(process.env.PI_SCRATCH_DIR || tmpdir(), 'rekey-cli-'));
  t.after(() => dir.remove());
  const env = {
    NODE_ENV: 'test', MYSQL_HOST: 'offline.invalid', MYSQL_DATABASE: 'offline_test',
    MYSQL_USER: 'offline_cli', MYSQL_PASSWORD: 'offline_dummy_db_password',
    FIELD_ENCRYPTION_KEY: randomBytes(16).toString('hex'),
    FIELD_PQ_KEY_FILE: join(dir.path, 'offline-private.pem'),
    FIELD_PQ_CAPSULE_FILE: join(dir.path, 'offline-capsule.bin'),
  };
  const { privateKey, publicKey } = generateKeyPairSync('ml-kem-1024');
  const { ciphertext, sharedKey } = encapsulate(publicKey);
  sharedKey.fill(0);
  writeFileSync(env.FIELD_PQ_KEY_FILE, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  writeFileSync(env.FIELD_PQ_CAPSULE_FILE, ciphertext, { mode: 0o600 });
  t.mock.property(process, 'env', env);
  return env;
}

async function invoke(args, connect) {
  const { run } = require('../scripts/rekey.cjs');
  const lines = [];
  const print = (...values) => lines.push(format(...values));
  const code = await run(args, { connect, log: print, error: print });
  assert.ok(Number.isInteger(code));
  return { code, text: lines.join('\n') };
}

function assertSafeFailure({ code, text }, env) {
  assert.notEqual(code, 0);
  assert.ok(text.trim(), 'expected a diagnostic');
  for (const value of [env.MYSQL_PASSWORD, env.FIELD_ENCRYPTION_KEY, basename(env.FIELD_PQ_KEY_FILE),
    basename(env.FIELD_PQ_CAPSULE_FILE), 'rekey-cli-', 'BEGIN PRIVATE KEY', 'RAW_DRIVER_ERROR',
    'ENOENT', 'node:fs', 'rekey.cjs:', 'rekey-cli.test.cjs:']) {
    assert.ok(!text.includes(value), 'CLI exposed a credential, path or raw exception');
  }
}

test('rekey --help 无需配置或连接即可说明写入开关', async t => {
  t.mock.property(process, 'env', {});
  const connect = t.mock.fn(() => { throw new Error('unexpected connection'); });
  const { code, text } = await invoke(['--help'], connect);
  assert.equal(code, 0);
  assert.match(text, /--apply/);
  assert.equal(connect.mock.callCount(), 0);
});

test('rekey 拒绝未知、重复或混用的参数，不尝试连接', async t => {
  offlineConfig(t);
  const connect = t.mock.fn(() => { throw new Error('unexpected connection'); });
  for (const args of [['--unknown'], ['apply'], ['--apply=true'], ['--apply', '--unknown'],
    ['--apply', '--apply'], ['--help', '--help'], ['--help', '--apply'], ['--apply', '--help']]) {
    assert.notEqual((await invoke(args, connect)).code, 0, args.join(' '));
    assert.equal(connect.mock.callCount(), 0, args.join(' '));
  }
});

test('rekey 预检和提交均隐藏连接异常、凭据及密钥路径', async t => {
  const env = offlineConfig(t);
  for (const args of [[], ['--apply']]) {
    const connect = t.mock.fn(async () => {
      throw new Error(`RAW_DRIVER_ERROR ${env.MYSQL_PASSWORD} ${env.FIELD_ENCRYPTION_KEY} ${env.FIELD_PQ_KEY_FILE}`);
    });
    assertSafeFailure(await invoke(args, connect), env);
    assert.equal(connect.mock.callCount(), 1);
  }
});

test('rekey 配置指向不存在的 CA 文件时不泄露文件路径或系统异常', async t => {
  const env = offlineConfig(t);
  env.MYSQL_CA_FILE = `${env.FIELD_PQ_KEY_FILE}.missing`;
  // Exercise the same local config read as the driver, without opening a socket.
  const result = await invoke([], () => connectionOptions(env));
  assertSafeFailure(result, env);
});

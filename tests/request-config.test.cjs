'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { poolOptions, connectionOptions } = require('../lib/mysql-config.cjs');
const { readLimitedText, clientAddress } = require('../lib/request-body.ts');

test('MySQL configuration separates runtime credentials and verifies remote TLS by default', () => {
  const env = { MYSQL_HOST: 'db.example.org', MYSQL_DATABASE: 'paofu', MYSQL_USER: 'site', MYSQL_PASSWORD: randomBytes(24).toString('hex') };
  const options = poolOptions(env);
  assert.equal(options.ssl.verifyIdentity, true);
  assert.equal(options.ssl.rejectUnauthorized, true);
  assert.equal(options.multipleStatements, false);
  assert.equal(options.allowPublicKeyRetrieval, false);
  assert.ok(options.flags.includes('-LOCAL_FILES'));
  assert.ok(options.queueLimit > 0);
  for (const change of [{ MYSQL_TLS: 'local' }, { MYSQL_USER: 'root' }, { MYSQL_DATABASE: 'sys' },
    { MYSQL_PASSWORD: '' }, { MYSQL_PORT: '0' }, { MYSQL_POOL_SIZE: '1000' }]) {
    assert.throws(() => poolOptions({ ...env, ...change }));
  }
  assert.throws(() => connectionOptions({ DATABASE_PATH: ':memory:' }));
  const local = connectionOptions({ ...env, MYSQL_HOST: 'localhost', MYSQL_SOCKET: '/run/mysqld/mysqld.sock', MYSQL_TLS: 'local' });
  assert.ok(local.socketPath);
});

test('request limits count UTF-8 bytes even without a length header', async () => {
  const make = () => new Request('https://example.org', { method: 'POST', body: '甲乙' });
  assert.equal(await readLimitedText(make(), 6), '甲乙');
  await assert.rejects(readLimitedText(make(), 5), RangeError);
  await assert.rejects(readLimitedText(new Request('https://example.org', { headers: { 'content-length': '10' } }), 8), RangeError);
});

test('only an explicitly trusted proxy supplies the rate-limit address', t => {
  const h = new Headers({ 'X-Real-IP': '192.0.2.1' });
  t.after(() => { delete process.env.TRUST_PROXY; });
  assert.equal(clientAddress(h), 'unknown');
  process.env.TRUST_PROXY = 'true';
  assert.equal(clientAddress(h), '192.0.2.1');
  h.set('x-real-ip', 'invalid');
  assert.equal(clientAddress(h), 'unknown');
});

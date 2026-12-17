const test = require('node:test');
const assert = require('node:assert/strict');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const { turnstileSiteKey, verifyTurnstile } = require('../lib/turnstile.ts');
const { saveAdminSecurityConfig } = require('../lib/admin-security-settings.ts');

const config = {
  TURNSTILE_SITE_KEY: 'fixture-site',
  TURNSTILE_SECRET_KEY: 'fixture-secret',
  TURNSTILE_HOSTNAME: 'login.example.test',
};
async function configure(value = config) {
  return saveAdminSecurityConfig({
    turnstileSiteKey: value.TURNSTILE_SITE_KEY || '',
    turnstileSecret: value.TURNSTILE_SECRET_KEY || '',
    turnstileHostname: value.TURNSTILE_HOSTNAME || '',
    adminTotpSecret: '', adminTotpCode: '', currentAdminTotpCode: '', disableTurnstile: value.disable === true,
  });
}
const original = new Map(['NODE_ENV', ...Object.keys(config)].map(key => [key, process.env[key]]));
const success = { success: true, hostname: config.TURNSTILE_HOSTNAME, action: 'member_auth' };
const verify = () => verifyTurnstile('sample-response', 'member_auth', '192.0.2.1');

test.beforeEach(async t => {
  await resetDatabase();
  process.env.NODE_ENV = 'production';
  await configure();
  t.mock.method(globalThis, 'fetch', async () => Response.json(success));
});

test.afterEach(() => {
  for (const [key, value] of original) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test('an entirely unconfigured dashboard setting disables Turnstile in every environment', async () => {
  await configure({ disable: true });
  for (const mode of ['production', 'test']) {
    process.env.NODE_ENV = mode;
    assert.equal(await turnstileSiteKey(), null);
    assert.equal(await verify(), true);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('production rejects dummy sitekeys, dummy secrets and accidental secret reuse', async () => {
  for (const override of [
    { TURNSTILE_SITE_KEY: '1x00000000000000000000AA' },
    { TURNSTILE_SITE_KEY: '3x00000000000000000000FF' },
    { TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA' },
    { TURNSTILE_SECRET_KEY: '2x0000000000000000000000000000000AA' },
    { TURNSTILE_SECRET_KEY: '3x0000000000000000000000000000000AA' },
  ]) {
    await configure({ disable: true });
    await configure({ ...config, ...override });
    assert.equal(await turnstileSiteKey(), null);
    assert.equal(await verify(), false);
  }
  await configure({ disable: true });
  await assert.rejects(configure({ ...config, TURNSTILE_SITE_KEY: config.TURNSTILE_SECRET_KEY }));
  assert.equal(fetch.mock.callCount(), 0);
});

test('configured development still calls Siteverify with dummy credentials', async () => {
  process.env.NODE_ENV = 'development';
  await configure({ ...config, TURNSTILE_SITE_KEY: '1x00000000000000000000AA', TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA' });
  assert.equal(await turnstileSiteKey(), '1x00000000000000000000AA');
  assert.equal(await verify(), true);
  fetch.mock.mockImplementation(async () => Response.json({ ...success, success: false }));
  assert.equal(await verify(), false);
  assert.equal(fetch.mock.callCount(), 2);
});

test('posts only to Siteverify with a 5s timeout and no redirects or caching', async t => {
  const timeout = t.mock.method(AbortSignal, 'timeout');
  await configure({ ...config, TURNSTILE_HOSTNAME: 'LOGIN.EXAMPLE.TEST' });
  assert.equal(await turnstileSiteKey(), config.TURNSTILE_SITE_KEY);
  assert.equal(await verify(), true);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.equal(init.cache, 'no-store');
  assert.deepEqual(timeout.mock.calls[0].arguments, [5000]);
  assert.equal(init.signal, timeout.mock.calls[0].result);
  assert.deepEqual(Object.fromEntries(init.body), {
    secret: config.TURNSTILE_SECRET_KEY, response: 'sample-response', remoteip: '192.0.2.1',
  });
});

test('invalid input is rejected locally; 2048 characters are allowed', async () => {
  for (const token of [undefined, null, {}, [], 1, '', '  ', 'a\nb', 'x'.repeat(2049)]) {
    assert.equal(await verifyTurnstile(token, 'member_auth', ''), false);
  }
  assert.equal(await verifyTurnstile('sample-response', 'invalid', ''), false);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(await verifyTurnstile('x'.repeat(2048), 'member_auth', 'unknown'), true);
  assert.equal(fetch.mock.calls[0].arguments[1].body.has('remoteip'), false);
});

test('requires explicit success and matching hostname and action for each flow', async () => {
  for (const delta of [
    { success: false }, { success: 'true' }, { hostname: undefined }, { hostname: 12 },
    { hostname: 'other.login.example.test' }, { action: undefined }, { action: 'admin_login' },
  ]) {
    fetch.mock.mockImplementation(async () => Response.json({ ...success, ...delta }));
    assert.equal(await verify(), false);
  }
  assert.equal(await verifyTurnstile('sample-response', 'admin_login', '::1'), true);
});

test('HTTP, JSON, timeout and transport errors fail closed without logging', async t => {
  const logs = ['log', 'warn', 'error'].map(key => t.mock.method(console, key, () => {}));
  for (const reply of [
    async () => Response.json(success, { status: 503 }),
    async () => Response.json(null),
    async () => new Response('invalid JSON'),
    async () => { throw new DOMException('timeout', 'TimeoutError'); },
    async () => { throw new Error('fixture-secret sample-response'); },
  ]) {
    fetch.mock.mockImplementation(reply);
    assert.equal(await verify(), false);
  }
  for (const log of logs) assert.equal(log.mock.callCount(), 0);
});

test('one successful redemption per token across workers; only a short-lived digest is kept', async () => {
  const results = await Promise.all([verify(), verify(), verify()]);
  assert.equal(results.filter(Boolean).length, 1);
  const rows = await db.prepare('SELECT token_hash, expires_at FROM turnstile_redemptions').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].token_hash.length, 32);
  assert.equal(rows[0].token_hash.includes('sample-response'), false);
  assert.ok(rows[0].expires_at > Date.now() && rows[0].expires_at <= Date.now() + 300000);
  await db.exec('UPDATE turnstile_redemptions SET expires_at=0');
  assert.equal(await verifyTurnstile('another-response', 'member_auth', 'unknown'), true);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM turnstile_redemptions').get()).n, 1);
});

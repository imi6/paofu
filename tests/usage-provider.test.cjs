const test = require('node:test');
const assert = require('node:assert/strict');
const { readUsage, usageConfig } = require('../lib/usage-provider.ts');

const config = {
  AGENTDATA_SUPPLIER_TOKEN: 'fixture-only-token',
  AGENTDATA_USAGE_FIELD: 'data.daily.total',
  AGENTDATA_USAGE_TIMEZONE: 'Asia/Shanghai',
  AGENTDATA_USAGE_UNIT: '千次',
};
const account = 'fixture_account-42';
const valid = '{"data":{"daily":{"total":"12.3401"}}}';
const at = Date.parse('2026-01-01T17:00:00Z');
const readBody = body => readUsage(account, async () => new Response(body));

test.beforeEach(t => {
  Object.assign(process.env, config);
  t.mock.method(Date, 'now', () => at);
  t.mock.method(globalThis, 'fetch', async () => new Response(valid));
});
test.afterEach(() => {
  for (const key of Object.keys(config)) delete process.env[key];
});

test('configuration is explicit, validated, and never includes the bearer token', async () => {
  assert.deepEqual(usageConfig(), { timeZone: 'Asia/Shanghai', unitText: '千次', field: 'data.daily.total' });
  for (const key of Object.keys(config)) {
    delete process.env[key];
    assert.equal(usageConfig(), null);
    await assert.rejects(readUsage(account));
    process.env[key] = config[key];
  }
  for (const override of [
    { AGENTDATA_USAGE_TIMEZONE: 'Bad/Zone' }, { AGENTDATA_USAGE_UNIT: '  ' },
    { AGENTDATA_USAGE_UNIT: 'x'.repeat(41) }, { AGENTDATA_SUPPLIER_TOKEN: 'bad\nheader' },
    ...['', 'a..b', 'a[0]', 'data.__proto__.x', 'constructor.prototype'].map(AGENTDATA_USAGE_FIELD => ({ AGENTDATA_USAGE_FIELD })),
  ]) {
    Object.assign(process.env, config, override);
    assert.equal(usageConfig(), null);
    await assert.rejects(readUsage(account));
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('only GETs the selected account today with a timeout, no redirects or caching', async t => {
  const timeout = t.mock.method(AbortSignal, 'timeout');
  assert.deepEqual(await readUsage(account), { day: '2026-01-02', at, units: 123401 });
  assert.equal(fetch.mock.callCount(), 1);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(url, `https://web.agentdata.vip/api/supplier/accounts/${account}/usage?range=today`);
  assert.equal(init.method, 'GET');
  assert.equal(init.body, undefined);
  assert.equal(init.redirect, 'error');
  assert.equal(init.cache, 'no-store');
  assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${config.AGENTDATA_SUPPLIER_TOKEN}`);
  assert.deepEqual(timeout.mock.calls[0].arguments, [5000]);
  assert.equal(init.signal, timeout.mock.calls[0].result);
});

test('invalid account identifiers fail locally', async () => {
  for (const id of [null, 42, '', ' ', '..', 'a/b', 'a\\b', 'a%2Fb', 'a?b', 'a#b', 'a\nb', 'a'.repeat(129)]) {
    await assert.rejects(readUsage(id));
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('reads only the configured decimal string or exact numeric token, including an explicit zero', async () => {
  process.env.AGENTDATA_USAGE_FIELD = 'value';
  for (const [raw, units] of [['0', 0], ['"0.0001"', 1], ['12.3456', 123456], ['999999999.9999', 9999999999999]]) {
    assert.deepEqual(await readBody(`{"value":${raw},"total":80}`), { day: '2026-01-02', at, units });
  }
  for (const raw of ['null', 'true', '[]', '{}', '""', '"abc"', '-1', '1.00001', '1.00000000000000001', '1000000000', '1e-999']) {
    await assert.rejects(readBody(`{"value":${raw}}`));
  }
});

test('missing or invalid responses, redirects and HTTP errors never become zero', async () => {
  for (const body of ['not JSON', '', 'null', '{"total":0}', '{"data":{"daily":0}}', '{"data.daily.total":0}']) {
    await assert.rejects(readBody(body));
  }
  for (const status of [206, 302, 401, 429, 500]) {
    await assert.rejects(readUsage(account, async () => new Response(valid, { status })));
  }
  const followed = Object.defineProperty(new Response(valid), 'redirected', { value: true });
  await assert.rejects(readUsage(account, async () => followed));
});

test('rejects oversized headers and limits the actual streamed byte count, cancelling unread data', async () => {
  await assert.rejects(readUsage(account, async () => new Response(valid, { headers: { 'Content-Length': '65537' } })));
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(Buffer.alloc(65536, ' '));
      controller.enqueue(Buffer.from(valid));
    },
    cancel() { cancelled = true; },
  });
  await assert.rejects(readUsage(account, async () => new Response(stream, { headers: { 'Content-Length': '1' } })));
  assert.equal(cancelled, true);
});

test('a request crossing the configured reset midnight is rejected', async () => {
  const midnight = Date.parse('2026-01-01T16:00:00Z');
  Date.now.mock.mockImplementation(() => midnight - 1);
  await assert.rejects(readUsage(account, async () => {
    Date.now.mock.mockImplementation(() => midnight);
    return new Response(valid);
  }));
});

test('errors do not disclose the account, bearer token or upstream diagnostics', async () => {
  const sensitive = `${account} ${config.AGENTDATA_SUPPLIER_TOKEN}`;
  for (const fetcher of [
    async () => { throw new Error(sensitive); },
    async () => new Response(sensitive),
    async () => Response.json({ data: { daily: { total: sensitive } } }),
  ]) {
    await assert.rejects(readUsage(account, fetcher), error => {
      assert.equal(error.cause, undefined);
      assert.ok(!error.stack.includes(account));
      assert.ok(!error.stack.includes(config.AGENTDATA_SUPPLIER_TOKEN));
      return true;
    });
  }
});

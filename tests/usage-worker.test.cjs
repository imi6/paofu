'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const { saveStation, getStation, DataValidationError, VersionConflictError } = require('../lib/db.ts');
const { createMeter, listMeters, syncMeter, stopMeter } = require('../lib/usage-meters.ts');
const { pollDueMeters } = require('../lib/usage-worker.ts');

const config = {
  AGENTDATA_SUPPLIER_TOKEN: 'worker-fixture-only',
  AGENTDATA_USAGE_FIELD: 'daily.total',
  AGENTDATA_USAGE_TIMEZONE: 'Asia/Shanghai',
  AGENTDATA_USAGE_UNIT: '千次',
};
const start = Date.parse('2026-04-01T17:00:00Z'); // 上游已是 4 月 2 日
const reading = total => Response.json({ daily: { total } });
let now, counters, station;

test.beforeEach(async t => {
  await resetDatabase();
  now = start;
  counters = { 'feed-alice': '10', 'feed-bob': '20' };
  Object.assign(process.env, config);
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async url => {
    const account = new URL(url).pathname.split('/').at(-2);
    const value = counters[account];
    return value === null ? new Response('offline', { status: 503 }) : reading(value);
  });
  station = await saveStation({
    name: '示例台', serviceTypes: ['coding'], modelTags: ['demo'], modelDescription: '', accountTags: [],
    requirementText: '', publicNote: '', internalNote: '', sortOrder: 1, collectionStatus: 'collecting',
    publicationStatus: 'published', quotes: [{ id: 'q', label: '标准', amount: '2', unitText: '千次' }],
  }, 'fixture');
  await db.exec(`INSERT INTO members (id, name, telegram_id, last_active_at) VALUES
    ('alice', 'Alice', '1001', ''), ('bob', 'Bob', '1002', '')`);
  await db.prepare(`INSERT INTO inventory_seats (code, added_at, member_id, claimed_station_id, claimed_station_name, claimed_at)
    VALUES ('A1', '', 'alice', ?, '示例台', ''), ('B1', '', 'bob', ?, '示例台', '')`).run(station.id, station.id);
});
test.afterEach(() => {
  for (const key of Object.keys(config)) delete process.env[key];
});

function open(memberId = 'alice') {
  return createMeter({
    source: 'agentdata', memberId, stationId: station.id, quoteId: 'q',
    accountId: `feed-${memberId}`, tiers: '', initial: '999',
  }, 'fixture');
}
async function meter(memberId = 'alice') {
  const rows = await listMeters(memberId);
  assert.equal(rows.length, 1);
  return rows[0];
}
function reprice() {
  return saveStation({ ...station, quotes: [{ ...station.quotes[0], amount: '3' }] }, 'fixture');
}
function charges(row) {
  const [day] = row.days;
  return [day.usageUnits, day.cny, day.segments.map(s => [s.fromUnits, s.toUnits, s.amount])];
}

// 只阻塞第一个请求：第二个操作在它取到版本、尚未返回读数时完成，不靠 sleep 猜顺序。
async function whileFetching(first, delayedTotal, concurrent) {
  const entered = Promise.withResolvers();
  const reply = Promise.withResolvers();
  fetch.mock.mockImplementationOnce(() => {
    entered.resolve();
    return reply.promise;
  });
  const pending = first();
  try {
    await Promise.race([entered.promise, pending.then(() => assert.fail('未发起预期的上游请求'))]);
    await concurrent();
  } finally {
    reply.resolve(reading(delayedTotal));
    await pending;
  }
}

test('缺配置、报价单位不符不请求，首读失败不开表；成功只记录真实基线，不计入今日费用', async () => {
  delete process.env.AGENTDATA_SUPPLIER_TOKEN;
  await assert.rejects(open(), DataValidationError);
  Object.assign(process.env, config, { AGENTDATA_USAGE_UNIT: '次' });
  await assert.rejects(open(), DataValidationError);
  assert.equal(fetch.mock.callCount(), 0);
  Object.assign(process.env, config);
  counters['feed-alice'] = null;
  await assert.rejects(open(), DataValidationError);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(await listMeters(), []);

  counters['feed-alice'] = '10.1256';
  await open();
  const row = await meter();
  assert.deepEqual([row.source, row.day, row.at, row.units, row.state, row.revision],
    ['agentdata', '2026-04-02', start, 101256, 'active', 1]);
  assert.deepEqual(charges(row), [0, '0.00', []]);
  assert.doesNotMatch(JSON.stringify(row), /feed-alice|worker-fixture-only|daily\.total/);
  assert.deepEqual(await listMeters('bob'), []);
});

test('配置缺失或漂移、HTTP 失败和缺字段均保留上次读数与费用；恢复后只补真实增量', async () => {
  await open();
  counters['feed-alice'] = '12';
  now += 60_000;
  assert.equal(await pollDueMeters(), 1);
  const good = await meter();
  assert.deepEqual(charges(good), [20_000, '4.00', [[100_000, 120_000, '2']]]);

  async function failedPoll(issue) {
    now += 60_000;
    assert.equal(await pollDueMeters(), 1);
    const row = await meter();
    assert.deepEqual([row.state, row.issue, row.units, row.at, row.lastAttempt, row.reviewUnits],
      ['review', issue, 120_000, good.at, now, null]);
    assert.deepEqual(row.days, good.days);
    assert.equal(await pollDueMeters(), 0);
  }
  delete process.env.AGENTDATA_SUPPLIER_TOKEN;
  await failedPoll('config');
  for (const override of [{ AGENTDATA_USAGE_UNIT: '次' }, { AGENTDATA_USAGE_FIELD: 'daily.other' },
    { AGENTDATA_USAGE_TIMEZONE: 'UTC' }]) {
    Object.assign(process.env, config, override);
    await failedPoll('config');
  }
  assert.equal(fetch.mock.callCount(), 2);
  Object.assign(process.env, config);
  counters['feed-alice'] = null;
  await failedPoll('fetch');
  delete counters['feed-alice'];
  await failedPoll('fetch');
  counters['feed-alice'] = '15.5';
  now += 60_000;
  assert.equal(await pollDueMeters(), 1);
  const recovered = await meter();
  assert.deepEqual([recovered.state, recovered.issue, recovered.units], ['active', null, 155_000]);
  assert.deepEqual(charges(recovered), [55_000, '11.00', [[100_000, 155_000, '2']]]);
});

test('分钟边界只租给一个 worker；请求未完成也不能重复领取，停表后不再轮询', async () => {
  const id = await open();
  now += 59_999;
  assert.equal(await pollDueMeters(), 0);
  now++;
  await whileFetching(async () => assert.equal(await pollDueMeters(), 1), '11', async () => {
    assert.deepEqual(await Promise.all([pollDueMeters(), pollDueMeters()]), [0, 0]);
    assert.equal((await meter()).units, 100_000);
    now += 2_000; // Time spent waiting on the provider must not shift the next minute.
  });
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal((await meter()).units, 110_000);
  now += 57_999;
  assert.equal(await pollDueMeters(), 0);
  counters['feed-alice'] = '12';
  now++;
  assert.deepEqual((await Promise.all([pollDueMeters(), pollDueMeters()])).sort(), [0, 1]);
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal((await meter()).revision, 3);
  await stopMeter(id);
  now += 60_000;
  assert.equal(await pollDueMeters(), 0);
  assert.equal(fetch.mock.callCount(), 4);
});

test('租约到期可重新领取；旧 worker 的迟到读数即使更大也不能覆盖新版本', async () => {
  await open();
  now += 60_000;
  await whileFetching(async () => assert.equal(await pollDueMeters(), 1), '90', async () => {
    now += 59_999;
    assert.equal(await pollDueMeters(), 0);
    now++;
    counters['feed-alice'] = '14';
    assert.equal(await pollDueMeters(), 1);
  });
  const row = await meter();
  assert.deepEqual([row.revision, row.units, row.state], [2, 140_000, 'active']);
  assert.deepEqual(charges(row), [40_000, '8.00', [[100_000, 140_000, '2']]]);
});

test('明确清零与跨日都需核对：不猜终值，后续轮询不覆盖待核证据', async () => {
  await open();
  counters['feed-alice'] = '0';
  now += 60_000;
  assert.equal(await pollDueMeters(), 1);
  const alice = await meter();
  assert.deepEqual([alice.state, alice.issue, alice.units, alice.reviewUnits], ['review', 'rollback', 100_000, 0]);
  await open('bob');
  counters['feed-bob'] = '1';
  now += 86_400_000;
  assert.equal(await pollDueMeters(), 1);
  const bob = await meter('bob');
  assert.deepEqual([bob.issue, bob.day, bob.units, bob.reviewDay, bob.reviewUnits],
    ['rollover', '2026-04-02', 200_000, '2026-04-03', 10_000]);
  assert.deepEqual(charges(bob), [0, '0.00', []]);
  now += 60_000;
  assert.equal(await pollDueMeters(), 0);
  assert.deepEqual(await meter(), alice);
  assert.deepEqual(await meter('bob'), bob);
  assert.equal(fetch.mock.callCount(), 4);
});

test('同报价两账号之一采样失败时全台不切价；重试重新采样，两边均按各自边界分段', async () => {
  await open();
  await open('bob');
  const before = await meter();
  counters['feed-alice'] = '12';
  counters['feed-bob'] = null;
  now += 10_000;
  await assert.rejects(reprice(), DataValidationError);
  assert.equal(fetch.mock.callCount(), 4);
  assert.deepEqual(await getStation(station.id), station);
  assert.deepEqual(await meter(), before);
  const failed = await meter('bob');
  assert.deepEqual([failed.state, failed.issue, failed.amount, failed.units], ['review', 'fetch', '2', 200_000]);
  assert.deepEqual(charges(failed), [0, '0.00', []]);
  assert.deepEqual(await db.prepare("SELECT meter_id FROM usage_readings WHERE reason='price'").all(), []);

  counters['feed-alice'] = '13';
  counters['feed-bob'] = '24';
  now += 10_000;
  await reprice();
  assert.equal((await getStation(station.id)).quotes[0].amount, '3');
  for (const row of await listMeters()) assert.deepEqual([row.amount, row.state, row.issue], ['3', 'active', null]);
  counters['feed-alice'] = '15';
  counters['feed-bob'] = '25';
  now += 60_000;
  assert.equal(await pollDueMeters(), 2);
  assert.deepEqual(charges(await meter()), [50_000, '12.00', [[100_000, 130_000, '2'], [130_000, 150_000, '3']]]);
  assert.deepEqual(charges(await meter('bob')), [50_000, '11.00', [[200_000, 240_000, '2'], [240_000, 250_000, '3']]]);
});

test('调价先提交：迟到的同步不得以旧 revision 写入增量或改回旧价', async () => {
  const id = await open();
  now += 10_000;
  counters['feed-alice'] = '12';
  await whileFetching(() => assert.rejects(syncMeter(id), VersionConflictError), '18', reprice);
  const row = await meter();
  assert.deepEqual([row.revision, row.amount, row.units, row.state], [2, '3', 120_000, 'active']);
  assert.deepEqual(charges(row), [20_000, '4.00', [[100_000, 120_000, '2']]]);
});

test('同步先提交：即使站点版本未变，旧 revision 的调价也必须整笔回滚', async () => {
  const id = await open();
  now += 10_000;
  counters['feed-alice'] = '12';
  await whileFetching(() => assert.rejects(reprice(), VersionConflictError), '18', () => syncMeter(id));
  assert.deepEqual(await getStation(station.id), station);
  const row = await meter();
  assert.deepEqual([row.revision, row.amount, row.units, row.state], [2, '2', 120_000, 'active']);
  assert.deepEqual(charges(row), [20_000, '4.00', [[100_000, 120_000, '2']]]);
});

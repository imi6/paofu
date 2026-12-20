'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const {
  DataValidationError, VersionConflictError, getStation, saveStation,
  updatePublicationStatus, archiveStation, deleteStations,
} = require('../lib/db.ts');
const {
  createMeter, getMeterChoices, listMeters, syncMeter, stopMeter, reviewMeter,
} = require('../lib/usage-meters.ts');
const { pollDueMeters } = require('../lib/usage-worker.ts');

const start = Date.parse('2026-01-31T23:50:00+08:00');
const midnight = Date.parse('2026-02-01T00:00:00+08:00');
const minute = 60_000;
const actor = '管理员';
const bob = { memberId: 'bob', accountId: 'local-b' };

test.beforeEach(async t => {
  await resetDatabase();
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const http = t.mock.method(globalThis, 'fetch', async () => { throw new Error('手工计量不得联网'); });
  t.after(() => assert.equal(http.mock.callCount(), 0));
  await db.exec(`INSERT INTO members (id, name, telegram_id, last_active_at) VALUES
    ('alice','Alice','1001',''), ('bob','Bob','1002',''), ('visitor','Visitor','1003','')`);
  await db.exec(`INSERT INTO stations (id, name, service_types, model_tags, platform_tags, model_description, account_tags, requirement_text, public_note, internal_note, source_text, website_url, collection_status, publication_status, created_at, updated_at) VALUES
    ('desk','示例台','["coding"]','["Star"]','[]','', '[]','','','','','', 'collecting', 'published','','')`);
  await db.exec(`INSERT INTO station_quotes (id, station_id, label, amount, unit_text, note, sort_order) VALUES
    ('pro','desk','标准','1.9','刀','',1), ('other','desk','其他','3','刀','',2)`);
  await db.exec(`INSERT INTO inventory_seats (code, added_at, member_id, claimed_station_id, claimed_station_name, claimed_at) VALUES
    ('A1','','alice','desk','示例台',''), ('B1','','bob','desk','示例台','')`);
});

const open = (options = {}) => createMeter({
  memberId: 'alice', stationId: 'desk', quoteId: 'pro', accountId: 'local-a',
  source: 'manual', initial: '100', tiers: '', ...options,
}, actor);
const reprice = (station, amount, readings, revisions) => saveStation({
  ...station, quotes: station.quotes.map(q => q.id === 'pro' ? { ...q, amount } : q),
}, actor, new Map(readings), revisions);
async function meter(id) {
  const view = (await listMeters()).find(item => item.id === id);
  assert.ok(view, '必须能查到该表及其历史');
  return view;
}
const slices = day => day.segments.map(s => [s.fromUnits, s.toUnits, s.amount]);
const totals = view => view.days.map(d => [d.day, d.closed, d.usageUnits, d.cny]);
const readings = id => db.prepare(`SELECT revision, reason, counter_units, old_price, new_price
  FROM usage_readings WHERE meter_id=? ORDER BY revision`).all(id);

async function oneCommit(operations) {
  const results = await Promise.allSettled(operations);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.ok(results.find(r => r.status === 'rejected').reason instanceof VersionConflictError);
}

test('手工建表必须有有效基线；首读只留痕，缺读数不能当 0 同步或停表', async () => {
  for (const input of [{ initial: '' }, { initial: '-1' }, { initial: '1.00001' }, { tiers: '20=2\n10=1' }]) {
    await assert.rejects(open(input), DataValidationError);
  }
  assert.deepEqual(await listMeters(), []);
  const id = await open();
  const view = await meter(id);
  assert.deepEqual([view.source, view.timeZone, view.state, view.issue, view.at, view.units, view.revision],
    ['manual', 'Asia/Shanghai', 'active', null, start, 1_000_000, 1]);
  assert.deepEqual(totals(view), [['2026-01-31', false, 0, '0.00']]);
  assert.deepEqual(view.days[0].segments, []);
  await assert.rejects(syncMeter(id), DataValidationError);
  await assert.rejects(stopMeter(id, ' '), DataValidationError);
  assert.deepEqual(await meter(id), view);
  assert.deepEqual(await readings(id), [
    { revision: 1, reason: 'baseline', counter_units: 1_000_000, old_price: '1.9', new_price: '1.9' },
  ]);
});

test('满 5 分钟后台不领取手工表；手动重复提交同值不增加分段或费用', async t => {
  const id = await open();
  const initial = await meter(id);
  t.mock.timers.tick(5 * minute);
  assert.equal(await pollDueMeters(), 0);
  assert.deepEqual(await meter(id), initial);

  await syncMeter(id, '125', initial.revision);
  const saved = await meter(id);
  assert.deepEqual(totals(saved), [['2026-01-31', false, 250_000, '47.50']]);
  t.mock.timers.tick(minute);
  await syncMeter(id, '125.0000', saved.revision);
  assert.deepEqual((await meter(id)).days, saved.days);
  assert.deepEqual((await readings(id)).map(r => r.reason), ['baseline', 'manual', 'manual']);
  assert.deepEqual(await db.prepare(`SELECT from_units, to_units, amount, reason FROM usage_segments
    WHERE meter_id=?`).all(id), [{ from_units: 1_000_000, to_units: 1_250_000, amount: '1.9', reason: 'manual' }]);
});

test('100 → 300 → 600 → 800：两次调价均按旧价截断，停表补最后增量，合计 1370 元', async t => {
  const id = await open();
  const original = await getStation('desk');
  t.mock.timers.tick(minute);
  const changed = await reprice(original, '2.1', [[id, '300']]);
  assert.deepEqual(totals(await meter(id)), [['2026-01-31', false, 2_000_000, '380.00']]);
  await assert.rejects(reprice(original, '2.1', [[id, '300']]), VersionConflictError);
  t.mock.timers.tick(minute);
  await reprice(changed, '1.8', [[id, '600']]);
  assert.deepEqual(totals(await meter(id)), [['2026-01-31', false, 5_000_000, '1010.00']]);
  t.mock.timers.tick(minute);
  await stopMeter(id, '800');
  const view = await meter(id);
  assert.deepEqual([view.state, view.units, view.amount], ['closed', 8_000_000, '1.8']);
  assert.deepEqual(totals(view), [['2026-01-31', true, 7_000_000, '1370.00']]);
  assert.deepEqual(slices(view.days[0]), [
    [1_000_000, 3_000_000, '1.9'], [3_000_000, 6_000_000, '2.1'], [6_000_000, 8_000_000, '1.8'],
  ]);
  assert.deepEqual(view.days[0].segments.map(s => [s.startMs, s.endMs, s.reason]), [
    [start, start + minute, 'price'], [start + minute, start + 2 * minute, 'price'],
    [start + 2 * minute, start + 3 * minute, 'close'],
  ]);
  assert.deepEqual((await readings(id)).map(r => [r.reason, r.old_price, r.new_price]), [
    ['baseline', '1.9', '1.9'], ['price', '1.9', '2.1'], ['price', '2.1', '1.8'], ['close', '1.8', '1.8'],
  ]);
});

test('相同累计读数不重复计费；零增量调价、停表仍分别留下两个价格快照', async t => {
  const id = await open({ initial: '0' });
  t.mock.timers.tick(minute);
  await syncMeter(id, '0.0000');
  await reprice(await getStation('desk'), '2.1', [[id, '0']]);
  t.mock.timers.tick(minute);
  await stopMeter(id, '0');
  const view = await meter(id);
  assert.deepEqual(totals(view), [['2026-01-31', true, 0, '0.00']]);
  assert.deepEqual(slices(view.days[0]), [[0, 0, '1.9'], [0, 0, '2.1']]);
});

test('阶梯看当日绝对累计量，不扣基线、不因调价重置；一次读数可跨两个阈值', async t => {
  const id = await open({ tiers: '200=1.5\n300=1' });
  t.mock.timers.tick(minute);
  await reprice(await getStation('desk'), '2.1', [[id, '150']]);
  t.mock.timers.tick(minute);
  await syncMeter(id, '350');
  const view = await meter(id);
  assert.deepEqual(slices(view.days[0]), [
    [1_000_000, 1_500_000, '1.9'], [1_500_000, 2_000_000, '2.1'],
    [2_000_000, 3_000_000, '1.5'], [3_000_000, 3_500_000, '1'],
  ]);
  assert.deepEqual(totals(view), [['2026-01-31', false, 2_500_000, '400.00']]);
});

test('一处报价多张表：少填拒绝，回退只标记异常表；全员读数有效才同步改价', async t => {
  const a = await open();
  const b = await open(bob);
  const other = await open({ quoteId: 'other', accountId: 'local-c' });
  const unchanged = await meter(other);
  const original = await getStation('desk');
  const first = await meter(a);
  t.mock.timers.tick(minute);
  await assert.rejects(reprice(original, '2.1', [[a, '120']]), DataValidationError);
  assert.deepEqual(await meter(a), first);
  assert.equal((await meter(b)).revision, 1);
  await assert.rejects(reprice(original, '2.1', [[a, '120'], [b, '5']]), DataValidationError);
  assert.deepEqual(await getStation('desk'), original);
  assert.deepEqual(await meter(a), first);
  const pending = await meter(b);
  assert.deepEqual([pending.state, pending.issue, pending.amount, pending.reviewUnits], ['review', 'rollback', '1.9', 50_000]);
  await reviewMeter(b, pending.revision, '105', '清零前截图', actor);
  t.mock.timers.tick(minute);
  await reprice(original, '2.1', [[a, '130'], [b, '10']]);
  assert.deepEqual((await getStation('desk')).quotes.map(q => q.amount), ['2.1', '3']);
  assert.deepEqual(totals(await meter(a)), [['2026-01-31', false, 300_000, '57.00']]);
  assert.deepEqual(totals(await meter(b)), [['2026-01-31', false, 150_000, '28.50']]);
  assert.deepEqual(await meter(other), unchanged);
});

test('调价写入后若事务回滚，不得留下分段、改价读数或版本推进', async () => {
  const id = await open();
  const before = await meter(id);
  const station = await getStation('desk');
  await assert.rejects(db.transaction(async () => {
    await reprice(station, '2.1', [[id, '125']]);
    assert.equal((await meter(id)).amount, '2.1');
    throw new Error('撤销外层事务');
  }), /撤销外层事务/);
  assert.deepEqual(await getStation('desk'), station);
  assert.deepEqual(await meter(id), before);
  assert.equal((await readings(id)).length, 1);
});

test('同一 revision 并发同步恰好一次；旧页面的同步和停表不能覆盖新读数', async t => {
  const id = await open();
  const { revision } = await meter(id);
  t.mock.timers.tick(minute);
  await oneCommit([syncMeter(id, '125', revision), syncMeter(id, '125', revision)]);
  const saved = await meter(id);
  assert.deepEqual(totals(saved), [['2026-01-31', false, 250_000, '47.50']]);
  await assert.rejects(syncMeter(id, '101', revision), VersionConflictError);
  await assert.rejects(stopMeter(id, '130', revision), VersionConflictError);
  assert.deepEqual(await meter(id), saved);
  assert.deepEqual((await readings(id)).map(r => r.revision), [1, 2]);
});

test('北京时间跨月：先保留两侧读数待核，不猜昨日终值；复核后从零点另起一日', async t => {
  const id = await open();
  t.mock.timers.tick(minute);
  await syncMeter(id, '130');
  t.mock.timers.tick(9 * minute + 123);
  await assert.rejects(syncMeter(id, '20'), DataValidationError);
  const held = await meter(id);
  assert.deepEqual([held.state, held.issue, held.day, held.units, held.at],
    ['review', 'rollover', '2026-01-31', 1_300_000, start + minute]);
  assert.deepEqual([held.reviewDay, held.reviewUnits, held.reviewAt], ['2026-02-01', 200_000, midnight + 123]);
  assert.deepEqual(totals(held), [['2026-01-31', false, 300_000, '57.00']]);
  await assert.rejects(stopMeter(id, '25'), DataValidationError);
  await assert.rejects(syncMeter(id, '25'), DataValidationError);
  await assert.rejects(reviewMeter(id, held.revision, '129', '低于可信值', actor), DataValidationError);
  assert.deepEqual(await meter(id), held);
  await reviewMeter(id, held.revision, '140', '昨日最终数', actor);
  const current = await meter(id);
  assert.deepEqual([current.state, current.issue, current.reviewAt, current.reviewDay, current.reviewUnits],
    ['active', null, null, null, null]);
  assert.deepEqual(totals(current), [
    ['2026-02-01', false, 200_000, '38.00'], ['2026-01-31', true, 400_000, '76.00'],
  ]);
  assert.equal(current.days[1].segments.at(-1).endMs, midnight);
  assert.deepEqual(slices(current.days[0]), [[0, 200_000, '1.9']]);
  assert.equal(current.days[0].segments[0].startMs, midnight);
  t.mock.timers.tick(minute);
  await reprice(await getStation('desk'), '2.1', [[id, '30']]);
  assert.deepEqual((await meter(id)).days[1], current.days[1]);
});

test('隔多日停表不能直接关表；逐日确认含 0 的终值，旧 revision 不得替下一日确认', async t => {
  const id = await open();
  t.mock.timers.setTime(Date.parse('2026-02-03T00:01:00+08:00'));
  await assert.rejects(stopMeter(id, '12'), DataValidationError);
  const jan = await meter(id);
  assert.deepEqual([jan.state, jan.issue, jan.reviewDay, jan.days.length], ['review', 'gap', '2026-02-03', 1]);
  await reviewMeter(id, jan.revision, '130', '31日终值', actor);
  const feb1 = await meter(id);
  assert.deepEqual([feb1.day, feb1.issue, feb1.reviewDay, feb1.reviewUnits], ['2026-02-01', 'gap', '2026-02-03', 120_000]);
  assert.deepEqual(totals(feb1), [['2026-02-01', false, 0, '0.00'], ['2026-01-31', true, 300_000, '57.00']]);
  assert.deepEqual(feb1.days[0].segments, []);
  await assert.rejects(reviewMeter(id, jan.revision, '130', '重复确认', actor), VersionConflictError);
  assert.deepEqual(await meter(id), feb1);
  await reviewMeter(id, feb1.revision, '0', '1日确认无用量', actor);
  const feb2 = await meter(id);
  assert.deepEqual([feb2.day, feb2.state, feb2.reviewUnits], ['2026-02-02', 'review', 120_000]);
  await reviewMeter(id, feb2.revision, '40', '2日终值', actor);
  const current = await meter(id);
  assert.deepEqual([current.day, current.state, current.units], ['2026-02-03', 'active', 120_000]);
  assert.deepEqual(totals(current), [
    ['2026-02-03', false, 120_000, '22.80'], ['2026-02-02', true, 400_000, '76.00'],
    ['2026-02-01', true, 0, '0.00'], ['2026-01-31', true, 300_000, '57.00'],
  ]);
  assert.deepEqual(slices(current.days[2]), [[0, 0, '1.9']]);
});

test('同日回退需依据且只允许复核一次：补清零前尾量、计新表读数，阶梯不重置', async t => {
  const id = await open({ tiers: '150=1' });
  t.mock.timers.tick(minute);
  await syncMeter(id, '130');
  t.mock.timers.tick(minute);
  await assert.rejects(syncMeter(id, '15'), DataValidationError);
  const held = await meter(id);
  assert.deepEqual([held.state, held.issue, held.units, held.reviewDay, held.reviewUnits],
    ['review', 'rollback', 1_300_000, '2026-01-31', 150_000]);
  const confirm = () => reviewMeter(id, held.revision, '140', '已核对清零前读数', actor);
  await assert.rejects(reviewMeter(id, held.revision, '140', ' ', actor), DataValidationError);
  await assert.rejects(reviewMeter(id, held.revision, '120', '低于旧读数', actor), DataValidationError);
  await assert.rejects(reprice(await getStation('desk'), '2.1', [[id, '20']]), DataValidationError);
  assert.deepEqual(await meter(id), held);
  await oneCommit([confirm(), confirm()]);
  await assert.rejects(confirm(), VersionConflictError);
  const fixed = await meter(id);
  assert.deepEqual([fixed.state, fixed.units, fixed.reviewUnits], ['active', 150_000, null]);
  assert.deepEqual(totals(fixed), [['2026-01-31', false, 550_000, '100.00']]);
  assert.deepEqual(await db.prepare(`SELECT actor, note, counter_units FROM usage_readings
    WHERE meter_id=? AND note<>''`).all(id), [{ actor, note: '已核对清零前读数', counter_units: 1_400_000 }]);
  t.mock.timers.tick(minute);
  await stopMeter(id, '25');
  const closed = await meter(id);
  assert.deepEqual(totals(closed), [['2026-01-31', true, 650_000, '110.00']]);
  assert.equal(closed.days[0].segments.at(-1).toUnits, 1_650_000);
});

test('仅有席位可选；账号全局唯一，会员报价独占，个人查询不返回他人计量或内部标识', async () => {
  await assert.rejects(open({ memberId: 'visitor' }), DataValidationError);
  const a = await open();
  await assert.rejects(open({ memberId: 'bob', quoteId: 'other' }), DataValidationError);
  await assert.rejects(open({ accountId: 'another' }), DataValidationError);
  assert.deepEqual((await getMeterChoices()).map(c => [c.memberId, c.quoteId]),
    [['alice', 'other'], ['bob', 'pro'], ['bob', 'other']]);
  const b = await open(bob);
  await syncMeter(a, '121');
  await syncMeter(b, '123');
  assert.deepEqual(await listMeters('alice'), [await meter(a)]);
  assert.deepEqual(await listMeters('bob'), [await meter(b)]);
  assert.deepEqual(await listMeters('visitor'), []);
  assert.deepEqual(await listMeters(''), []);
  assert.doesNotMatch(JSON.stringify(await listMeters()), /local-[ab]|"(?:accountId|account_hash|box|field|rules|offset)":/);
});

test('活表和待核表均阻止号台下线、归档、删除和改报价名称/单位；停表后历史不随号台变动', async t => {
  const id = await open();
  const station = await getStation('desk');
  const versions = { desk: station.version };
  const guard = async () => {
    await assert.rejects(saveStation({ ...station, publicationStatus: 'draft' }, actor), DataValidationError);
    await assert.rejects(updatePublicationStatus(['desk'], 'draft', actor, versions), DataValidationError);
    await assert.rejects(archiveStation('desk', station.version, actor), DataValidationError);
    await assert.rejects(deleteStations(['desk'], versions, actor), DataValidationError);
    for (const patch of [{ label: '新套餐' }, { unitText: '次' }]) {
      const quotes = [{ ...station.quotes[0], ...patch }, station.quotes[1]];
      await assert.rejects(saveStation({ ...station, quotes }, actor), DataValidationError);
    }
    assert.deepEqual(await getStation('desk'), station);
  };
  await guard();
  t.mock.timers.tick(minute);
  await assert.rejects(syncMeter(id, '5'), DataValidationError);
  const pending = await meter(id);
  await guard();
  await reviewMeter(id, pending.revision, '105', '确认旧表终值', actor);
  await stopMeter(id, '10');
  const history = await meter(id);
  await assert.rejects(syncMeter(id, '11'), DataValidationError);
  await assert.rejects(stopMeter(id, '11'), DataValidationError);
  const changed = await reprice(station, '9', []);
  await updatePublicationStatus(['desk'], 'draft', actor, { desk: changed.version });
  await deleteStations(['desk'], { desk: (await getStation('desk')).version }, actor);
  assert.equal(await getStation('desk'), null);
  assert.deepEqual(await listMeters('alice'), [history]);
});

test('停表当天不能另绑同账号或同席位报价；次日可重新建表，基线与旧表互不影响', async t => {
  const id = await open();
  await stopMeter(id, '110');
  const history = await meter(id);
  await assert.rejects(open({ memberId: 'bob' }), DataValidationError);
  await assert.rejects(open({ accountId: 'another' }), DataValidationError);
  t.mock.timers.setTime(midnight);
  const next = await open({ initial: '2' });
  assert.notEqual(next, id);
  await syncMeter(next, '5');
  assert.deepEqual(totals(await meter(next)), [['2026-02-01', false, 30_000, '5.70']]);
  assert.deepEqual(await meter(id), history);
});

test('号台版本未变但手工表已同步，过期调价读数不能误触回退或改价', async t => {
  const id = await open();
  const station = await getStation('desk');
  const old = await meter(id);
  t.mock.timers.tick(minute);
  await syncMeter(id, '125', old.revision);
  const current = await meter(id);
  await assert.rejects(reprice(station, '2.1', [[id, '120']], new Map([[id, old.revision]])), VersionConflictError);
  assert.deepEqual(await meter(id), current);
  assert.deepEqual(await getStation('desk'), station);
  await reprice(station, '2.1', [[id, '130']], new Map([[id, current.revision]]));
  assert.deepEqual(totals(await meter(id)), [['2026-01-31', false, 300_000, '57.00']]);
});

test('两段各自合法但合计超出安全分值时，不可锁入无法查询的停表历史', async t => {
  const id = await open({ initial: '0' });
  const station = await reprice(await getStation('desk'), '500000000000', [[id, '0']]);
  t.mock.timers.tick(minute);
  await reprice(station, '450000000000', [[id, '100']]);
  const before = await meter(id);
  assert.equal(before.days[0].cny, '50000000000000.00');
  // 5,000,000,000,000,000 分 + 4,500,000,000,000,000 分超过 Number.MAX_SAFE_INTEGER。
  t.mock.timers.tick(minute);
  await assert.rejects(stopMeter(id, '200'), DataValidationError);
  assert.deepEqual(await meter(id), before);
  await stopMeter(id, '101');
  assert.equal((await meter(id)).days[0].cny, '50450000000000.00');
});

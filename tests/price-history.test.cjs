const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const { initPriceHistory, recordPriceHistory, getPriceHistory, getPriceEvent } = require('../lib/price-history.ts');

const quote = (id, amount, label = 'Pro', unitText = '刀') => ({ id, amount, label, unitText });
const station = (quotes, publicationStatus = 'published', id = 's') => ({
  id, name: `号台 ${id}`, quotes, publicationStatus, internalNote: 'private-note',
});
const now = new Date('2024-03-02T16:00:00.000Z'); // 北京时间 3 月 3 日零点
const amounts = points => points.map(p => p.amount);
const read = (...stations) => getPriceHistory(db, stations, now);

test.beforeEach(async () => { await resetDatabase(); });

async function save(before, after, at) {
  return db.transaction(async () => {
    if (after) {
      await db.prepare(`
        INSERT INTO stations (id, name, service_types, model_tags, platform_tags, model_description, account_tags, requirement_text, public_note, internal_note, source_text, website_url, publication_status, public_updated_at, created_at, updated_at)
        VALUES (?, ?, '[]', '[]', '[]', '', '[]', '', '', '', '', '', ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE publication_status = VALUES(publication_status), name = VALUES(name),
          public_updated_at = VALUES(public_updated_at), updated_at = VALUES(updated_at)
      `).run(after.id, after.name, after.publicationStatus, at, at, at);
    }
    await recordPriceHistory(db, before, after, at);
    if (!after) await db.prepare('DELETE FROM stations WHERE id = ?').run(before.id);
    return after;
  });
}

test('首次接入只使用公开快照，缺乏证据的日期留空；重复初始化不重写已知价格', async () => {
  const add = db.prepare(`
    INSERT INTO stations (id, name, service_types, model_tags, platform_tags, model_description, account_tags, requirement_text, public_note, internal_note, source_text, website_url, publication_status, public_updated_at, created_at, updated_at)
        VALUES (?, ?, '[]', '[]', '[]', '', '[]', '', '', '', '', '', ?, ?, ?, ?)
  `);
  const at = now.toISOString();
  await add.run('s', '号台 s', 'published', '2024-02-28T16:00:00Z', at, at);
  await add.run('b', '号台 b', 'published', '2023-01-01T00:00:00Z', at, at);
  await add.run('c', '草稿', 'draft', '2024-01-01T00:00:00Z', at, at);
  await db.prepare(`
    INSERT INTO station_quotes (id, station_id, label, amount, unit_text, note) VALUES
      ('a','s','Pro','1.5','刀', ''), ('a2','s','Team','2','刀', ''), ('b','b','Pro','6','刀', ''), ('c','c','私有','999','刀', '')
  `).run();
  await Promise.all([initPriceHistory(db), initPriceHistory(db)]);
  await db.prepare("UPDATE station_quotes SET amount = '5' WHERE id = 'a'").run();
  await initPriceHistory(db);
  const a = station([quote('a', '1.5'), quote('a2', '2', 'Team')]);
  const b = station([quote('b', '6')], 'published', 'b');
  const { events, trends } = await read(a, b);
  assert.deepEqual(events, []);
  assert.deepEqual(amounts(trends.a), [null, null, null, 1.5, 1.5, 1.5, 1.5]);
  assert.deepEqual(amounts(trends.a2), [null, null, null, 2, 2, 2, 2]);
  assert.deepEqual(amounts(trends.b), Array(7).fill(6));
  assert.deepEqual(Object.keys((await read(b)).trends), ['b']);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM public_price_history').get()).n, 3);
});

test('北京日期、同毫秒先后和查询截止时间；报价换 ID、仅改格式或内部备注不产生调价', async () => {
  const first = await save(null, station([quote('old', '1.50')]), '2024-02-28T15:59:59.999Z');
  const next = await save(first, station([quote('new', '2')]), '2024-02-28T16:00:00Z');
  const last = await save(next, station([quote('last', '1.9')]), '2024-02-29T00:00:00+08:00');
  const formatted = await save(last, { ...station([quote('final', '01.9000')]), internalNote: 'secret' }, '2024-03-01T00:00:00Z');
  const { events, trends } = await read(formatted);
  assert.deepEqual(Object.keys(trends), ['final']);
  assert.deepEqual(trends.final.map(p => p.date), [
    '2024-02-26', '2024-02-27', '2024-02-28', '2024-02-29', '2024-03-01', '2024-03-02', '2024-03-03',
  ]);
  assert.deepEqual(amounts(trends.final), [null, null, 1.5, 1.9, 1.9, 1.9, 1.9]);
  assert.deepEqual(events.map(e => [e.kind, e.label, e.unit, e.before, e.after]), [
    ['price', 'Pro', '刀', '2', '1.9'], ['price', 'Pro', '刀', '1.50', '2'],
  ]);
  assert.notEqual(events[0].id, events[1].id);
  assert.equal(events[0].publishedAt, '2024-02-28T16:00:00.000Z');
  await save(formatted, station([quote('final', '3')]), '2024-03-02T16:00:00.001Z');
  await initPriceHistory(db);
  assert.deepEqual(await read(formatted), { events, trends });
});

test('下线时停止计价；草稿、归档及重新发布不生成跨区间调价或泄漏私有价格', async () => {
  const draft = await save(null, station([quote('q', '888')], 'draft'), '2024-02-25T01:00:00Z');
  const first = await save(draft, station([quote('q', '1')]), '2024-02-26T01:00:00Z');
  const next = await save(first, station([quote('q', '2')]), '2024-02-27T01:00:00Z');
  const offline = await save(next, station([quote('q', '777', '私有')], 'archived'), '2024-02-28T01:00:00Z');
  assert.deepEqual(await read(next), { events: [], trends: {} });
  const hidden = await save(offline, station([quote('q', '999')], 'draft'), '2024-02-29T01:00:00Z');
  const back = await save(hidden, station([quote('q', '3')]), '2024-03-01T01:00:00Z');
  const result = await read(back);
  assert.deepEqual(amounts(result.trends.q), [1, 2, null, null, 3, 3, 3]);
  assert.deepEqual(result.events.map(e => [e.before, e.after]), [['1', '2']]);
  assert.doesNotMatch(JSON.stringify(result), /私有|private-note|888|777|999/);
  const rows = await db.prepare('SELECT amount FROM public_price_history ORDER BY id').all();
  assert.deepEqual(rows.map(row => row.amount), ['1', '2', null, '3']);
});

test('标签和单位共同界定价格区间；换序、移除及重新加入不同于调价', async () => {
  const first = await save(null, station([quote('1', '3'), quote('2', '1', 'Team')]), '2024-02-20T00:00:00Z');
  const swapped = await save(first, station([quote('3', '1', 'Team'), quote('4', '5', 'Pro', '次')]), '2024-02-27T00:00:00Z');
  const changed = await save(swapped, station([quote('5', '6', 'Max', '次')]), '2024-02-28T00:00:00Z');
  const final = await save(changed, station([quote('6', '4'), quote('7', '2', 'Team'), quote('8', '6', 'Max', '次')]), '2024-03-01T00:00:00Z');
  const { events, trends } = await read(final);
  assert.deepEqual(events, []);
  assert.deepEqual(amounts(trends['6']), [3, null, null, null, 4, 4, 4]);
  assert.deepEqual(amounts(trends['7']), [1, 1, null, null, 2, 2, 2]);
  assert.deepEqual(amounts(trends['8']), [null, null, 6, 6, 6, 6, 6]);
});

test('精确比较四位小数，外层写事务可回滚，删除清理历史且事件链接不复用', async () => {
  const at = now.toISOString();
  const first = await save(null, station([quote('q', '9007199254740992.0001', '')]), at);
  const next = await save(first, station([quote('q', '9007199254740992.0002', '')]), at);
  const [event] = (await read(next)).events;
  assert.equal(event.before, '9007199254740992.0001');
  assert.equal(event.after, '9007199254740992.0002');
  await assert.rejects(db.transaction(async () => { await save(next, null, at); throw new Error('rollback'); }), /rollback/);
  assert.deepEqual((await read(next)).events, [event]);
  await save(next, null, at);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM public_price_history').get()).n, 0);
  await save(null, first, at);
  await save(first, next, at);
  assert.notEqual((await read(next)).events[0].id, event.id);
  assert.equal(await getPriceEvent(db, event.id, now), null);
});

test('动态列表有上限，旧链接仍能按主键查询且只对当前公开的号台有效', async () => {
  const at = now.toISOString();
  let current = await save(null, station([quote('q', '1')]), at);
  const initial = await db.prepare('SELECT id FROM public_price_history WHERE station_id = ?').get(current.id);
  current = await save(current, station([quote('q', '2')]), at);
  const [first] = (await read(current)).events;
  for (let i = 3; i <= 202; ++i) current = await save(current, station([quote('q', String(i))]), at);
  const { events, trends } = await read(current);
  assert.equal(events.length, 200);
  assert.equal(events.at(-1).after, '3');
  assert.equal(trends.q.at(-1).amount, 202);
  assert.deepEqual(await getPriceEvent(db, first.id, now), first);
  assert.equal(await getPriceEvent(db, first.id, new Date(now.getTime() - 1)), null);
  assert.equal(await getPriceEvent(db, `price-${initial.id}`, now), null); // initial publication, not an adjustment
  assert.equal(await getPriceEvent(db, 'notice-2', now), null);
  await save(current, station(current.quotes, 'draft'), at);
  assert.equal(await getPriceEvent(db, first.id, now), null);
});

test('仅返回所选号台动态；大小写不同的报价分别计价，移除全部报价后仍可查询调价', async () => {
  const at = now.toISOString();
  const first = await save(null, station([quote('a', '1'), quote('b', '2', 'pro')]), at);
  const next = await save(first, station([quote('a', '3'), quote('b', '2', 'pro')]), at);
  const other = await save(null, station([quote('c', '4')], 'published', 'S'), at);
  await save(other, station([quote('c', '5')], 'published', 'S'), at);
  const { events, trends } = await read(next);
  assert.equal(trends.a.at(-1).amount, 3);
  assert.equal(trends.b.at(-1).amount, 2);
  assert.deepEqual(events.map(event => event.stationId), ['s']);
  assert.deepEqual(await read(await save(next, station([]), at)), { events, trends: {} });
  assert.deepEqual(await read(), { events: [], trends: {} });
});

test('缺少公开时间时只从回填时刻起计价，忽略无效金额和空单位', async t => {
  const at = now.toISOString();
  await db.prepare(`INSERT INTO stations (id, service_types, model_tags, platform_tags, model_description, account_tags, requirement_text, public_note, internal_note, source_text, website_url, publication_status, created_at, updated_at)
    VALUES ('s', '[]', '[]', '[]', '', '[]', '', '', '', '', '', 'published', ?, ?)`).run(at, at);
  await db.prepare(`INSERT INTO station_quotes (id, station_id, label, amount, unit_text, note) VALUES
    ('q', 's', 'Pro', '1.25', '刀', ''), ('z', 's', 'Zero', '0', '刀', ''), ('u', 's', 'Unit', '1', ' ', '')`).run();
  t.mock.method(Date, 'now', () => now.getTime());
  await initPriceHistory(db);
  const result = await read(station([quote('q', '1.25')]));
  assert.deepEqual(amounts(result.trends.q), [null, null, null, null, null, null, 1.25]);
  assert.deepEqual(result.events, []);
  const rows = await db.prepare('SELECT label, amount, effective_ms FROM public_price_history').all();
  assert.deepEqual(rows, [{ label: 'Pro', amount: '1.25', effective_ms: now.getTime() }]);
});

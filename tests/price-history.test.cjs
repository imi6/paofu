const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { initPriceHistory, recordPriceHistory, getPriceHistory, getPriceEvent } = require('../lib/price-history.ts');

const quote = (id, amount, label = 'Pro', unitText = '刀') => ({ id, amount, label, unitText });
const station = (quotes, publicationStatus = 'published', id = 's') => ({
  id, name: `号台 ${id}`, quotes, publicationStatus, internalNote: 'private-note',
});
const now = new Date('2024-03-02T16:00:00.000Z'); // 北京时间 3 月 3 日零点
const amounts = points => points.map(p => p.amount);

function fixture(t, legacy = '') {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE stations (id TEXT PRIMARY KEY, name TEXT, publication_status TEXT, public_updated_at TEXT);
    CREATE TABLE station_quotes (id TEXT PRIMARY KEY, station_id TEXT, label TEXT, amount TEXT, unit_text TEXT);
    ${legacy}
  `);
  initPriceHistory(db);
  const save = db.transaction((before, after, at) => {
    if (after) {
      db.prepare(`INSERT INTO stations VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
        publication_status = excluded.publication_status, name = excluded.name, public_updated_at = excluded.public_updated_at
      `).run(after.id, after.name, after.publicationStatus, at);
    }
    recordPriceHistory(db, before, after, at);
    if (!after) db.prepare('DELETE FROM stations WHERE id = ?').run(before.id);
    return after;
  });
  return { db, save, read: (...stations) => getPriceHistory(db, stations, now) };
}

test('首次接入只使用公开快照，缺乏证据的日期留空；重复初始化不重写已知价格', t => {
  const { db, read } = fixture(t, `
    INSERT INTO stations VALUES ('s', '号台 s', 'published', '2024-02-28T16:00:00Z'),
      ('b', '号台 b', 'published', '2023-01-01T00:00:00Z'), ('c', '草稿', 'draft', '2024-01-01T00:00:00Z');
    INSERT INTO station_quotes VALUES ('a','s','Pro','1.5','刀'), ('a2','s','Team','2','刀'),
      ('b','b','Pro','6','刀'), ('c','c','私有','999','刀');
  `);
  initPriceHistory(db);
  const a = station([quote('a', '1.5'), quote('a2', '2', 'Team')]);
  const b = station([quote('b', '6')], 'published', 'b');
  const { events, trends } = read(a, b);
  assert.deepEqual(events, []);
  assert.deepEqual(amounts(trends.a), [null, null, null, 1.5, 1.5, 1.5, 1.5]);
  assert.deepEqual(amounts(trends.a2), [null, null, null, 2, 2, 2, 2]);
  assert.deepEqual(amounts(trends.b), Array(7).fill(6));
  assert.deepEqual(Object.keys(read(b).trends), ['b']);
  assert.equal(db.prepare('SELECT count(*) FROM public_price_history').pluck().get(), 3);
});

test('北京日期、同毫秒先后和查询截止时间；报价换 ID、仅改格式或内部备注不产生调价', t => {
  const { db, save, read } = fixture(t);
  const first = save(null, station([quote('old', '1.50')]), '2024-02-28T15:59:59.999Z');
  const next = save(first, station([quote('new', '2')]), '2024-02-28T16:00:00Z');
  const last = save(next, station([quote('last', '1.9')]), '2024-02-29T00:00:00+08:00');
  const formatted = save(last, { ...station([quote('final', '01.9000')]), internalNote: 'secret' }, '2024-03-01T00:00:00Z');
  const { events, trends } = read(formatted);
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
  save(formatted, station([quote('final', '3')]), '2024-03-02T16:00:00.001Z');
  initPriceHistory(db);
  assert.deepEqual(read(formatted), { events, trends });
});

test('下线时停止计价；草稿、归档及重新发布不生成跨区间调价或泄漏私有价格', t => {
  const { db, save, read } = fixture(t);
  const draft = save(null, station([quote('q', '888')], 'draft'), '2024-02-25T01:00:00Z');
  const first = save(draft, station([quote('q', '1')]), '2024-02-26T01:00:00Z');
  const next = save(first, station([quote('q', '2')]), '2024-02-27T01:00:00Z');
  const offline = save(next, station([quote('q', '777', '私有')], 'archived'), '2024-02-28T01:00:00Z');
  assert.deepEqual(read(next), { events: [], trends: {} });
  const hidden = save(offline, station([quote('q', '999')], 'draft'), '2024-02-29T01:00:00Z');
  const back = save(hidden, station([quote('q', '3')]), '2024-03-01T01:00:00Z');
  const result = read(back);
  assert.deepEqual(amounts(result.trends.q), [1, 2, null, null, 3, 3, 3]);
  assert.deepEqual(result.events.map(e => [e.before, e.after]), [['1', '2']]);
  assert.doesNotMatch(JSON.stringify(result), /私有|private-note|888|777|999/);
  assert.deepEqual(db.prepare('SELECT amount FROM public_price_history ORDER BY id').pluck().all(), ['1', '2', null, '3']);
});

test('标签和单位共同界定价格区间；换序、移除及重新加入不同于调价', t => {
  const { save, read } = fixture(t);
  const first = save(null, station([quote('1', '3'), quote('2', '1', 'Team')]), '2024-02-20T00:00:00Z');
  const swapped = save(first, station([quote('3', '1', 'Team'), quote('4', '5', 'Pro', '次')]), '2024-02-27T00:00:00Z');
  const changed = save(swapped, station([quote('5', '6', 'Max', '次')]), '2024-02-28T00:00:00Z');
  const final = save(changed, station([quote('6', '4'), quote('7', '2', 'Team'), quote('8', '6', 'Max', '次')]), '2024-03-01T00:00:00Z');
  const { events, trends } = read(final);
  assert.deepEqual(events, []);
  assert.deepEqual(amounts(trends['6']), [3, null, null, null, 4, 4, 4]);
  assert.deepEqual(amounts(trends['7']), [1, 1, null, null, 2, 2, 2]);
  assert.deepEqual(amounts(trends['8']), [null, null, 6, 6, 6, 6, 6]);
});

test('精确比较四位小数，外层写事务可回滚，删除清理历史且事件链接不复用', t => {
  const { db, save, read } = fixture(t);
  const at = now.toISOString();
  const first = save(null, station([quote('q', '9007199254740992.0001', '')]), at);
  const next = save(first, station([quote('q', '9007199254740992.0002', '')]), at);
  const [event] = read(next).events;
  assert.equal(event.before, '9007199254740992.0001');
  assert.equal(event.after, '9007199254740992.0002');
  assert.throws(db.transaction(() => { save(next, null, at); throw new Error('rollback'); }), /rollback/);
  assert.deepEqual(read(next).events, [event]);
  save(next, null, at);
  assert.equal(db.prepare('SELECT count(*) FROM public_price_history').pluck().get(), 0);
  save(null, first, at);
  save(first, next, at);
  assert.notEqual(read(next).events[0].id, event.id);
});

test('动态列表有上限，旧链接仍能按主键查询且只对当前公开的号台有效', t => {
  const { db, save, read } = fixture(t);
  const at = now.toISOString();
  let current = save(null, station([quote('q', '1')]), at);
  current = save(current, station([quote('q', '2')]), at);
  const [first] = read(current).events;
  for (let i = 3; i <= 202; ++i) current = save(current, station([quote('q', String(i))]), at);
  const { events, trends } = read(current);
  assert.equal(events.length, 200);
  assert.equal(events.at(-1).after, '3');
  assert.equal(trends.q.at(-1).amount, 202);
  assert.deepEqual(getPriceEvent(db, first.id, now), first);
  assert.equal(getPriceEvent(db, first.id, new Date(now.getTime() - 1)), null);
  assert.equal(getPriceEvent(db, 'price-1', now), null); // initial publication, not an adjustment
  assert.equal(getPriceEvent(db, 'notice-2', now), null);
  save(current, station(current.quotes, 'draft'), at);
  assert.equal(getPriceEvent(db, first.id, now), null);
});

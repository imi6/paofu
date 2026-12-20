const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const { recordPriceHistory, getPriceBasis, getPriceEvent } = require('../lib/price-history.ts');

const now = new Date('2024-03-02T16:00:00.000Z'); // 北京时间 3 月 3 日零点
const quote = (id, amount, label = 'Pro', unitText = '刀') => ({ id, amount, label, unitText });
const read = (date, quoteId = 'q') => getPriceBasis(db, 's', quoteId, date, now);

test.beforeEach(async () => { await resetDatabase(); });

// 历史按标签和单位记录，公开查询还要能从当前报价 ID 找到对应的号台和档位。
async function save(before, at, quotes, publicationStatus = 'published', id = before?.id ?? 's') {
  const after = { id, name: `号台 ${id}`, quotes, publicationStatus };
  return db.transaction(async () => {
    await db.prepare(`
      INSERT INTO stations (id, name, service_types, model_tags, platform_tags, model_description,
        account_tags, requirement_text, public_note, internal_note, source_text, website_url,
        publication_status, public_updated_at, created_at, updated_at)
      VALUES (?, ?, '[]', '[]', '[]', '', '[]', '', '', 'private-note', '', '', ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE publication_status = VALUES(publication_status),
        public_updated_at = VALUES(public_updated_at), updated_at = VALUES(updated_at)
    `).run(id, after.name, publicationStatus, at, at, at);
    await db.prepare('DELETE FROM station_quotes WHERE station_id = ?').run(id);
    const insert = db.prepare(`
      INSERT INTO station_quotes (id, station_id, label, amount, unit_text, note) VALUES (?, ?, ?, ?, ?, '')
    `);
    for (const q of quotes) await insert.run(q.id, id, q.label, q.amount, q.unitText);
    await recordPriceHistory(db, before, after, at);
    return after;
  });
}

test('按北京自然日取末价，只列出对应标签和单位当天的调价，换 ID 不打断历史', async () => {
  const start = '2024-02-28T15:59:59.999Z';
  const midnight = '2024-02-28T16:00:00.000Z';
  const end = '2024-02-29T15:59:59.999Z';
  const first = await save(null, start, [quote('old', '1.50'), quote('t', '4', 'Team'), quote('u', '8', 'Pro', '次')]);
  const next = await save(first, midnight, [quote('q', '2'), quote('t', '5', 'Team'), quote('u', '9', 'Pro', '次')]);
  const last = await save(next, end, [quote('q', '1.9')]);
  await save(last, '2024-02-29T16:00:00.000Z', [quote('q', '3')]);

  assert.deepEqual(await read('2024-02-28'), {
    date: '2024-02-28', amount: 1.5, effectiveAt: start, events: [], truncated: false,
  });
  const { events, ...snapshot } = await read('2024-02-29');
  assert.deepEqual(snapshot, { date: '2024-02-29', amount: 1.9, effectiveAt: end, truncated: false });
  assert.deepEqual(events.map(e => [e.kind, e.stationId, e.label, e.unit, e.before, e.after, e.publishedAt]), [
    ['price', 's', 'Pro', '刀', '2', '1.9', end],
    ['price', 's', 'Pro', '刀', '1.50', '2', midnight],
  ]);
  for (const event of events) assert.deepEqual(event, await getPriceEvent(db, event.id, now));
});

test('沿用价保留原生效时间，不重放旧调价；首次报价前和未来日期没有依据，今天截止到 now', async () => {
  const at = '2024-03-01T03:00:00.000Z';
  const first = await save(null, '2024-02-29T16:00:00.000Z', [quote('q', '1')]);
  const next = await save(first, at, [quote('q', '2.25')]);
  const today = await save(next, now.toISOString(), [quote('q', '3')]);
  await save(today, '2024-03-02T16:00:00.001Z', [quote('q', '4')]);

  assert.equal(await read('2024-02-29'), null);
  assert.deepEqual(await read('2024-03-02'), {
    date: '2024-03-02', amount: 2.25, effectiveAt: at, events: [], truncated: false,
  });
  const current = await read('2024-03-03');
  assert.equal(current.amount, 3);
  assert.equal(current.effectiveAt, now.toISOString());
  assert.deepEqual(current.events.map(e => [e.before, e.after]), [['2.25', '3']]);
  assert.equal(await read('2024-03-04'), null);
});

test('已移除的报价不能回查；重新上架后，空档日不能沿用下架前的价格', async () => {
  const first = await save(null, '2024-02-29T01:00:00.000Z', [quote('q', '1')]);
  const removed = await save(first, '2024-03-01T01:00:00.000Z', []);
  assert.equal(await read('2024-02-29'), null);
  const back = '2024-03-02T01:00:00.000Z';
  await save(removed, back, [quote('q', '3')]);
  assert.equal(await read('2024-03-01'), null);
  assert.deepEqual(await read('2024-03-02'), {
    date: '2024-03-02', amount: 3, effectiveAt: back, events: [], truncated: false,
  });
});

test('同名同单位的外站报价不可用，号台转草稿或归档后不再展示曾公开的价格', async () => {
  const at = '2024-02-29T01:00:00.000Z';
  const first = await save(null, at, [quote('q', '1')]);
  await save(null, at, [quote('other', '99')], 'published', 'b');
  assert.equal((await read('2024-02-29')).amount, 1);
  assert.equal(await read('2024-02-29', 'other'), null);
  const draft = await save(first, '2024-03-01T01:00:00.000Z', [quote('q', '888')], 'draft');
  assert.equal(await read('2024-02-29'), null);
  await save(draft, '2024-03-02T01:00:00.000Z', [quote('q', '777')], 'archived');
  assert.equal(await read('2024-02-29'), null);
});

test('恰好 50 条调价不截断；第 51 条后只保留最新 50 条，同毫秒按写入先后决定末价', async () => {
  const at = now.toISOString();
  let current = await save(null, at, [quote('q', '1')]);
  for (let i = 2; i <= 51; i++) current = await save(current, at, [quote('q', String(i))]);
  const full = await read('2024-03-03');
  assert.equal(full.events.length, 50);
  assert.equal(full.truncated, false);
  await save(current, at, [quote('q', '52')]);
  const capped = await read('2024-03-03');
  assert.equal(capped.amount, 52);
  assert.equal(capped.truncated, true);
  assert.equal(capped.events.length, 50);
  assert.equal(capped.events[0].after, '52');
  assert.equal(capped.events.at(-1).after, '3');
});

test('公开 GET /api/public/price-basis 按所选日期返回 { basis }，归档后同一请求返回 404', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: now.getTime() });
  const { GET } = require('../app/api/public/price-basis/route.ts');
  const first = await save(null, '2024-03-01T01:00:00.000Z', [quote('q', '1')]);
  const next = await save(first, '2024-03-02T01:00:00.000Z', [quote('q', '2')]);
  const today = await save(next, now.toISOString(), [quote('q', '3')]);
  const basis = await read('2024-03-02');
  assert.equal(basis.amount, 2);
  assert.equal(basis.events.length, 1);
  const get = () => GET(new Request('http://localhost/api/public/price-basis?station=s&quote=q&date=2024-03-02'));
  const response = await get();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, { basis });
  assert.doesNotMatch(JSON.stringify(body), /private-note/);

  await save(today, now.toISOString(), today.quotes, 'archived');
  const hidden = await get();
  assert.equal(hidden.status, 404);
  assert.equal(Object.hasOwn(await hidden.json(), 'basis'), false);
});

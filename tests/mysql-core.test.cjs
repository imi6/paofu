'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const {
  DataValidationError, VersionConflictError, getDatabase, seedInitialStations,
  getPublicStation, getPublicStations, getAdminStations, getStation, saveStation,
  archiveStation, duplicateStation, deleteStations, updateCollectionStatus, updatePublicationStatus,
  getSiteSettings, saveSiteSettings, getRecentChanges, recordPublicVisitor, getTodayPublicVisitorCount,
} = require('../lib/db.ts');

test.beforeEach(() => resetDatabase());

const station = (name, overrides = {}) => saveStation({
  name, serviceTypes: ['coding'], modelTags: ['Star'], modelDescription: '', accountTags: [],
  requirementText: '', collectionStatus: 'collecting', publicationStatus: 'published',
  internalNote: '内部备注', sourceText: '原稿', publicNote: '', isPinned: false, sortOrder: 0,
  quotes: [{ amount: '2.00' }], ...overrides,
}, 'test');

async function oneWinner(promises) {
  const results = await Promise.allSettled(promises);
  const successes = results.filter(r => r.status === 'fulfilled');
  assert.equal(successes.length, 1);
  assert.ok(results.find(r => r.status === 'rejected').reason instanceof VersionConflictError);
  return successes[0].value;
}

test('空库读操作不会初始化；显式并发播种仅生成一组草稿', async () => {
  assert.equal(getDatabase(), db);
  assert.deepEqual(await getAdminStations(), []);
  assert.equal((await getSiteSettings()).siteName, '跑付平台');
  assert.equal(await db.prepare('SELECT id FROM site_settings').get(), undefined);
  await Promise.all([seedInitialStations(), seedInitialStations()]);
  const drafts = await getAdminStations();
  assert.equal(drafts.length, 11);
  assert.ok(drafts.every(s => s.publicationStatus === 'draft' && s.version === 1 && !s.publicUpdatedAt));
  assert.deepEqual(drafts[7].quotes.map(q => q.label), ['F', 'O']);
  assert.deepEqual(drafts[10].platformTags, ['Gemini']);
  assert.deepEqual(await getPublicStations(), []);
  assert.equal(await getPublicStation('seed-1'), null);
  assert.deepEqual(await getRecentChanges(), []);
  await seedInitialStations();
  assert.deepEqual(await getAdminStations(), drafts);
});

test('首次保存设置不能互相覆盖，同毫秒修改也会换版本，未改动不写日志', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2025-05-05T05:05:05.000Z'));
  const initial = await getSiteSettings();
  const first = await oneWinner(['站点甲', '站点乙'].map(siteName => saveSiteSettings({ ...initial, siteName }, 'first')));
  assert.deepEqual(await getSiteSettings(), first);
  const second = await saveSiteSettings({ ...first, announcement: '公告' }, 'second');
  assert.ok(second.updatedAt > first.updatedAt);
  await assert.rejects(saveSiteSettings({ ...first, siteName: '旧页面' }, 'stale'), VersionConflictError);
  assert.deepEqual(await saveSiteSettings(second, 'noop'), second);
  assert.deepEqual((await getRecentChanges()).map(log => log.actor), ['second', 'first']);
  assert.deepEqual((await getRecentChanges(1))[0].changes, { announcement: { oldValue: '', newValue: '公告' } });
  await station('公开');
  const touched = await getSiteSettings();
  assert.equal(touched.announcement, '公告');
  assert.ok(touched.updatedAt > second.updatedAt);
  await assert.rejects(saveSiteSettings(second, 'stale'), VersionConflictError);
});

test('并发调价只提交一次，四位小数精确比较，内部编辑不影响公开快照或价格历史', async () => {
  const before = '9007199254740992.0001';
  const original = await station('大额', { quotes: [{ amount: before }] });
  const saved = await oneWinner(['9007199254740992.0002', '9007199254740992.0003'].map(amount =>
    saveStation({ ...original, quotes: [{ amount }] }, 'price')));
  assert.equal(saved.version, 2);
  assert.equal(saved.quotes[0].priceIncreased, true);
  const visible = await getPublicStation(saved.id);
  assert.deepEqual(await getPublicStations(), [visible]);
  for (const key of ['sourceText', 'internalNote', 'publicationStatus', 'createdAt', 'updatedAt', 'version']) {
    assert.ok(!(key in visible));
  }
  const settings = await getSiteSettings();
  const edited = await saveStation({ ...saved, internalNote: '私有改动', sourceText: '新原稿' }, 'admin');
  assert.equal(edited.version, 3);
  assert.deepEqual(await saveStation(edited, 'noop'), edited);
  assert.deepEqual(await getPublicStation(saved.id), visible);
  assert.deepEqual(await getSiteSettings(), settings);
  assert.equal((await getRecentChanges()).length, 3);
  assert.deepEqual(await db.prepare('SELECT amount FROM public_price_history ORDER BY id').all(),
    [{ amount: before }, { amount: saved.quotes[0].amount }]);
});

test('反序并发批量操作按相同顺序锁行，版本冲突时整批不写入', async () => {
  const a = await station('甲');
  const b = await station('乙');
  const versions = { [a.id]: a.version, [b.id]: b.version };
  await oneWinner([
    updateCollectionStatus([a.id, b.id, a.id], 'paused', 'A', versions),
    updateCollectionStatus([b.id, a.id], 'full', 'B', versions),
  ]);
  const rows = await getAdminStations();
  assert.ok(rows.every(row => row.version === 2 && row.collectionStatus === rows[0].collectionStatus));
  const stale = { ...versions, [a.id]: 2 };
  await assert.rejects(updatePublicationStatus([a.id, b.id], 'draft', 'X', stale), VersionConflictError);
  await assert.rejects(deleteStations([a.id, b.id], stale, 'X'), VersionConflictError);
  assert.deepEqual(await getAdminStations(), rows);
  assert.equal((await getRecentChanges()).length, 4);
});

test('复制、上线校验、归档、删除保留审计；删除后不重新播种', async () => {
  const source = await station('原台');
  const copy = await duplicateStation(source.id, 'admin');
  assert.equal(copy.publicationStatus, 'draft');
  assert.equal(copy.collectionStatus, 'unknown');
  assert.notEqual(copy.quotes[0].id, source.quotes[0].id);
  await assert.rejects(updatePublicationStatus([copy.id], 'published', 'admin'), DataValidationError);
  await assert.rejects(archiveStation(source.id, 0, 'admin'), VersionConflictError);
  const archived = await archiveStation(source.id, source.version, 'admin');
  assert.equal(await getPublicStation(archived.id), null);
  await assert.rejects(updatePublicationStatus([archived.id], 'published', 'admin'), DataValidationError);
  await deleteStations([source.id, copy.id], { [source.id]: archived.version, [copy.id]: copy.version }, 'admin');
  assert.deepEqual(await db.prepare('SELECT id FROM station_quotes').all(), []);
  assert.deepEqual(await db.prepare('SELECT id FROM public_price_history').all(), []);
  const entry = (await getRecentChanges()).find(log => log.stationId === source.id && log.action === '删除号台');
  assert.deepEqual(entry.changes.station.oldValue, archived);
  await seedInitialStations();
  assert.deepEqual(await getAdminStations(), []);
});

test('报价主键冲突及外层回滚撤销号台、报价、审计、公开时间和历史', async () => {
  const a = await station('甲');
  const b = await station('乙');
  const settings = await getSiteSettings();
  await assert.rejects(saveStation({ ...a, quotes: [{ id: b.quotes[0].id, amount: '3' }] }, 'duplicate'),
    { code: 'ER_DUP_ENTRY' });
  await assert.rejects(db.transaction(async () => {
    await saveStation({ ...a, quotes: [{ amount: '4' }] }, 'inner');
    await deleteStations([b.id], { [b.id]: b.version }, 'inner');
    throw new Error('rollback');
  }), /rollback/);
  assert.deepEqual(await getStation(a.id), a);
  assert.deepEqual(await getStation(b.id), b);
  assert.deepEqual(await getSiteSettings(), settings);
  assert.equal((await getRecentChanges()).length, 2);
  assert.deepEqual(await db.prepare('SELECT amount FROM public_price_history ORDER BY id').all(),
    [{ amount: '2.00' }, { amount: '2.00' }]);
});

test('北京时间按日去重，保留首次访问时间和摘要，清除过期记录', async t => {
  const start = Date.parse('2025-03-01T15:59:59.900Z');
  t.mock.timers.enable({ apis: ['Date'], now: start });
  await db.prepare('INSERT INTO public_daily_visitors VALUES (?, ?, ?)').run('2024-01-01', 'old', '');
  await Promise.all([recordPublicVisitor('one'), recordPublicVisitor('one'), recordPublicVisitor('two')]);
  assert.equal(await getTodayPublicVisitorCount(), 2);
  t.mock.timers.tick(50);
  await recordPublicVisitor('one');
  const hash = createHash('sha256').update('one').digest('hex');
  const first = await db.prepare('SELECT * FROM public_daily_visitors WHERE visitor_hash = ?').get(hash);
  assert.deepEqual(first, { visit_date: '2025-03-01', visitor_hash: hash, first_seen_at: new Date(start).toISOString() });
  t.mock.timers.tick(50);
  assert.equal(await getTodayPublicVisitorCount(), 0);
  await recordPublicVisitor('one');
  assert.equal(await getTodayPublicVisitorCount(), 1);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM public_daily_visitors').get()).n, 3);
});

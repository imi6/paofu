'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resetDatabase } = require('./mysql-fixture.cjs');
const {
  DataValidationError, VersionConflictError, getRecentChanges, getSiteSettings,
  saveSiteAnnouncement, saveSiteBasics, saveSiteSettings,
} = require('../lib/db.ts');

test.beforeEach(resetDatabase);

test('基础设置忽略额外公告，公告保留全部基础字段，未改动不换版本或记日志', async () => {
  const original = await saveSiteSettings({
    ...await getSiteSettings(), siteName: '原站点', introduction: '站点介绍', announcement: '原公告',
    cooperationText: '合作说明', channelUrl: 'https://example.test/channel',
    contactUrl: 'https://example.test/contact', siteUrl: 'https://example.test/',
  }, 'initial');
  const basics = await saveSiteBasics({ ...original, siteName: ' 新站点 ', announcement: '不应保存' }, 'basics');
  assert.deepEqual(basics, { ...original, siteName: '新站点', updatedAt: basics.updatedAt });
  assert.deepEqual(await getSiteSettings(), basics);

  const saved = await saveSiteAnnouncement(' 新公告 ', basics.updatedAt, 'notice');
  assert.deepEqual(saved, { ...basics, announcement: '新公告', updatedAt: saved.updatedAt });
  assert.ok(saved.updatedAt > basics.updatedAt && basics.updatedAt > original.updatedAt);
  assert.deepEqual(await saveSiteBasics({ ...saved, announcement: '' }, 'noop-basics'), saved);
  assert.deepEqual(await saveSiteAnnouncement('新公告', saved.updatedAt, 'noop-notice'), saved);
  assert.deepEqual(await getSiteSettings(), saved);
  const logs = await getRecentChanges();
  assert.deepEqual(logs.map(log => log.actor), ['notice', 'basics', 'initial']);
  assert.deepEqual(logs[0].changes, { announcement: { oldValue: '原公告', newValue: '新公告' } });
  assert.deepEqual(logs[1].changes, { siteName: { oldValue: '原站点', newValue: '新站点' } });
});

test('基础设置和公告共用版本，旧版本即使内容相同也拒绝', async () => {
  const initial = await getSiteSettings();
  const { announcement, ...basics } = await saveSiteAnnouncement('已发布', initial.updatedAt, 'notice');
  await assert.rejects(saveSiteBasics({ ...initial, siteName: '过期修改' }, 'stale'), VersionConflictError);
  const saved = await saveSiteBasics({ ...basics, siteName: '当前站点' }, 'basics');
  assert.equal(saved.announcement, announcement);
  await assert.rejects(saveSiteAnnouncement('', basics.updatedAt, 'stale'), VersionConflictError);
  await assert.rejects(saveSiteAnnouncement(announcement, basics.updatedAt, 'stale-noop'), VersionConflictError);
  assert.deepEqual(await getSiteSettings(), saved);
  assert.deepEqual((await getRecentChanges()).map(log => log.actor), ['basics', 'notice']);
});

test('公告限 300 字且能清空，校验失败不改动设置或审计', async () => {
  const initial = await getSiteSettings();
  const text = '告'.repeat(300);
  const saved = await saveSiteAnnouncement(text, initial.updatedAt, 'notice');
  assert.equal(saved.announcement, text);
  await assert.rejects(saveSiteAnnouncement(text + '告', saved.updatedAt, 'long'), DataValidationError);
  await assert.rejects(saveSiteAnnouncement(null, saved.updatedAt, 'invalid'), DataValidationError);
  await assert.rejects(saveSiteBasics({ ...saved, siteUrl: 'javascript:void(0)' }, 'bad-url'), DataValidationError);
  assert.deepEqual(await getSiteSettings(), saved);

  const cleared = await saveSiteAnnouncement('', saved.updatedAt, 'clear');
  assert.ok(cleared.updatedAt > saved.updatedAt);
  assert.deepEqual(cleared, { ...saved, announcement: '', updatedAt: cleared.updatedAt });
  assert.deepEqual(await saveSiteAnnouncement('  \n ', cleared.updatedAt, 'noop'), cleared);
  assert.deepEqual(await getSiteSettings(), cleared);
  const logs = await getRecentChanges();
  assert.deepEqual(logs.map(log => log.actor), ['clear', 'notice']);
  assert.deepEqual(logs[0].changes, { announcement: { oldValue: text, newValue: '' } });
});

test('空库并发首次保存基础设置和公告仅提交一次', async () => {
  const initial = await getSiteSettings();
  const results = await Promise.allSettled([
    saveSiteBasics({ ...initial, siteName: '并发站点' }, 'basics'),
    saveSiteAnnouncement('并发公告', initial.updatedAt, 'notice'),
  ]);
  const successes = results.filter(result => result.status === 'fulfilled');
  assert.equal(successes.length, 1);
  assert.ok(results.find(result => result.status === 'rejected').reason instanceof VersionConflictError);
  assert.deepEqual(await getSiteSettings(), successes[0].value);
  assert.equal((await getRecentChanges()).length, 1);
});

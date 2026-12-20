'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SEEN_STORAGE_KEY, announcementKey, mergeSeenIds, notificationScope, notificationUnread, parseSeenIds,
} = require('../lib/notification-read.ts');

const feed = (stationId, length) => Array.from({ length }, (_, i) => ({ id: `${stationId}-${i}`, stationId }));
const notice = announcementKey('维护通知', 'v1');

test('各栏分别按 id 去重后截取；关注可超出全站窗口，合计只算一次', () => {
  const [shared] = feed('star', 1);
  const events = [shared, { ...shared }, ...feed('other', 30), ...feed('star', 25)];
  const scope = notificationScope(events, ['star', 'star'], notice);
  assert.equal(scope.timeline.get('ev:star-0'), shared);
  assert.equal(scope.timeline.size, 24);
  assert.equal(scope.following.size, 20);
  assert.ok(scope.timeline.has('ev:other-22'));
  assert.ok(!scope.timeline.has('ev:star-19') && scope.following.has('ev:star-19'));
  assert.equal(scope.keys.size, 24 + 20 - 1 + 1);
  assert.ok(!scope.keys.has('ev:other-23') && !scope.keys.has('ev:star-20'));
});

test('查看统计不改变记录；单条已读同步两栏，关注角标只统计关注未读', () => {
  const scope = notificationScope([...feed('star', 2), ...feed('other', 1)], ['star'], notice);
  const seen = new Set();
  assert.equal(notificationUnread(scope, seen).keys.size, 4);
  assert.equal(seen.size, 0);
  const next = mergeSeenIds(seen, new Set(), scope.keys, ['ev:star-0']);
  assert.deepEqual(notificationUnread(scope, next), {
    keys: new Set(['ev:star-1', 'ev:other-0', notice]), timeline: 2, following: 1, notice: true,
  });
  const readNotice = mergeSeenIds(next, new Set(), scope.keys, [notice]);
  assert.deepEqual(notificationUnread(scope, readNotice), {
    keys: new Set(['ev:star-1', 'ev:other-0']), timeline: 2, following: 1, notice: false,
  });
});

test('全部已读只作用于当前并集；新增关注、公告换版仍未读', () => {
  const events = [...feed('other', 25), ...feed('star', 21), ...feed('later', 1)];
  const scope = notificationScope(events, ['star'], notice);
  const seen = mergeSeenIds(new Set(), new Set(), scope.keys, scope.keys);
  assert.equal(seen.size, 45);
  assert.equal(notificationUnread(scope, seen).keys.size, 0);
  const changed = notificationScope(events, ['later'], announcementKey('维护通知', 'v2'));
  assert.deepEqual(notificationUnread(changed, seen).keys, new Set(['ev:later-0', 'notice:v2:维护通知']));
  assert.equal(notificationScope([], [], announcementKey('  ', 'v1')).keys.size, 0);
});

test('兼容 v1 的事件和原文公告键，忽略无效记录', () => {
  assert.equal(SEEN_STORAGE_KEY, 'pf:notif-seen-ids:v1');
  const key = announcementKey('告'.repeat(80), 'v1');
  assert.equal(key, `notice:v1:${'告'.repeat(64)}`);
  const seen = parseSeenIds(JSON.stringify([null, 1, {}, '', ' ', 'ev:a-0', 'ev:a-0', key]));
  assert.equal(seen.size, 2);
  assert.equal(notificationUnread(notificationScope(feed('a', 1), [], key), seen).keys.size, 0);
  for (const raw of [null, '{', '{}', 'null']) assert.equal(parseSeenIds(raw).size, 0);
});

test('合并其他标签页的最新已读，限制历史时优先保留可见记录', () => {
  const current = new Set([notice, ...feed('old', 119).map(item => `ev:${item.id}`)]);
  const stored = new Set(['ev:star-0']);
  const scope = notificationScope(feed('star', 3), ['star'], notice);
  const next = mergeSeenIds(current, stored, scope.keys, ['ev:star-1', 'ev:outside']);
  assert.equal(next.size, 120);
  assert.ok(!next.has('ev:outside'));
  assert.deepEqual(notificationUnread(scope, parseSeenIds(JSON.stringify([...next]))).keys, new Set(['ev:star-2']));
  assert.ok(current.has('ev:old-0') && !next.has('ev:old-0'));
});

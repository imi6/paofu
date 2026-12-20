const { test } = require('node:test');
const assert = require('node:assert/strict');
const { bindingTodos, resumedFollowCount } = require('../lib/account-todos.ts');

test('pending and approved bindings suppress rejections only at the same station', () => {
  const retry = { stationId: 'c', status: 'rejected' };
  const bindings = [
    { stationId: 'a', status: 'rejected' },
    { stationId: 'a', status: 'pending' },
    { stationId: 'b', status: 'approved' },
    { stationId: 'b', status: 'rejected' },
    retry,
  ];
  assert.deepEqual(bindingTodos(bindings), { pending: 1, retryable: [retry] });
  assert.deepEqual(bindingTodos([]), { pending: 0, retryable: [] });
});

test('collecting without a recorded intake pause is not a resumption', () => {
  const stations = [{ id: 'a', collectionStatus: 'collecting' }];
  assert.equal(resumedFollowCount(null, stations, ['a']), 0);
  assert.equal(resumedFollowCount({ rows: {} }, stations, ['a']), 0);
  for (const status of ['collecting', 'unknown', 'full']) {
    const previous = { rows: { a: { status, mode: 'paused' } } };
    assert.equal(resumedFollowCount(previous, stations, ['a']), 0);
  }
});

test('count each followed paused-to-collecting station once', () => {
  const paused = { status: 'paused' };
  const previous = { rows: { a: paused, b: paused, c: paused } };
  const stations = [
    { id: 'a', collectionStatus: 'collecting' },
    { id: 'b', collectionStatus: 'collecting' },
    { id: 'c', collectionStatus: 'paused' },
  ];
  assert.equal(resumedFollowCount(previous, stations, ['a', 'a', 'c']), 1);
  assert.equal(resumedFollowCount(previous, stations, []), 0);
});

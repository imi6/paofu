const test = require('node:test');
const assert = require('node:assert/strict');
const { dayChange, formatPrice } = require('../lib/price-display.ts');
const { emptyFilters, readFilters, filterSuffix, filterHistory } = require('../app/updates/filters.ts');

test('seven-day changes use the previous calendar day, never a missing price or an earlier interval', () => {
  const points = ['2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-06', '2027-01-07']
    .map((date, i) => ({ date, amount: [1.1, 1.2, 1.1999, null, 2.2, 3.3, 3.3][i] }));
  assert.deepEqual(points.map((_, i) => dayChange(points, i)), [null, 0.1, -0.0001, null, null, null, 0]);
  assert.equal(formatPrice(1.2, 'zh-CN'), '1.20');
  assert.equal(formatPrice(0.0001, 'en'), '0.0001');
});

test('history URLs round-trip and clearing filters keeps the selected view', () => {
  const state = { ...emptyFilters, view: 'history', q: 'Ultra + Pro', station: 'desk-1', followed: true };
  assert.deepEqual(readFilters(new URLSearchParams(filterSuffix(state))), state);
  assert.equal(filterSuffix({ ...state, ...emptyFilters }), '?view=history');
  assert.equal(filterSuffix(readFilters(new URLSearchParams('view=unknown&kind=notice'))), '?kind=notice');
});

test('history filters quotes without requiring a recent price event or mutating the snapshot', () => {
  const prices = [{ id: '1', label: 'Ultra', unitText: '刀' }, { id: '2', label: 'Pro', unitText: '积分' }];
  const stations = [
    { name: 'North', platformTags: ['Claude'], id: 'n', quotes: prices },
    { name: 'South', platformTags: [], id: 's', quotes: prices },
    { name: 'Empty', platformTags: [], id: 'e', quotes: [] },
  ];
  const results = filterHistory(stations, { ...emptyFilters, q: 'north USD ULTRA' }, [], 'en');
  assert.deepEqual(results.map(s => s.quotes.map(q => q.id)), [['1']]);
  assert.equal(stations[0].quotes.length, 2);
  const followed = { ...emptyFilters, followed: true, q: '积分' };
  assert.deepEqual(filterHistory(stations, followed, ['s'], 'zh-CN').map(s => s.id), ['s']);
  assert.deepEqual(filterHistory(stations, { ...followed, station: 'n' }, ['s'], 'zh-CN'), []);
  assert.equal(filterHistory(stations, emptyFilters, [], 'zh-CN').length, 2);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { defaults, filterStations } = require('../lib/catalog.ts');
const {
  catalogUrl, primaryQuote, readCatalogPreferences, serializeCatalogPreferences, sortStations,
} = require('../lib/catalog-preferences.ts');

const quote = (label, amount, unitText = '刀') => ({ label, amount, unitText });
const read = (query, saved) => readCatalogPreferences(new URLSearchParams(query), saved);
const empty = { filters: defaults, sortBy: 'default' };

test('单价按首个匹配的主报价排序，不取全部档位最高价', () => {
  const a = { quotes: [quote('', '9'), quote('Pro', '300', '积分'), quote('Pro', '1')] };
  const b = { quotes: [quote('', '10'), quote('Pro', '2')] };
  const list = [a, b];
  const sorted = changes => {
    const filters = { ...defaults, ...changes };
    return sortStations(filterStations(list, filters, []), 'rate', filters);
  };
  assert.deepEqual(sorted({}), [b, a]);
  assert.deepEqual(sorted({ tier: '统一价' }), [b, a]);
  assert.deepEqual(sorted({ group: 'pro' }), [a, b]);
  assert.deepEqual(sorted({ tier: 'Pro', group: 'pro', unit: '刀' }), [b, a]);
  assert.equal(primaryQuote(a, { ...defaults, group: 'pro', unit: '刀' }), a.quotes[2]);
  assert.deepEqual(list, [a, b]);
});

test('零价有效，同价保序，缺失或无效报价排后，排序不修改原列表', () => {
  const list = [null, '0', 'NaN', '1', '1'].map((amount, id) => ({ id, quotes: amount === null ? [] : [quote('', amount)] }));
  assert.deepEqual(sortStations(list, 'rate', defaults).map(s => s.id), [3, 4, 1, 0, 2]);
  assert.deepEqual(sortStations(list, 'default', defaults).map(s => s.id), [0, 1, 2, 3, 4]);
});

test('无明确条件才恢复，显式筛选、排序及空值均以 URL 为准', () => {
  const preferences = read('platform=Gemini&view=open&type=coding&sort=rate');
  const saved = serializeCatalogPreferences(preferences);
  assert.deepEqual(read('ref=home', saved), preferences);
  assert.deepEqual(read('status=paused', saved), { ...empty, filters: { ...defaults, status: 'paused' } });
  assert.deepEqual(read('sort=seats', saved), { ...empty, sortBy: 'seats' });
  for (const query of ['q=', 'view=', 'sort=default', 'sort=bad', 'group=bad']) assert.deepEqual(read(query, saved), empty);
});

test('只保存公开选择项，不保存搜索词或其他参数，损坏或非法值安全回退', () => {
  const preferences = read('q=private&token=secret&model=Star&sort=updated');
  const saved = serializeCatalogPreferences(preferences);
  assert.deepEqual(JSON.parse(saved), { model: 'Star', sort: 'updated' });
  assert.equal(serializeCatalogPreferences(read('q=private')), null);
  for (const raw of ['{', 'null', '[]', '{"q":"private","view":"bad","sort":"bad","model":{},"type":"constructor"}']) {
    assert.deepEqual(read('', raw), empty);
  }
});

test('刷新与返回可从 URL 还原；重置清除偏好并保留无关参数和锚点', () => {
  const base = 'https://example.test/platforms?ref=home&sort=seats&tier=Pro#list';
  const next = read('q=star&group=flat&unit=刀&sort=rate');
  const url = new URL(catalogUrl(base, next), base);
  assert.deepEqual(read(url.search), next);
  assert.equal(catalogUrl(url.href, empty), '/platforms?ref=home#list');
  assert.equal(serializeCatalogPreferences(empty), null);
  assert.deepEqual(read('ref=home'), empty);
});

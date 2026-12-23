'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { compileFunction } = require('node:vm');
const ts = require('typescript');
require('./register.cjs');
const { billTime } = require('../lib/billing.ts');

// Only this TSX gets a private require; leave the shared loader and module cache alone.
const filename = require.resolve('../app/me/account-overview.tsx');
const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  fileName: filename,
  compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  },
});
const load = compileFunction(outputText, ['exports', 'require'], { filename });

async function overview(t, english, snapshots, bindings = []) {
  const getSnapshots = t.mock.fn(async () => {
    if (snapshots instanceof Error) throw snapshots;
    return snapshots;
  });
  const memberBindings = t.mock.fn(async () => {
    if (bindings instanceof Error) throw bindings;
    return bindings;
  });
  const dependencies = new Map([
    ['react/jsx-runtime', require('react/jsx-runtime')], ['next/link', 'a'],
    ['./account-overview.module.css', {}],
    ['@/lib/knife-usd', require('../lib/knife-usd.ts')],
    ['@/lib/billing', { billTime }], ['@/lib/external-snapshots', { getSnapshots }],
    ['@/lib/binding-types', require('../lib/binding-types.ts')],
    ['@/lib/station-bindings', { memberBindings }],
  ]);
  const page = {};
  load(page, id => {
    assert.ok(dependencies.has(id), `Unexpected import: ${id}`);
    return dependencies.get(id);
  });
  const tree = await page.AccountOverview({ memberId: 'alice', english });
  assert.deepEqual(getSnapshots.mock.calls.map(call => call.arguments), [['alice']]);
  assert.deepEqual(memberBindings.mock.calls.map(call => call.arguments), [['alice']]);
  const cards = find(tree, 'section');
  assert.equal(cards.length, 1);
  const external = cards[0];
  assert.ok(find(external, 'a').some(link => link.props.href === '/unsettled'));
  assert.ok(!find(external, 'a').some(link => link.props.href === '/bills'));
  assert.equal(text(find(external, 'h2')[0]), english ? 'Account linking' : '账号绑定');
  assert.ok(!text(external).includes('¥'));
  return { external };
}

// Inspect the returned React elements under --conditions=react-server, not HTML or CSS.
function find(node, type) {
  if (Array.isArray(node)) return node.flatMap(child => find(child, type));
  if (!node?.props) return [];
  return node.type === type ? [node] : find(node.props.children, type);
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join('');
  if (node?.props) return text(node.props.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}

const hub = {
  provider: 'apihub', masked: 'ab***yz', fetchedAt: '2026-05-01T12:00:00Z', entryCount: 3,
  totalUsd: '30.0000', settledUsd: '22.8766', unsettledUsd: '7.1234',
};
const key = { ...hub, provider: 'bykey', masked: 'cd***wx', settledUsd: '30.0000', unsettledUsd: '0.0000' };
const one19 = { ...hub, provider: '119', masked: 'ef***gh', totalUsd: '18.0000', settledUsd: '5.0000', unsettledUsd: '13.0000' };

for (const english of [false, true]) {
  const locale = english ? 'en' : 'zh-CN';
  const empty = english ? 'No previous check' : '暂无查询记录';
  const unavailable = english ? 'Previous results are temporarily unavailable.' : '暂时无法读取上次查询结果。';

  test(`${locale}: 账号绑定按平台显示脱敏查询摘要`, async t => {
    const { external } = await overview(t, english, [key, hub, one19]);
    assert.ok(text(external).includes(english ? 'Link and verify accounts' : '绑定并验证各平台账号'));
    assert.ok(!text(external).includes(empty) && !text(external).includes(unavailable));
    for (const [name, snapshot] of [['APIHub', hub], [english ? 'Liangxu' : '量序云', key], [english ? '119 platform' : '119平台', one19]]) {
      const article = find(external, 'article').find(item => text(item).includes(name));
      assert.ok(text(article).includes(snapshot.masked));
      assert.ok(text(article).includes(english ? 'Last unsettled balance' : '上次未结算'));
      assert.deepEqual(find(article, 'strong').map(text), [snapshot === key ? '$0.00' : snapshot === one19 ? '$13.00' : '$7.1234']);
      assert.equal(find(article, 'time')[0].props.dateTime, snapshot.fetchedAt);
      assert.equal(find(article, 'a')[0].props.href, '/claim');
    }
  });

  test(`${locale}: 外站真实零与另一平台无历史并存`, async t => {
    const { external } = await overview(t, english, [key]);
    const articles = find(external, 'article');
    const missing = articles.find(item => text(item).includes('APIHub'));
    const zero = articles.find(item => text(item).includes(english ? 'Liangxu' : '量序云'));
    assert.ok(text(missing).includes(empty) && !text(missing).includes('$'));
    assert.ok(text(zero).includes('$0.00') && !text(zero).includes(empty));
    assert.ok(!text(external).includes(unavailable));
    assert.equal(find(missing, 'a')[0].props.href, '/claim');
    assert.equal(find(zero, 'a')[0].props.href, '/claim');
  });

  test(`${locale}: 无查询记录的“去查询”直达自助领号`, async t => {
    const { external } = await overview(t, english, []);
    const articles = find(external, 'article');
    assert.deepEqual(articles.map(article => find(article, 'a').map(link => link.props.href)),
      [['/claim'], ['/claim'], ['/claim']]);
    assert.ok(articles.every(article => text(article).includes(english ? 'Check now' : '去查询')));
  });

  test(`${locale}: 已有绑定账号时跳转到该号台账单`, async t => {
    const bindings = [
      { id: 'b1', stationId: 'station-a', stationName: 'A', accountId: 'acc-a', masked: 'ac***-a', status: 'approved', createdAt: '', reviewedAt: '' },
      { id: 'b2', stationId: 'station-p', stationName: 'P', accountId: 'acc-p', masked: 'ac***-p', status: 'pending', createdAt: '', reviewedAt: '' },
      { id: 'b3', stationId: 'station-119', stationName: '119', accountId: 'acc-119', masked: 'ac***19', status: 'approved', createdAt: '', reviewedAt: '', provider: '119' },
      { id: 'b4', stationId: 'station-r', stationName: 'R', accountId: 'acc-r', masked: 'ac***-r', status: 'rejected', createdAt: '', reviewedAt: '', provider: '119' },
    ];
    const { external } = await overview(t, english, [hub, key, one19], bindings);
    const articles = find(external, 'article');
    assert.deepEqual(articles.map(article => find(article, 'a')[0].props.href),
      ['/bills?station=station-a', '/claim', '/bills?station=station-119']);
    assert.ok(articles.every(article => text(article).includes(english ? 'View details' : '查看详情')));
  });

  test(`${locale}: 绑定列表读取失败时回退到自助领号`, async t => {
    const { external } = await overview(t, english, [hub, key, one19], new Error('offline'));
    const articles = find(external, 'article');
    assert.deepEqual(articles.map(article => find(article, 'a')[0].props.href), ['/claim', '/claim', '/claim']);
  });

  test(`${locale}: 外站读取失败不显示零或无历史`, async t => {
    const { external } = await overview(t, english, new Error('offline'));
    assert.ok(text(external).includes(unavailable));
    assert.ok(!text(external).includes(empty) && !text(external).includes('$'));
  });
}

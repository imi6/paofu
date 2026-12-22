'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { compileFunction } = require('node:vm');
const ts = require('typescript');
require('./register.cjs');
const { billTime } = require('../lib/billing.ts');
const statement = require('../app/bills/statement.ts');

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

async function overview(t, english, bills, snapshots) {
  const reader = result => t.mock.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  const getMemberBills = reader(bills);
  const getSnapshots = reader(snapshots);
  const dependencies = new Map([
    ['react/jsx-runtime', require('react/jsx-runtime')], ['next/link', 'a'],
    ['./account-overview.module.css', {}], ['../bills/statement', statement],
    ['@/lib/knife-usd', require('../lib/knife-usd.ts')],
    ['@/lib/billing', { getMemberBills, billTime }], ['@/lib/external-snapshots', { getSnapshots }],
  ]);
  const page = {};
  load(page, id => {
    assert.ok(dependencies.has(id), `Unexpected import: ${id}`);
    return dependencies.get(id);
  });
  const tree = await page.AccountOverview({ memberId: 'alice', english });
  for (const read of [getMemberBills, getSnapshots]) {
    assert.deepEqual(read.mock.calls.map(call => call.arguments), [['alice']]);
  }
  const cards = find(tree, 'section');
  const site = cards.find(card => find(card, 'a').some(link => link.props.href === '/bills'));
  const external = cards.find(card => find(card, 'a').some(link => link.props.href === '/unsettled'));
  assert.ok(site && external && site !== external);
  assert.equal(text(find(site, 'h2')[0]), english ? 'Verified amount due on this site' : '本站已核待付');
  assert.equal(text(find(external, 'h2')[0]), english ? 'External balances' : '外站未结算');
  assert.ok(!text(site).includes('$') && !text(external).includes('¥'));
  return { site, external };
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

const bill = (status, cnyFen, memberId = 'alice') => ({ memberId, status, cnyFen });
const rows = [
  bill('verified', 1200), bill('verified', 3), bill('paid', 499), bill('paid', 2),
  bill('pending', null), bill('verified', 9999, 'bob'), bill('paid', 8888, 'bob'), bill('pending', null, 'bob'),
];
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
  const billsError = english ? 'Bills are unavailable. Please try again later.' : '账单暂时无法读取，请稍后重试。';
  function amounts(site, due, pending, paid) {
    assert.deepEqual(find(site, 'strong').map(text), [due]);
    const labels = find(site, 'dt').map(text);
    const values = find(site, 'dd').map(text);
    assert.equal(values[labels.indexOf(english ? 'Bills under review' : '待核笔数')], english ? pending : `${pending} 笔`);
    assert.equal(values[labels.indexOf(english ? 'Payments recorded' : '已登记付款金额')], paid);
    assert.ok(!text(site).includes(billsError));
  }

  test(`${locale}: 只汇总本人已核待付、待核笔数和已登记付款，外站按平台显示脱敏未结算额`, async t => {
    const { site, external } = await overview(t, english, rows, [key, hub, one19]);
    amounts(site, '¥12.03', '1', '¥5.01');
    assert.ok(text(external).includes(english ? 'not the amount due on this site' : '不等于本站应付金额'));
    assert.ok(!text(external).includes(empty) && !text(external).includes(unavailable));
    for (const [name, snapshot] of [['APIHub', hub], [english ? 'Liangxu' : '量序云', key], [english ? '119 platform' : '119平台', one19]]) {
      const article = find(external, 'article').find(item => text(item).includes(name));
      assert.ok(text(article).includes(snapshot.masked));
      assert.ok(text(article).includes(english ? 'Last unsettled balance' : '上次未结算'));
      assert.deepEqual(find(article, 'strong').map(text), [snapshot === key ? '$0.00' : snapshot === one19 ? '$13.00' : '$7.1234']);
      assert.equal(find(article, 'time')[0].props.dateTime, snapshot.fetchedAt);
      assert.equal(find(article, 'a')[0].props.href, `/unsettled#${snapshot.provider}`);
    }
  });

  test(`${locale}: 本站空账单为零，外站真实零与另一平台无历史并存`, async t => {
    const { site, external } = await overview(t, english, [], [key]);
    amounts(site, '¥0.00', '0', '¥0.00');
    const articles = find(external, 'article');
    const missing = articles.find(item => text(item).includes('APIHub'));
    const zero = articles.find(item => text(item).includes(english ? 'Liangxu' : '量序云'));
    assert.ok(text(missing).includes(empty) && !text(missing).includes('$'));
    assert.ok(text(zero).includes('$0.00') && !text(zero).includes(empty));
    assert.ok(!text(external).includes(unavailable));
  });

  test(`${locale}: 账单读取失败不伪造零值，不影响外站摘要`, async t => {
    const { site, external } = await overview(t, english, new Error('offline'), [hub]);
    assert.ok(text(site).includes(billsError) && !text(site).includes('¥'));
    assert.equal(find(site, 'dd').length, 0);
    assert.ok(text(external).includes('$7.1234') && !text(external).includes(unavailable));
  });

  test(`${locale}: 外站读取失败不显示零或无历史，不影响本站金额`, async t => {
    const { site, external } = await overview(t, english, rows, new Error('offline'));
    amounts(site, '¥12.03', '1', '¥5.01');
    assert.ok(text(external).includes(unavailable));
    assert.ok(!text(external).includes(empty) && !text(external).includes('$'));
  });
}

'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { SUPPLIER_PROVIDERS, resolveSupplierProvider } = require('../app/admin/suppliers/providers.ts');

test('供应商平台标签按登记顺序排列，未知或缺失值默认回到第一个平台', () => {
  assert.deepEqual(SUPPLIER_PROVIDERS.map(provider => provider.id), ['apihub', 'bykey', '119', 'g1', 'kangaroo', 'supper', 'tmd', 'nonoapi', 'hotkey', 'oai', '8088', 'xlink', 'lk999']);
  assert.equal(resolveSupplierProvider('apihub'), 'apihub');
  assert.equal(resolveSupplierProvider('bykey'), 'bykey');
  assert.equal(resolveSupplierProvider('119'), '119');
  assert.equal(resolveSupplierProvider('g1'), 'g1');
  assert.equal(resolveSupplierProvider('kangaroo'), 'kangaroo');
  assert.equal(resolveSupplierProvider('supper'), 'supper');
  assert.equal(resolveSupplierProvider('tmd'), 'tmd');
  assert.equal(resolveSupplierProvider('nonoapi'), 'nonoapi');
  assert.equal(resolveSupplierProvider('hotkey'), 'hotkey');
  assert.equal(resolveSupplierProvider('oai'), 'oai');
  assert.equal(resolveSupplierProvider('8088'), '8088');
  assert.equal(resolveSupplierProvider('xlink'), 'xlink');
  assert.equal(resolveSupplierProvider('lk999'), 'lk999');
  assert.equal(resolveSupplierProvider(['bykey', 'apihub']), 'bykey');
  assert.equal(resolveSupplierProvider(undefined), 'apihub');
  assert.equal(resolveSupplierProvider(''), 'apihub');
  assert.equal(resolveSupplierProvider('unknown'), 'apihub');
  assert.equal(resolveSupplierProvider(['nope']), 'apihub');
});

test('后台导航只保留一个供应商账号查询入口', () => {
  const source = fs.readFileSync(require.resolve('../app/admin/nav.tsx'), 'utf8');
  assert.match(source, /\["suppliers", "供应商账号查询", "Supplier account lookup"\]/);
  assert.doesNotMatch(source, /\["apihub",/);
  assert.doesNotMatch(source, /\["bykey",/);
});

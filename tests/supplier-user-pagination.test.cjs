"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { SUPPLIER_USER_PAGE_SIZE, supplierUserPage } = require("../app/admin/suppliers/pagination.ts");

test("供应商用户列表默认每页 20 条并正确计算分页", () => {
  const users = Array.from({ length: 45 }, (_, index) => index + 1);
  assert.equal(SUPPLIER_USER_PAGE_SIZE, 20);
  assert.deepEqual(supplierUserPage(users, 1), {
    items: users.slice(0, 20), page: 1, pageCount: 3, total: 45,
  });
  assert.deepEqual(supplierUserPage(users, 2), {
    items: users.slice(20, 40), page: 2, pageCount: 3, total: 45,
  });
  assert.deepEqual(supplierUserPage(users, 3), {
    items: users.slice(40), page: 3, pageCount: 3, total: 45,
  });
});

test("供应商用户列表页码越界或非法时安全回落", () => {
  const users = [1, 2, 3];
  assert.deepEqual(supplierUserPage(users, 99), { items: users, page: 1, pageCount: 1, total: 3 });
  assert.deepEqual(supplierUserPage(users, -1), { items: users, page: 1, pageCount: 1, total: 3 });
  assert.deepEqual(supplierUserPage(users, Number.NaN), { items: users, page: 1, pageCount: 1, total: 3 });
  assert.deepEqual(supplierUserPage([], 1), { items: [], page: 1, pageCount: 1, total: 0 });
  assert.deepEqual(supplierUserPage(users, 1, 0), { items: users, page: 1, pageCount: 1, total: 3 });
});

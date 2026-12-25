"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { inventoryTab, inventoryTabHref } = require("../app/admin/inventory/tabs.ts");

test("账号库存只接受库存总览、已领账号和分配记录三个 tab", () => {
  assert.equal(inventoryTab("claimed"), "claimed");
  assert.equal(inventoryTab("allocations"), "allocations");
  assert.equal(inventoryTab("stock"), "stock");
  for (const value of ["", "unknown", null, undefined, ["claimed"], 1]) {
    assert.equal(inventoryTab(value), "stock", String(value));
  }
});

test("账号库存 tab 链接按页面生成并保留已领账号的号台筛选", () => {
  assert.equal(inventoryTabHref("/ops/inventory", "stock"), "/ops/inventory");
  assert.equal(inventoryTabHref("/ops/inventory", "claimed"), "/ops/inventory?tab=claimed");
  assert.equal(inventoryTabHref("/ops/inventory", "claimed", { station: "desk-1" }),
    "/ops/inventory?tab=claimed&station=desk-1");
  assert.equal(inventoryTabHref("/ops/inventory", "allocations"), "/ops/inventory?tab=allocations");
  assert.equal(inventoryTabHref("/ops/inventory", "allocations", { page: 1, station: "desk-1" }),
    "/ops/inventory?tab=allocations");
  assert.equal(inventoryTabHref("/ops/inventory", "allocations", { page: 3 }),
    "/ops/inventory?tab=allocations&page=3");
});

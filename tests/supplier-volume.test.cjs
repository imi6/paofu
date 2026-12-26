"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseSupplierVolumeUnits, formatSupplierVolumeUnits, nextSupplierVolume, normalizeSupplierVolumeInput,
} = require("../lib/supplier-volume.ts");

test("总供应商跑量金额按 1/10000 USD 整数解析与格式化", () => {
  assert.equal(parseSupplierVolumeUnits("1531698.5000"), 15316985000n);
  assert.equal(parseSupplierVolumeUnits("0.0001"), 1n);
  assert.equal(parseSupplierVolumeUnits("bad"), null);
  assert.equal(parseSupplierVolumeUnits("1.2"), null);
  assert.equal(formatSupplierVolumeUnits(15316985000n), "1531698.5000");
  assert.equal(formatSupplierVolumeUnits(1n), "0.0001");
});

test("首次快照以当前上游累计值作为跑量总额起点", () => {
  assert.deepEqual(
    nextSupplierVolume(null, { accountHash: "a1", totalUsd: "100.0000", fetchedAt: "2026-12-26T01:00:00.000Z" }),
    {
      accountHash: "a1",
      lastTotalUnits: 1000000n,
      accumulatedUnits: 1000000n,
      lastFetchedAt: "2026-12-26T01:00:00.000Z",
    },
  );
});

test("同一账号只累加超过高水位的新增跑量", () => {
  const state = {
    accountHash: "a1",
    lastTotalUnits: "1000000",
    accumulatedUnits: "5000000",
    lastFetchedAt: "2026-12-26T01:00:00.000Z",
  };
  assert.deepEqual(
    nextSupplierVolume(state, { accountHash: "a1", totalUsd: "120.5000", fetchedAt: "2026-12-26T02:00:00.000Z" }),
    {
      accountHash: "a1",
      lastTotalUnits: 1205000n,
      accumulatedUnits: 5205000n,
      lastFetchedAt: "2026-12-26T02:00:00.000Z",
    },
  );
  assert.deepEqual(
    nextSupplierVolume(state, { accountHash: "a1", totalUsd: "80.0000", fetchedAt: "2026-12-26T03:00:00.000Z" }),
    {
      accountHash: "a1",
      lastTotalUnits: 1000000n,
      accumulatedUnits: 5000000n,
      lastFetchedAt: "2026-12-26T03:00:00.000Z",
    },
  );
});

test("总供应商账号更换时把新账号当前总额加入历史总额", () => {
  const state = {
    accountHash: "old-account",
    lastTotalUnits: "1000000",
    accumulatedUnits: "5000000",
    lastFetchedAt: "2026-12-26T01:00:00.000Z",
  };
  assert.deepEqual(
    nextSupplierVolume(state, { accountHash: "new-account", totalUsd: "12.3400", fetchedAt: "2026-12-26T02:00:00.000Z" }),
    {
      accountHash: "new-account",
      lastTotalUnits: 123400n,
      accumulatedUnits: 5123400n,
      lastFetchedAt: "2026-12-26T02:00:00.000Z",
    },
  );
});

test("旧快照不会重复累加，非法快照直接拒绝", () => {
  const state = {
    accountHash: "a1",
    lastTotalUnits: "1000000",
    accumulatedUnits: "1000000",
    lastFetchedAt: "2026-12-26T02:00:00.000Z",
  };
  assert.equal(
    nextSupplierVolume(state, { accountHash: "a1", totalUsd: "120.0000", fetchedAt: "2026-12-26T02:00:00.000Z" }),
    null,
  );
  assert.equal(
    nextSupplierVolume(state, { accountHash: "a1", totalUsd: "120.0000", fetchedAt: "2026-12-26T01:59:59.999Z" }),
    null,
  );
  assert.throws(() => nextSupplierVolume(state, { accountHash: "a1", totalUsd: "12", fetchedAt: "2026-12-26T03:00:00.000Z" }));
  assert.throws(() => nextSupplierVolume(state, { accountHash: "", totalUsd: "12.0000", fetchedAt: "2026-12-26T03:00:00.000Z" }));
});

test("自定义历史额度支持整数与最多 4 位小数并统一为 4 位", () => {
  assert.equal(normalizeSupplierVolumeInput("123456"), "123456.0000");
  assert.equal(normalizeSupplierVolumeInput("123,456.78"), "123456.7800");
  assert.equal(normalizeSupplierVolumeInput(" 0.0001 "), "0.0001");
  assert.equal(normalizeSupplierVolumeInput(""), null);
  assert.equal(normalizeSupplierVolumeInput("-1"), null);
  assert.equal(normalizeSupplierVolumeInput("1.23456"), null);
  assert.equal(normalizeSupplierVolumeInput("abc"), null);
});

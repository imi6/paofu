"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { canonicalKnifeUsd, remainingKnifeUsd, formatKnifeUsd, wholeKnifeUsd, addKnifeUsd } = require("../lib/knife-usd.ts");

test("管理员输入的已结算刀数规范化为四位小数", () => {
  for (const [input, expected] of [
    ["0", "0.0000"], ["12", "12.0000"], ["12.5", "12.5000"], ["12.3456", "12.3456"],
    ["00012.30", "12.3000"], [" 7.1 ", "7.1000"], ["999999999999.9999", "999999999999.9999"],
  ]) assert.equal(canonicalKnifeUsd(input), expected, input);
  for (const bad of ["", "   ", "-1", "+1", "1.", ".5", "1.23456", "1e3", "NaN", "1,000", "1".repeat(13), "１", null]) {
    assert.equal(canonicalKnifeUsd(bad), null, String(bad));
  }
});

test("可申请结算刀数 = 总供应刀数 − 已结算刀数，最低为零且精度精确", () => {
  assert.equal(remainingKnifeUsd("30.5000", "5.1234"), "25.3766");
  assert.equal(remainingKnifeUsd("30.5000", null), "30.5000");
  assert.equal(remainingKnifeUsd("30.5000", undefined), "30.5000");
  assert.equal(remainingKnifeUsd("30.5000", "30.5000"), "0.0000");
  assert.equal(remainingKnifeUsd("30.5000", "99.0000"), "0.0000");
  assert.equal(remainingKnifeUsd("999999999999.9999", "0.0001"), "999999999999.9998");
  assert.equal(remainingKnifeUsd("not-money", "1.0000"), null);
  assert.equal(remainingKnifeUsd("10.0000", "1.2"), null);
  assert.equal(formatKnifeUsd(remainingKnifeUsd("30.5000", "5.1234")), "$25.3766");
});

test("提现只结算整数 USD，小数部分保留在余额", () => {
  assert.equal(wholeKnifeUsd("731.2515"), "731.0000");
  assert.equal(wholeKnifeUsd("731.9999"), "731.0000");
  assert.equal(wholeKnifeUsd("1.0000"), "1.0000");
  assert.equal(wholeKnifeUsd("0.9999"), "0.0000");
  assert.equal(wholeKnifeUsd("0.0000"), "0.0000");
  assert.equal(wholeKnifeUsd("999999999999.9999"), "999999999999.0000");
  assert.equal(wholeKnifeUsd("not-money"), null);
  assert.equal(wholeKnifeUsd("10.000"), null);
  assert.equal(addKnifeUsd("2.5000", "7.0000"), "9.5000");
  assert.equal(addKnifeUsd("0.0001", "0.0002"), "0.0003");
  assert.equal(addKnifeUsd("not-money", "1.0000"), null);
});


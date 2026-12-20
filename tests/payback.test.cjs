const test = require("node:test");
const assert = require("node:assert/strict");
const { estimatePayback } = require("../lib/payback.ts");

test("扣除每日成本后整天向上取整，累计用量按实际回本点向上取四位", () => {
  assert.deepEqual(estimatePayback("2", "100", "10", "5"), {
    dailyRevenue: "20.00", dailyNet: "15.00", days: "7", usage: "66.6667",
  });
  assert.equal(estimatePayback("3", "1", "1", "").usage, "0.3334");
  assert.equal(estimatePayback("10", "0.0001", "1", "").usage, "0.0001");
});

test("空日成本按零，恰好整除不多算一天或多进一位", () => {
  const expected = { dailyRevenue: "0.02", dailyNet: "0.02", days: "3", usage: "0.6" };
  assert.deepEqual(estimatePayback("0.1", "0.06", "0.2", ""), expected);
  assert.deepEqual(estimatePayback("0.1", "0.06", "0.2", "0"), expected);
});

test("收入和净收益独立四舍五入，回本不使用显示金额", () => {
  assert.deepEqual(estimatePayback("1.005", "1.002", "1", "0.004"), {
    dailyRevenue: "1.01", dailyNet: "1.00", days: "2", usage: "1.001",
  });
});

test("日净收益仅 0.0000000001 元时仍可回本，微亏不显示负零", () => {
  assert.deepEqual(estimatePayback("0.0001", "0.0001", "1.000001", "0.0001"), {
    dailyRevenue: "0.00", dailyNet: "0.00", days: "1000000", usage: "1000001",
  });
  assert.deepEqual(estimatePayback("0.0001", "0.0001", "0.999999", "0.0001"), {
    dailyRevenue: "0.00", dailyNet: "0.00", days: null, usage: null,
  });
});

test("零投入仅在净收益为正时立即回本，持平或亏损没有回本点", () => {
  assert.deepEqual(estimatePayback("2", "0", "1", "1"), {
    dailyRevenue: "2.00", dailyNet: "1.00", days: "0", usage: "0",
  });
  assert.deepEqual(estimatePayback("2", "0", "1", "2"), {
    dailyRevenue: "2.00", dailyNet: "0.00", days: null, usage: null,
  });
  assert.deepEqual(estimatePayback("2", "1", "1", "2.005"), {
    dailyRevenue: "2.00", dailyNet: "-0.01", days: null, usage: null,
  });
});

test("金额、天数和累计用量超过安全整数仍精确", () => {
  const max = "999999999999.9999";
  assert.deepEqual(estimatePayback(max, max, "10000", ""), {
    dailyRevenue: "9999999999999999.00", dailyNet: "9999999999999999.00", days: "1", usage: "1",
  });
  assert.deepEqual(estimatePayback("0.0001", max, "0.000001", ""), {
    dailyRevenue: "0.00", dailyNet: "0.00", days: "9999999999999999000000", usage: "9999999999999999",
  });
});

test("拒绝零单价、零日用量、缺失必填项及超精度输入", () => {
  assert.equal(estimatePayback("0.0000", "1", "1", ""), null);
  assert.equal(estimatePayback("1", "1", "0.000000", ""), null);
  for (const bad of ["", "1.00000"]) {
    assert.equal(estimatePayback(bad, "1", "1", ""), null);
    assert.equal(estimatePayback("1", bad, "1", ""), null);
  }
  assert.equal(estimatePayback("1", "1", "", ""), null);
  assert.equal(estimatePayback("1", "1", "1.0000000", ""), null);
  assert.equal(estimatePayback("1", "1", "1", "1.00000"), null);
});

test("各字段都拒绝非字符串、非常规十进制及超长输入", () => {
  for (const bad of [null, undefined, 1, " ", " 1", "-1", "+1", ".1", "1.", "1e3", "0xff", "NaN", "Infinity", "1".repeat(13), "9".repeat(5000)]) {
    assert.equal(estimatePayback(bad, "1", "1", ""), null);
    assert.equal(estimatePayback("1", bad, "1", ""), null);
    assert.equal(estimatePayback("1", "1", bad, ""), null);
    assert.equal(estimatePayback("1", "1", "1", bad), null);
  }
});

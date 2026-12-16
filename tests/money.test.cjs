const test = require("node:test");
const assert = require("node:assert/strict");
const { estimate } = require("../lib/money.ts");

test("单价乘用量得人民币，按人民币/USDT 汇率折算并保留两位", () => {
  assert.deepEqual(estimate("1.9", "100", "7.2"), { cny: "190.00", usdt: "26.39" });
  assert.deepEqual(estimate("0.1", "0.2", "0.25"), { cny: "0.02", usdt: "0.08" });
});

test("两种金额独立四舍五入，不用人民币的舍入结果二次折算", () => {
  assert.deepEqual(estimate("1.005", "1", "2"), { cny: "1.01", usdt: "0.50" });
  assert.deepEqual(estimate("0.0049", "1", "0.5"), { cny: "0.00", usdt: "0.01" });
  assert.deepEqual(estimate("0.0001", "0.000050", "0.000001"), { cny: "0.00", usdt: "0.01" });
});

test("超过 Number 安全整数的乘积仍精确", () => {
  assert.deepEqual(estimate("999999999999.9999", "10000", "2"), {
    cny: "9999999999999999.00",
    usdt: "4999999999999999.50",
  });
});

test("用量和单价可以为零，汇率必须大于零", () => {
  const zero = { cny: "0.00", usdt: "0.00" };
  assert.deepEqual(estimate("1", "0", "7"), zero);
  assert.deepEqual(estimate("0.0000", "100", "7"), zero);
  assert.equal(estimate("1", "0", "0.000000"), null);
});

test("拒绝超精度、超长、负数和非十进制输入", () => {
  assert.equal(estimate("1.00000", "1", "1"), null);
  assert.equal(estimate("1", "1.0000001", "1"), null);
  assert.equal(estimate("1", "1", "1.0000001"), null);
  for (const bad of ["", " ", "-1", "+1", "1.", "1e3", "0xff", "NaN", "Infinity", "1".repeat(13), "9".repeat(5000)]) {
    assert.equal(estimate(bad, "1", "1"), null);
    assert.equal(estimate("1", bad, "1"), null);
    assert.equal(estimate("1", "1", bad), null);
  }
});

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseUnits, formatUnits, parseTiers, splitUsage, priceUsage, dayAt, nextDay,
} = require("../lib/usage-math.ts");

const MAX_UNITS = 9_999_999_999_999;

test("累计读数最多九位整数和四位小数，按整数精确往返", () => {
  for (const [text, units] of [["0", 0], ["0.0001", 1], ["1.01", 10_100], ["999999999.9999", MAX_UNITS]]) {
    assert.equal(parseUnits(text), units);
    assert.equal(formatUnits(units), text);
  }
  assert.equal(formatUnits(parseUnits(" 00100.0000 ")), "100");
  for (const text of ["", "-1", "+1", "1.", "1e3", "1.00001", "1000000000", "NaN", "Infinity"]) {
    assert.throws(() => parseUnits(text));
  }
});

test("拒绝非法整数、越界累计量与段内回退", () => {
  for (const bad of [-1, 0.1, NaN, Infinity, MAX_UNITS + 1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => formatUnits(bad));
    assert.throws(() => splitUsage(0, bad, "1", []));
    assert.throws(() => priceUsage([{ fromUnits: bad, toUnits: bad, amount: "1" }], "7"));
  }
  assert.throws(() => splitUsage(2, 1, "1", []));
  assert.throws(() => priceUsage([{ fromUnits: 2, toUnits: 1, amount: "1" }], "7"));
  assert.throws(() => priceUsage([...splitUsage(0, MAX_UNITS, "1", []), ...splitUsage(0, 1, "1", [])], "7"));
});

test("阶梯须按正阈值严格递增，分段时也校验外部传入的规则", () => {
  assert.deepEqual(parseTiers(""), []);
  assert.deepEqual(parseTiers(" 0.0001 = 1.25\r\n2 = 0.0001\n"), [
    { fromUnits: 1, amount: "1.25" }, { fromUnits: 20_000, amount: "0.0001" },
  ]);
  for (const text of ["0=1", "1", "1=1=1", "1=", "1=0", "1=-1", "1=1.00001", "1=2\n1.00=3", "2=1\n1=2"]) {
    assert.throws(() => parseTiers(text));
  }
  assert.throws(() => splitUsage(0, 10, "1", [{ fromUnits: 10.5, amount: "2" }]));
});

test("阶梯按当日累计量绝对阈值切分，边界不重计，调价不重置阶梯", () => {
  const tiers = parseTiers("100=2\n150=3");
  const first = { fromUnits: 900_000, toUnits: 1_000_000, amount: "1" };
  const second = { fromUnits: 1_000_000, toUnits: 1_500_000, amount: "2" };
  const last = { fromUnits: 1_500_000, toUnits: 1_600_000, amount: "3" };
  const slices = splitUsage(900_000, 1_600_000, "1", tiers);
  assert.deepEqual(slices, [first, second, last]);
  assert.deepEqual(splitUsage(900_000, 1_000_000, "1", tiers), [first]);
  assert.deepEqual(splitUsage(1_000_000, 1_500_000, "4", tiers), [second]);
  assert.deepEqual(splitUsage(1_500_000, 1_600_000, "5", tiers), [last]);
  assert.deepEqual(priceUsage(slices, "7"), { usageUnits: 700_000, cnyFen: 14_000, usdt: "20.00" });
});

test("零增量仍保留一个对应单价的有效分段，可以核定零金额", () => {
  for (const [units, amount] of [[0, "1.9"], [10_000, "2"], [MAX_UNITS, "2"]]) {
    const slices = splitUsage(units, units, "1.9", parseTiers("1=2"));
    assert.deepEqual(slices, [{ fromUnits: units, toUnits: units, amount }]);
    assert.deepEqual(priceUsage(slices, "7"), { usageUnits: 0, cnyFen: 0, usdt: "0.00" });
  }
});

function sameDaySlices(tiers) {
  return [
    ...splitUsage(parseUnits("100"), parseUnits("300"), "1.9", tiers),
    ...splitUsage(parseUnits("300"), parseUnits("600"), "2.1", tiers),
    ...splitUsage(parseUnits("600"), parseUnits("800"), "1.8", tiers),
  ];
}

test("同日 100→300→600→800 两次调价，无阶梯时按三段增量计价", () => {
  const slices = sameDaySlices([]);
  // 200 × 1.9 + 300 × 2.1 + 200 × 1.8 = 380 + 630 + 360 = 1370 元。
  assert.deepEqual(priceUsage(slices, "7"), { usageUnits: 7_000_000, cnyFen: 137_000, usdt: "195.71" });
});

test("相同读数与调价，另设 600=0.7 的固定阶梯时为 1150 元", () => {
  const slices = sameDaySlices(parseTiers("600=0.7"));
  assert.deepEqual(priceUsage(slices, "7"), { usageUnits: 7_000_000, cnyFen: 115_000, usdt: "164.29" });
});

test("先汇总分段，再以原始总额对人民币与 USDT 各自舍入一次", () => {
  const slices = [...splitUsage(0, 10_000, "0.002", []), ...splitUsage(10_000, 20_000, "0.003", [])];
  assert.deepEqual(priceUsage(slices, "2"), { usageUnits: 20_000, cnyFen: 1, usdt: "0.00" });
  assert.deepEqual(priceUsage(slices, "1"), { usageUnits: 20_000, cnyFen: 1, usdt: "0.01" });
  assert.deepEqual(priceUsage(splitUsage(0, 1, "0.0001", []), "0.000001"), {
    usageUnits: 1, cnyFen: 0, usdt: "0.01",
  });
});

test("大整数乘积保持精度，人民币分恰好为安全整数上限时通过，再增加半分则拒绝", () => {
  const slices = [
    ...splitUsage(0, 1_000_000, "900719925474", []),
    ...splitUsage(1_000_000, 1_010_000, "9.91", []),
  ];
  assert.deepEqual(priceUsage(slices, "1"), {
    usageUnits: 1_010_000, cnyFen: Number.MAX_SAFE_INTEGER, usdt: "90071992547409.91",
  });
  assert.throws(() => priceUsage([...slices, ...splitUsage(1_010_000, 1_020_000, "0.005", [])], "1"));
});

test("拒绝无效金额、汇率与超精度输入", () => {
  for (const bad of ["", "0", "-1", "1e1", "1.0000001", "9".repeat(13), 1]) {
    assert.throws(() => priceUsage([{ fromUnits: 0, toUnits: 1, amount: bad }], "1"));
    assert.throws(() => priceUsage([], bad));
  }
  assert.throws(() => splitUsage(0, 0, "1.00001", []));
});

test("按指定时区跨日，北京跨年与纽约夏令时 23 小时日", () => {
  const midnight = Date.parse("2025-12-31T16:00:00Z");
  assert.equal(dayAt(midnight - 1, "Asia/Shanghai"), "2025-12-31");
  assert.equal(dayAt(midnight, "Asia/Shanghai"), "2026-01-01");
  assert.equal(dayAt(midnight, "UTC"), "2025-12-31");
  const spring = Date.parse("2024-03-10T05:00:00Z");
  const next = spring + 23 * 3_600_000;
  assert.equal(dayAt(spring, "America/New_York"), "2024-03-10");
  assert.equal(dayAt(next - 1, "America/New_York"), "2024-03-10");
  assert.equal(dayAt(next, "America/New_York"), "2024-03-11");
  assert.throws(() => dayAt(NaN, "UTC"));
  assert.throws(() => dayAt(0, "Invalid/Zone"));
});

test("自然日递增跨闰日及年末，拒绝非法日期", () => {
  assert.equal(nextDay("2024-02-28"), "2024-02-29");
  assert.equal(nextDay("2024-02-29"), "2024-03-01");
  assert.equal(nextDay("2025-12-31"), "2026-01-01");
  for (const day of ["2025-02-29", "2024-04-31", "2025-13-01", "2025-1-1", "0000-01-01", "9999-12-31"]) {
    assert.throws(() => nextDay(day));
  }
});

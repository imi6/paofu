const { test } = require("node:test");
const assert = require("node:assert/strict");
const { billPrice, meterDays } = require("../app/bills/statement.ts");

const day = "2026-05-02";
const start = Date.parse("2026-05-01T16:01:02.003Z");
const change = start + 60_000;
const end = change + 90_000;
const segments = [
  { day, startMs: start, endMs: change, fromUnits: 50_000, toUnits: 62_345, amount: "2.5", reason: "price" },
  { day, startMs: change, endMs: end, fromUnits: 62_345, toUnits: 82_345, amount: "3.5", reason: "close" },
];
const legacy = {
  id: "old", memberId: "alice", stationId: "desk", stationName: "Desk", quoteLabel: "统一价", unitText: "积分",
  startDate: day, endDate: day, amount: "2.5", rate: "7", usage: 4, cnyFen: 1000, usdt: "1.43", status: "paid",
  receipt: "R01", createdAt: "2026-05-02T19:30:00Z", verifiedAt: "2026-05-02T19:40:00Z", paidAt: "2026-05-02T19:50:00Z",
};
const metered = {
  ...legacy, id: "meter", status: "verified", usage: 3.2345, cnyFen: 1009, usdt: "1.44", receipt: null, paidAt: null, segments,
};

test("多段显示分段，单段采用段内价格且零增量不会丢失", () => {
  assert.equal(billPrice(metered, "zh-CN", "积分"), "分段");
  assert.equal(billPrice(legacy, "zh-CN", "积分"), "¥2.5/积分");
  const bill = { ...metered, usage: 0, cnyFen: 0, usdt: "0.00", segments: [{ ...segments[1], toUnits: 62_345 }] };
  assert.equal(billPrice(bill, "zh-CN", "积分"), "¥3.5/积分");
});

test("待核日按计量日取已计增量，已封未出账仍显示，已出账不重复展示", () => {
  const current = { day, billId: null, closed: false, usageUnits: 32_345, segments };
  const closed = { ...current, day: "2026-05-01", closed: true, usageUnits: 0 };
  const billed = { ...closed, day: "2026-04-30", billId: "old" };
  const meter = { day, units: 82_345, state: "review", reviewUnits: 12, days: [billed, closed, current] };
  assert.deepEqual(meterDays(meter), { current, unbilled: [closed, current] });
});

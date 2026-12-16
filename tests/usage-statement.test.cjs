const { test } = require("node:test");
const assert = require("node:assert/strict");
const billing = require("../lib/billing.ts");
const { billPrice, getStatement, meterDays, statementCsv, statementTotals } = require("../app/bills/statement.ts");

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

function rows(bills, locale) {
  const csv = statementCsv(bills, locale);
  assert.ok(csv.startsWith("\ufeff") && csv.endsWith("\r\n"));
  return csv.slice(1, -2).split("\r\n").map((line) => line.slice(1, -1).split('","'));
}

test("旧手工单独导出仍是原 16 列，混合导出保留全部原列", () => {
  const [header, original] = rows([legacy], "en");
  assert.equal(header.length, 16);
  assert.deepEqual(original, ["old", day, day, "Desk", "Flat rate", "point", "2.5", "7", "4", "10.00", "1.43", "Paid", "R01",
    legacy.createdAt, legacy.verifiedAt, legacy.paidAt]);
  assert.deepEqual(rows([{ ...legacy, segments: [] }], "en"), [header, original]);
  const [mixedHeader, mixedLegacy] = rows([legacy, metered], "en");
  assert.deepEqual(mixedHeader.slice(0, 16), header);
  assert.deepEqual(mixedLegacy.slice(0, 16), original);
  assert.ok(mixedLegacy.slice(16).every((value) => value === ""));
});

test("多段按历史读数、时点和单价导出，金额和用量仅汇总一次", () => {
  const [header, summary, first, second] = rows([metered], "en");
  assert.deepEqual(header.slice(16), ["Segment #", "Metering day", "Segment start (UTC)", "Segment end (UTC)",
    "Start reading", "End reading", "Increment", "Segment unit price (CNY)", "Reason"]);
  assert.deepEqual(summary.slice(6, 12), ["Segmented", "7", "3.2345", "10.09", "1.44", "Verified"]);
  assert.ok(summary.slice(16).every((value) => value === ""));
  for (const row of [first, second]) {
    assert.equal(row.length, header.length);
    assert.equal(row[0], "meter");
    assert.ok(row.slice(1, 16).every((value) => value === ""));
  }
  assert.deepEqual(first.slice(16), ["1", day, "2026-05-01T16:01:02.003Z", "2026-05-01T16:02:02.003Z", "5", "6.2345", "1.2345", "2.5", "Price change"]);
  assert.deepEqual(second.slice(16), ["2", day, "2026-05-01T16:02:02.003Z", "2026-05-01T16:03:32.003Z", "6.2345", "8.2345", "2", "3.5", "Close"]);
  const zh = rows([metered]);
  assert.equal(zh[1][6], "分段");
  assert.equal(zh[2].at(-1), "调价");
  assert.equal(billPrice(metered, "zh-CN", "积分"), "分段");
  assert.deepEqual(statementTotals([legacy, metered], "verified"), { count: 1, cny: "10.09", usdt: "1.44" });
});

test("单段采用段内价格且零增量不会丢失", () => {
  const bill = { ...metered, usage: 0, cnyFen: 0, usdt: "0.00", segments: [{ ...segments[1], toUnits: 62_345 }] };
  const [, summary, detail] = rows([bill]);
  assert.equal(billPrice(bill, "zh-CN", "积分"), "¥3.5/积分");
  assert.deepEqual(summary.slice(6, 11), ["3.5", "7", "0", "0.00", "0.00"]);
  assert.deepEqual(detail.slice(20, 24), ["6.2345", "6.2345", "0", "3.5"]);
});

test("汇总与明细字段均防 CSV 公式、换行和引号注入", () => {
  const csv = statementCsv([{
    ...legacy, id: "@id", stationName: "\t\u200B＝1", receipt: '=1,"x"\r\n+2',
    segments: [segments[0], { ...segments[1], day: "\u2028-1", amount: "\uFEFF+1" }],
  }]);
  assert.equal(csv.split("\r\n").length, 5);
  assert.equal(csv.split(`"'@id"`).length - 1, 3);
  assert.ok(csv.includes(`"' \u200B＝1"`));
  assert.ok(csv.includes(`"'=1,""x""  +2"`));
  assert.ok(csv.includes(`"' -1"`));
  assert.ok(csv.includes(`"'\uFEFF+1"`));
});

test("待核日按计量日取已计增量，已封未出账仍显示，已出账不重复展示", () => {
  const current = { day, billId: null, closed: false, usageUnits: 32_345, segments };
  const closed = { ...current, day: "2026-05-01", closed: true, usageUnits: 0 };
  const billed = { ...closed, day: "2026-04-30", billId: "old" };
  const meter = { day, units: 82_345, state: "review", reviewUnits: 12, days: [billed, closed, current] };
  assert.deepEqual(meterDays(meter), { current, unbilled: [closed, current] });
});

test("带分段的账单也按已登录会员和筛选条件隔离", async (t) => {
  t.mock.method(billing, "getMemberBills", async (memberId) => {
    assert.equal(memberId, "alice");
    return [legacy, metered, { ...metered, memberId: "bob", id: "foreign", stationId: "private" }];
  });
  const { bills, stations } = await getStatement("alice", { memberId: "bob", month: "2026-05", status: "verified" });
  assert.deepEqual(bills, [metered]);
  assert.ok(!stations.has("private"));
  assert.doesNotMatch(statementCsv(bills), /foreign|R01/);
});

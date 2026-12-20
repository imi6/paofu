const { test } = require("node:test");
const assert = require("node:assert/strict");
const billing = require("../lib/billing.ts");
const { buildStatement, getStatement, statementCsv, statementTotals } = require("../app/bills/statement.ts");

const midnight = Date.parse("2026-06-01T00:00:00+08:00");
const day = "2026-05-31";
const span = {
  id: "span", memberId: "alice", stationId: "a", stationName: "A", quoteLabel: "统一价", unitText: "积分",
  startDate: day, endDate: "2026-06-01", status: "verified", cnyFen: 1234, usdt: "1.762857", usage: 1,
  amount: "12.34", rate: "7", receipt: null, createdAt: null, verifiedAt: null, paidAt: null,
};
const other = { ...span, id: "other", stationId: "b", stationName: "B", endDate: day, cnyFen: 1, usdt: "0.001429" };
const pending = { ...other, id: "pending", status: "pending", cnyFen: null, usdt: null, usage: null };
const paid = { ...span, id: "paid", status: "paid", endDate: day };
const old = { ...span, id: "old", startDate: "2026-04-30", endDate: "2026-05-01" };
const foreign = { ...span, id: "foreign", memberId: "bob", stationId: "private" };
const rows = [span, other, pending, paid, old, foreign];
const statement = (filters) => buildStatement("alice", rows, filters, midnight);

test("昨日按北京时间切日，全站笔数含待核，跨日账单全额计一次，已付和他人账单不计", () => {
  const before = buildStatement("alice", rows, {}, midnight - 1);
  assert.equal(before.yesterday, "2026-05-30");
  assert.deepEqual(before.yesterdayDue, { count: 0, cny: "0.00" });
  for (const filters of [{}, { month: "2026-04" }, { date: "2026-06-01" }, { status: "paid" },
    { station: "a" }, { station: "b", status: "pending" }, { station: "missing", memberId: "bob" }]) {
    const result = statement(filters);
    assert.equal(result.yesterday, day);
    assert.deepEqual(result.yesterdayDue, { count: 3, cny: "12.35" });
    assert.deepEqual([...result.stations.keys()], ["a", "b"]);
    assert.ok(!result.bills.includes(foreign));
  }
});

test("旧链接具体日期优先于冲突月份，号台、状态、明细、汇总和 CSV 一致", () => {
  const result = statement({ date: day, month: "2026-04", station: "a", status: "verified" });
  assert.equal(result.date, day);
  assert.equal(result.month, "");
  assert.deepEqual(result.bills, [span]);
  assert.deepEqual(statementTotals(result.bills, "verified"), { count: 1, cny: "12.34", usdt: "1.762857" });
  assert.deepEqual(statementTotals(result.bills, "paid"), { count: 0, cny: "0.00", usdt: "0.00" });
  const csv = statementCsv(result.bills, "en").trimEnd().split("\r\n");
  assert.equal(csv.length, 2);
  assert.match(csv[1], /^"span",/);
  assert.deepEqual(statement(Object.fromEntries(new URLSearchParams(result.query))).bills, result.bills);
});

test("日期和月份均按账期覆盖筛选，非法日期回退到有效月份，全部日期保留其他条件", () => {
  assert.deepEqual(statement({ date: "2026-06-01" }).bills, [span]);
  assert.deepEqual(statement({ month: "2026-06" }).bills, [span]);
  assert.deepEqual(statement({ date: "2026-02-29", month: "2026-04" }).bills, [old]);
  assert.deepEqual(statement({ date: "", month: "", station: "b", status: "pending" }).bills, [pending]);
  const verified = statement({ date: day, status: "verified" });
  assert.deepEqual(statementTotals(verified.bills, "verified"), { count: 2, cny: "12.35", usdt: "1.764286" });
});

test("一次会员账单读取同时提供昨日统计和当前筛选", async (t) => {
  const read = t.mock.method(billing, "getMemberBills", async () => rows);
  const result = await getStatement("alice", { station: "a", status: "paid" });
  assert.equal(read.mock.callCount(), 1);
  assert.deepEqual(read.mock.calls[0].arguments, ["alice"]);
  assert.deepEqual(result.bills, [paid]);
});

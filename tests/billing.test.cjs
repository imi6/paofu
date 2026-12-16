const assert = require("node:assert/strict");
const { test, beforeEach, afterEach } = require("node:test");

process.env.DATABASE_PATH = ":memory:";
const { getDatabase, DataValidationError } = require("../lib/db.ts");
const inventory = require("../lib/inventory.ts");
const market = require("../lib/market.ts");
const members = require("../lib/members.ts");
const {
  getBillingQuotes, createBill, verifyBill, markBillPaid, getMemberBills, getAdminBills, getBillingStats,
} = require("../lib/billing.ts");
const { getStatement, statementTotals, statementCsv } = require("../app/bills/statement.ts");
const { GET } = require("../app/bills/export/route.ts");

const db = getDatabase();
assert.ok(db.memory);
getBillingStats(); // Initialize the schema outside the per-test savepoint.
const users = [{ id: "alice" }, { id: "bob" }, { id: "unassigned" }];
let rate;

beforeEach((t) => {
  db.exec("SAVEPOINT billing_test");
  db.exec(`
    INSERT INTO stations (id, name, created_at, updated_at) VALUES ('desk', '示例台', '', '');
    INSERT INTO station_quotes (id, station_id, label, amount, unit_text) VALUES
      ('a', 'desk', '标准', '1.9', '刀'), ('b', 'desk', '其他', '2.5', '刀');
  `);
  rate = "7";
  t.mock.method(members, "listMembers", () => users);
  t.mock.method(inventory, "getAssignments", (id) => id === "unassigned" ? [] : [{ stationId: "desk" }]);
  t.mock.method(market, "getRate", () => rate);
});

afterEach(() => db.exec("ROLLBACK TO billing_test; RELEASE billing_test"));

function input(overrides = {}) {
  return {
    memberId: "alice", quoteKey: getBillingQuotes("alice")[0].key,
    startDate: "2026-01-31", endDate: "2026-02-02", usage: null, ...overrides,
  };
}

test("待核与 0 分离，核定按原单价与汇率快照，已付仍计入累计用量", () => {
  const draft = input();
  const id = createBill(draft);
  const [pending] = getMemberBills("alice");
  assert.equal(pending.status, "pending");
  assert.deepEqual([pending.usage, pending.cnyFen, pending.usdt], [null, null, null]);
  assert.deepEqual(getBillingStats(), { usage: 0, updatedAt: null });
  assert.throws(() => markBillPaid("alice", id, "r1"), DataValidationError);
  assert.throws(() => verifyBill("alice", id, ""), DataValidationError);
  rate = "9";
  assert.throws(() => createBill({ ...draft, memberId: "bob" }), DataValidationError);
  db.exec("UPDATE station_quotes SET amount = '3' WHERE id = 'a'");
  verifyBill("alice", id, "12.5");
  const [verified] = getMemberBills("alice");
  assert.deepEqual([verified.status, verified.usage, verified.cnyFen, verified.usdt], ["verified", 12.5, 2375, "3.39"]);
  assert.deepEqual(getBillingStats(), { usage: 12.5, updatedAt: verified.verifiedAt });
  assert.throws(() => verifyBill("alice", id, "5"), DataValidationError);
  assert.throws(() => markBillPaid("alice", id, "  "), DataValidationError);
  markBillPaid("alice", id, "R-123");
  assert.throws(() => markBillPaid("alice", id, "R-124"), DataValidationError);
  const [paid] = getMemberBills("alice");
  assert.deepEqual([paid.status, paid.receipt], ["paid", "R-123"]);
  assert.deepEqual(getBillingStats(), { usage: 12.5, updatedAt: verified.verifiedAt });

  const zeroId = createBill(input({ memberId: "bob", usage: "0" }));
  const [zero] = getMemberBills("bob");
  assert.deepEqual([zero.status, zero.usage, zero.cnyFen, zero.usdt], ["verified", 0, 0, "0.00"]);
  assert.throws(() => markBillPaid("bob", zeroId, " R-123 "), DataValidationError);
});

test("校验成员、分配、报价、日期、用量，拒绝同一报价的重叠账期", () => {
  const draft = input();
  for (const invalid of [
    { memberId: "unknown" }, { memberId: "unassigned" }, { quoteKey: "forged" },
    { endDate: "2026-02-29" }, { endDate: "2026-01-30" }, { usage: "1e9" },
    { usage: "-1" }, { usage: "1.00001" }, { usage: "9999999999999" },
  ]) assert.throws(() => createBill({ ...draft, ...invalid }), DataValidationError);
  const id = createBill(draft);
  assert.throws(() => createBill(draft), DataValidationError);
  assert.throws(() => createBill(input({ startDate: draft.endDate, endDate: "2026-02-06" })), DataValidationError);
  assert.deepEqual(getMemberBills("bob"), []);
  assert.throws(() => verifyBill("bob", id, "3"), DataValidationError);
  verifyBill("alice", id, "0.1");
  assert.throws(() => markBillPaid("bob", id, "R-124"), DataValidationError);
  createBill(input({ quoteKey: getBillingQuotes("alice")[1].key, usage: "0.2" }));
  db.exec("UPDATE station_quotes SET id = 'c', amount = '3' WHERE id = 'a'");
  const replacement = getBillingQuotes("alice").find((quote) => quote.quoteId === "c");
  assert.throws(() => createBill(input({ quoteKey: replacement.key })), DataValidationError);
  assert.equal(getAdminBills().length, 2);
  assert.equal(getBillingStats().usage, 0.3);
});

test("按账期、状态和号台筛选，导出仅使用登录身份，转义 CSV", async (t) => {
  const id = createBill(input({ usage: "12.5" }));
  markBillPaid("alice", id, '=123,"test"');
  const other = createBill(input({ memberId: "bob", usage: "5" }));
  markBillPaid("bob", other, "R-222");
  createBill(input({ startDate: "2026-03-01", endDate: "2026-03-02" }));
  const statement = getStatement("alice", { month: "2026-02", station: "desk", status: "paid" });
  assert.deepEqual(statement.bills.map((bill) => bill.id), [id]);
  assert.deepEqual(statementTotals(statement.bills, "paid"), { count: 1, cny: "23.75", usdt: "3.39" });
  assert.equal(getStatement("alice", { station: "other" }).bills.length, 0);
  const csv = statementCsv(statement.bills);
  assert.ok(csv.includes(`"'=123,""test"""`));
  const request = new Request("https://example.test/bills/export?memberId=bob&status=paid");
  const session = t.mock.method(members, "currentMember", async () => null);
  assert.equal((await GET(request)).status, 401);
  session.mock.mockImplementation(async () => users[0]);
  const response = await GET(request);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const body = await response.text();
  assert.ok(body.includes(id));
  assert.ok(!body.includes(other));
  assert.equal(body, csv.slice(1)); // Response.text() consumes the UTF-8 BOM.
});

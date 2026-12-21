const { db, resetDatabase } = require("./mysql-fixture.cjs");
const assert = require("node:assert/strict");
const { test, beforeEach } = require("node:test");
const { DataValidationError } = require("../lib/db.ts");
const { fingerprint, open, seal } = require("../lib/field-vault.cjs");
const { saveSettlementProfile } = require("../lib/settlement-profile.ts");
const members = require("../lib/members.ts");
const notifications = require("../lib/telegram-notifications.ts");
const {
  getBillingQuotes, createBill, verifyBill, markBillPaid, getMemberBills, getAdminBills, getBillingStats,
} = require("../lib/billing.ts");
const { getStatement, statementTotals, statementCsv } = require("../app/bills/statement.ts");
const { GET } = require("../app/bills/export/route.ts");

beforeEach(async () => {
  await resetDatabase();
  await db.exec(`INSERT INTO members (id, name, telegram_id, last_active_at) VALUES
    ('alice', 'Alice', '1001', ''), ('bob', 'Bob', '1002', ''), ('unassigned', 'Unassigned', '1003', '')`);
  await db.exec("INSERT INTO stations (id, name, service_types, model_tags, platform_tags, model_description, account_tags, requirement_text, public_note, internal_note, source_text, website_url, created_at, updated_at) VALUES ('desk', '示例台', '[]', '[]', '[]', '', '[]', '', '', '', '', '', '', '')");
  await db.exec(`INSERT INTO station_quotes (id, station_id, label, amount, unit_text, note) VALUES
    ('a', 'desk', '标准', '1.9', '刀', ''), ('b', 'desk', '其他', '2.5', '刀', '')`);
  await db.exec(`INSERT INTO inventory_seats (code, added_at, member_id, claimed_station_id, claimed_station_name, claimed_at) VALUES
    ('A1', '', 'alice', 'desk', '示例台', ''), ('B1', '', 'bob', 'desk', '示例台', '')`);
  await db.exec("INSERT INTO market_settings (id, reference_rate) VALUES (1, '7')");
});

async function input(overrides = {}) {
  const [quote] = await getBillingQuotes("alice");
  return {
    memberId: "alice", quoteKey: quote.key,
    startDate: "2026-01-31", endDate: "2026-02-02", usage: null, ...overrides,
  };
}

test("待核与 0 分离，核定按原单价与汇率快照，已付仍计入累计用量", async () => {
  const draft = await input();
  const id = await createBill(draft);
  const [pending] = await getMemberBills("alice");
  assert.equal(pending.status, "pending");
  assert.deepEqual([pending.usage, pending.cnyFen, pending.usdt], [null, null, null]);
  assert.deepEqual(await getBillingStats(), { usage: 0, updatedAt: null });
  await assert.rejects(markBillPaid("alice", id, "r1"), DataValidationError);
  await assert.rejects(verifyBill("alice", id, ""), DataValidationError);
  await db.exec("UPDATE market_settings SET reference_rate = '9' WHERE id = 1");
  await assert.rejects(createBill({ ...draft, memberId: "bob" }), DataValidationError);
  await db.exec("UPDATE station_quotes SET amount = '3' WHERE id = 'a'");
  await verifyBill("alice", id, "12.5");
  const [verified] = await getMemberBills("alice");
  assert.deepEqual([verified.status, verified.usage, verified.cnyFen, verified.usdt], ["verified", 12.5, 2375, "3.39"]);
  assert.deepEqual(await getBillingStats(), { usage: 12.5, updatedAt: verified.verifiedAt });
  await assert.rejects(verifyBill("alice", id, "5"), DataValidationError);
  await assert.rejects(markBillPaid("alice", id, "  "), DataValidationError);
  await markBillPaid("alice", id, "R-123");
  await assert.rejects(markBillPaid("alice", id, "R-124"), DataValidationError);
  const [paid] = await getMemberBills("alice");
  assert.deepEqual([paid.status, paid.receipt], ["paid", "R-123"]);
  assert.deepEqual(await getBillingStats(), { usage: 12.5, updatedAt: verified.verifiedAt });

  const zeroId = await createBill(await input({ memberId: "bob", usage: "0" }));
  const [zero] = await getMemberBills("bob");
  assert.deepEqual([zero.status, zero.usage, zero.cnyFen, zero.usdt], ["verified", 0, 0, "0.00"]);
  await assert.rejects(markBillPaid("bob", zeroId, " R-123 "), DataValidationError);
});

test("校验成员、分配、报价、日期、用量，拒绝同一报价的重叠账期", async () => {
  const draft = await input();
  for (const invalid of [
    { memberId: "unknown" }, { memberId: "unassigned" }, { quoteKey: "forged" },
    { quoteKey: JSON.stringify({ ...JSON.parse(draft.quoteKey), amount: "42" }) },
    { endDate: "2026-02-29" }, { endDate: "2026-01-30" }, { usage: "1e9" },
    { usage: "-1" }, { usage: "1.00001" }, { usage: "9999999999999" },
  ]) await assert.rejects(createBill({ ...draft, ...invalid }), DataValidationError);
  const id = await createBill(draft);
  await assert.rejects(createBill(draft), DataValidationError);
  await assert.rejects(createBill({ ...draft, startDate: draft.endDate, endDate: "2026-02-06" }), DataValidationError);
  assert.deepEqual(await getMemberBills("bob"), []);
  await assert.rejects(verifyBill("bob", id, "3"), DataValidationError);
  await verifyBill("alice", id, "0.1");
  await assert.rejects(markBillPaid("bob", id, "R-124"), DataValidationError);
  await createBill({ ...draft, quoteKey: (await getBillingQuotes("alice"))[1].key, usage: "0.2" });
  await db.exec("UPDATE station_quotes SET id = 'c', amount = '3' WHERE id = 'a'");
  const replacement = (await getBillingQuotes("alice")).find((quote) => quote.quoteId === "c");
  await assert.rejects(createBill({ ...draft, quoteKey: replacement.key }), /重叠账期/);
  assert.equal((await getAdminBills()).length, 2);
  assert.equal((await getBillingStats()).usage, 0.3);
});

test("报价改名大小写并更换 ID 仍检查重叠，允许相邻账期，号台删除后仍按快照核定", async () => {
  await db.exec("UPDATE station_quotes SET label = 'Pro' WHERE id = 'a'");
  const id = await createBill(await input());
  await db.exec("UPDATE station_quotes SET id = 'A2', label = 'pro', amount = '3' WHERE id = 'a'");
  const replacement = await input();
  await assert.rejects(createBill({ ...replacement, startDate: '2026-02-01' }), /重叠账期/);
  await createBill({ ...replacement, startDate: "2026-02-03", endDate: "2026-02-03", usage: "0.0001" });
  await db.exec("DELETE FROM stations WHERE id = 'desk'");
  await verifyBill("alice", id, "999999999.9999");
  const [small, large] = await getMemberBills("alice");
  assert.equal(small.usage, 0.0001);
  assert.deepEqual([large.stationName, large.quoteLabel, large.amount, large.rate], ["示例台", "Pro", "1.9", "7"]);
  assert.deepEqual([large.usage, large.cnyFen, large.usdt], [999999999.9999, 190000000000, "271428571.43"]);
  assert.equal((await getBillingStats()).usage, 1000000000);
});

test("金额按分精确保存到安全整数边界，超限拒绝，USDT 不转浮点", async () => {
  await db.exec("UPDATE station_quotes SET amount = '900719925474.0991' WHERE id = 'a'");
  await db.exec("UPDATE market_settings SET reference_rate = '0.000001' WHERE id = 1");
  const draft = await input();
  await assert.rejects(createBill({ ...draft, usage: "101" }), /金额超出限额/);
  await createBill({ ...draft, usage: "100" });
  const [bill] = await getMemberBills("alice");
  assert.equal(bill.cnyFen, Number.MAX_SAFE_INTEGER);
  assert.equal(bill.usdt, "90071992547409910000.00");
  assert.equal(statementTotals([bill], "verified").cny, "90071992547409.91");
});

async function oneWinner(operations) {
  const results = await Promise.allSettled(operations);
  const successes = results.filter((result) => result.status === "fulfilled");
  assert.equal(successes.length, 1);
  for (const result of results) if (result.status === "rejected") assert.ok(result.reason instanceof DataValidationError);
  return results.indexOf(successes[0]);
}

test("并发重叠账期、重复核定和回执登记各只成功一次", async () => {
  const draft = await input();
  await oneWinner([createBill(draft), createBill({ ...draft, startDate: draft.endDate, endDate: "2026-02-06" })]);
  const bills = await getAdminBills();
  assert.equal(bills.length, 1);
  const id = bills[0].id;
  const usages = ["1.1234", "2.3456"];
  const winner = await oneWinner(usages.map((usage) => verifyBill("alice", id, usage)));
  assert.equal((await getBillingStats()).usage, Number(usages[winner]));
  const other = await createBill({ ...draft, memberId: "bob", usage: "2" });
  const paid = await oneWinner([markBillPaid("alice", id, "shared"), markBillPaid("bob", other, " shared ")]);
  const remaining = paid === 0 ? ["bob", other] : ["alice", id];
  assert.equal((await getMemberBills(remaining[0]))[0].status, "verified");
  await oneWinner([markBillPaid(...remaining, "r2"), markBillPaid(...remaining, "r3")]);
  assert.equal((await getAdminBills()).filter((bill) => bill.receipt === "shared").length, 1);
});

test("回执仅保存唯一指纹和密文，会员与管理端仅还原回执", async () => {
  const id = await createBill(await input({ usage: "12.5" }));
  const reference = "转账-20260202-00123456789";
  await markBillPaid("alice", id, ` ${reference} `);
  const row = await db.prepare(`
    SELECT receipt, receipt_box FROM billing_records b JOIN billing_receipt_vault v ON v.bill_id = b.id WHERE b.id = ?
  `).get(id);
  assert.equal(row.receipt, `br1:${fingerprint("receipt", reference)}`);
  assert.ok(Buffer.isBuffer(row.receipt_box));
  assert.ok(!row.receipt_box.includes(reference));
  assert.equal(open(row.receipt_box, JSON.stringify(["billing", "alice", id, "receipt"])).toString(), reference);
  for (const [bill] of [await getMemberBills("alice"), await getAdminBills()]) {
    assert.equal(bill.receipt, reference);
    assert.ok(!("receiptToken" in bill) && !("receiptBox" in bill));
  }
});

test("即使指纹与密文配对，跨会员或跨账单移用也不能解密", async () => {
  const draft = await input({ usage: "2" });
  const id = await createBill(draft);
  const other = await createBill({ ...draft, startDate: "2026-03-01", endDate: "2026-03-02" });
  await markBillPaid("alice", id, "R-bound");
  await db.prepare("UPDATE billing_records SET member_id = 'bob' WHERE id = ?").run(id);
  await assert.rejects(getMemberBills("bob"));

  const { receipt, paid_at } = await db.prepare("SELECT receipt, paid_at FROM billing_records WHERE id = ?").get(id);
  await db.prepare("UPDATE billing_records SET receipt = NULL, paid_at = NULL WHERE id = ?").run(id);
  await db.prepare("UPDATE billing_records SET receipt = ?, paid_at = ? WHERE id = ?").run(receipt, paid_at, other);
  await db.prepare("UPDATE billing_receipt_vault SET bill_id = ? WHERE bill_id = ?").run(other, id);
  await assert.rejects(getMemberBills("alice"));
  await assert.rejects(getAdminBills());
});

test("已付账单不接受错误指纹、明文或缺失的密文", async () => {
  const id = await createBill(await input({ usage: "1" }));
  await markBillPaid("alice", id, "R-original");
  const update = db.prepare("UPDATE billing_records SET receipt = ? WHERE id = ?");
  await update.run(`br1:${fingerprint("receipt", "R-other")}`, id);
  await assert.rejects(getMemberBills("alice"));
  await update.run("R-original", id);
  await assert.rejects(getAdminBills());
  await db.prepare("DELETE FROM billing_receipt_vault WHERE bill_id = ?").run(id);
  await assert.rejects(getMemberBills("alice"));
  await update.run(`br1:${fingerprint("receipt", "R-original")}`, id);
  await assert.rejects(getAdminBills());
});

test("异步通知入队失败回滚账单、核定与回执", async (t) => {
  const draft = await input();
  const pending = await createBill(draft);
  const verified = await createBill({ ...draft, memberId: "bob", usage: "1" });
  t.mock.method(notifications, "queueTelegramNotification", async () => { throw new Error("outbox unavailable"); });
  await assert.rejects(createBill({ ...draft, startDate: "2026-03-01", endDate: "2026-03-01" }), /outbox unavailable/);
  await assert.rejects(verifyBill("alice", pending, "3"), /outbox unavailable/);
  await assert.rejects(markBillPaid("bob", verified, "r1"), /outbox unavailable/);
  assert.deepEqual((await getMemberBills("alice")).map((bill) => bill.status), ["pending"]);
  assert.equal((await getMemberBills("bob"))[0].receipt, null);
  assert.equal(await db.prepare("SELECT 1 FROM billing_receipt_vault WHERE bill_id = ?").get(verified), undefined);
  t.mock.restoreAll();
  await markBillPaid("bob", verified, "r1");
  assert.equal((await getMemberBills("bob"))[0].receipt, "r1");
});

test("按账期、状态和号台筛选；绑定任一收款方式后仅导出本人账单，CSV 转义且不含收款信息", async (t) => {
  const draft = await input();
  const id = await createBill({ ...draft, usage: "12.5" });
  await markBillPaid("alice", id, '=123,"test"');
  const other = await createBill({ ...draft, memberId: "bob", usage: "5" });
  await markBillPaid("bob", other, "R-222");
  await createBill({ ...draft, startDate: "2026-03-01", endDate: "2026-03-02" });
  const statement = await getStatement("alice", { month: "2026-02", station: "desk", status: "paid" });
  assert.deepEqual(statement.bills.map((bill) => bill.id), [id]);
  assert.deepEqual(statementTotals(statement.bills, "paid"), { count: 1, cny: "23.75", usdt: "3.39" });
  assert.equal((await getStatement("alice", { station: "other" })).bills.length, 0);
  const csv = statementCsv(statement.bills);
  assert.ok(csv.includes(`"'=123,""test"""`));
  const request = new Request("https://example.test/bills/export?memberId=bob&status=paid", { headers: { "Accept-Language": "zh-CN" } });
  const session = t.mock.method(members, "currentMember", async () => null);
  assert.equal((await GET(request)).status, 401);
  session.mock.mockImplementation(async () => ({ id: "alice" }));
  const blocked = async () => {
    const response = await GET(request);
    assert.equal(response.status, 403);
    assert.equal(await response.text(), "请先在个人中心绑定收款方式。");
  };
  await blocked();

  const bscAddress = "0x" + "a1".repeat(20);
  const binanceUid = "1234567812345678";
  const binanceUsername = "private-binance-user";
  const okxId = "98765432109876543210";
  const okxUsername = "private-okx-user";
  const legacy = { binanceUid: "", bscAddress, tronAddress: "" };
  const save = (revision, values) => {
    const profile = new FormData();
    for (const [key, value] of Object.entries({ revision, ...values })) profile.set(key, value);
    return saveSettlementProfile("alice", profile);
  };
  await assert.rejects(save("", legacy), DataValidationError);
  const oldDetails = seal(JSON.stringify(legacy), JSON.stringify(["settlement", "alice", "details"]));
  await db.prepare("INSERT INTO settlement_vault (member_id, revision, details_box) VALUES ('alice', 'legacy', ?)").run(oldDetails);
  await blocked(); // An old address alone is not a confirmed wallet.

  let revision = "legacy";
  for (const values of [
    { payoutMethod: "wallet", bscAddress }, { payoutMethod: "okx", okxId }, { payoutMethod: "okx", okxId, okxUsername },
    { payoutMethod: "binance", binanceUid, binanceUsername }, { ...legacy, binanceUid, binanceUsername },
  ]) {
    revision = (await save(revision, values)).revision;
    const response = await GET(request);
    assert.equal(response.status, 200, values.payoutMethod ?? "legacy");
    assert.match(response.headers.get("cache-control"), /no-store/);
    const body = await response.text();
    assert.ok(body.includes(id));
    for (const secret of [other, bscAddress, binanceUid, binanceUsername, okxId, okxUsername]) assert.equal(body.includes(secret), false);
    assert.equal(body, csv.slice(1)); // Response.text() consumes the UTF-8 BOM.
  }
});

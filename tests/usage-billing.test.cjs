const { db, resetDatabase } = require("./mysql-fixture.cjs");
const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { DataValidationError } = require("../lib/db.ts");
const notifications = require("../lib/telegram-notifications.ts");
const {
  createBill, getAdminBills, getBillingQuotes, getBillingStats, getMemberBills, markBillPaid, verifyBill,
} = require("../lib/billing.ts");
const { closeUsageBill } = require("../lib/usage-billing.ts");
const {
  createMeter, syncMeter, stopMeter, reviewMeter, preparePriceBoundary, applyPriceBoundary,
} = require("../lib/usage-meters.ts");

const day = "2026-05-02";
const yesterday = "2026-05-01";
const tomorrow = "2026-05-03";
const start = Date.parse(`${day}T04:00:00Z`);
let now;

beforeEach(async (t) => {
  await resetDatabase();
  now = start;
  t.mock.method(Date, "now", () => now);
  await db.exec(`INSERT INTO members (id, name, telegram_id, last_active_at) VALUES
    ('alice', 'Alice', '1001', ''), ('bob', 'Bob', '1002', '')`);
  await db.exec(`INSERT INTO stations (id, name, service_types, model_tags, platform_tags, model_description, account_tags, requirement_text, public_note, internal_note, source_text, website_url, publication_status, created_at, updated_at)
    VALUES ('desk', '示例台', '[]', '[]', '[]', '', '[]', '', '', '', '', '', 'published', '', '')`);
  await db.exec(`INSERT INTO station_quotes (id, station_id, label, amount, unit_text, note) VALUES
    ('q', 'desk', 'Pro', '2', '刀', ''), ('other', 'desk', 'Plus', '2', '刀', '')`);
  await db.exec(`INSERT INTO inventory_seats (code, added_at, member_id, claimed_station_id, claimed_station_name, claimed_at) VALUES
    ('A1', '', 'alice', 'desk', '示例台', ''), ('B1', '', 'bob', 'desk', '示例台', '')`);
  await db.exec("INSERT INTO market_settings (id, reference_rate) VALUES (1, '7')");
});

function meter(overrides = {}) {
  return createMeter({
    memberId: "alice", stationId: "desk", quoteId: "q", accountId: "private-test-account",
    source: "manual", initial: "0", tiers: "", ...overrides,
  }, "admin");
}

async function manual(startDate, endDate = startDate, quoteId = "q") {
  const quote = (await getBillingQuotes("alice")).find(q => q.quoteId === quoteId);
  return createBill({ memberId: "alice", quoteKey: quote.key, startDate, endDate, usage: null });
}

async function linked(id) {
  const row = await db.prepare("SELECT bill_id FROM usage_days WHERE meter_id = ? AND day_key = ?").get(id, day);
  return row.bill_id;
}

test("基线以后的调价与阶梯按增量合计，出账冻结汇率，删除原报价也能查明细和登记回执", async () => {
  const id = await meter({ initial: "0.5", tiers: "2=4" });
  now += 60_000;
  const quotes = [{ id: "q", label: "Pro", unitText: "刀", amount: "3" }];
  const plan = await preparePriceBoundary("desk", 1, quotes, new Map([[id, "1.25"]]));
  await db.transaction(() => applyPriceBoundary({ id: "desk" }, quotes, "published", plan, "admin"));
  now += 60_000;
  await stopMeter(id, "2.5");
  await db.exec("DELETE FROM stations WHERE id = 'desk'");
  await db.exec("UPDATE market_settings SET reference_rate = '4' WHERE id = 1");
  const billId = await closeUsageBill(id, day);
  await db.exec("UPDATE market_settings SET reference_rate = '9' WHERE id = 1");
  assert.equal(await linked(id), billId);
  const [bill] = await getMemberBills("alice");
  assert.deepEqual([bill.id, bill.startDate, bill.endDate, bill.status], [billId, day, day, "verified"]);
  assert.deepEqual([bill.stationName, bill.quoteId, bill.quoteLabel, bill.unitText, bill.amount], ["示例台", "q", "Pro", "刀", "2"]);
  assert.deepEqual([bill.usage, bill.cnyFen, bill.rate, bill.usdt], [2, 575, "4", "1.44"]);
  assert.deepEqual(bill.segments, [
    { day, startMs: start, endMs: start + 60_000, fromUnits: 5000, toUnits: 12500, amount: "2", reason: "price" },
    { day, startMs: start + 60_000, endMs: now, fromUnits: 12500, toUnits: 20000, amount: "3", reason: "close" },
    { day, startMs: start + 60_000, endMs: now, fromUnits: 20000, toUnits: 25000, amount: "4", reason: "close" },
  ]);
  assert.doesNotMatch(JSON.stringify(bill), /private-test-account|account_box|account_hash/);
  assert.deepEqual(await getMemberBills("bob"), []);
  await assert.rejects(verifyBill("alice", billId, "9"), DataValidationError);
  await markBillPaid("alice", billId, "usage-receipt");
  const [paid] = await getAdminBills();
  assert.deepEqual([paid.status, paid.receipt, paid.segments], ["paid", "usage-receipt", bill.segments]);
  assert.deepEqual(await getBillingStats(), { usage: 2, updatedAt: bill.verifiedAt });
});

test("两段各 0.004 元先合计，人民币与 USDT 分别从未舍入总额计算", async () => {
  const id = await meter({ tiers: "0.002=4" });
  await stopMeter(id, "0.003");
  await db.exec("UPDATE market_settings SET reference_rate = '2' WHERE id = 1");
  await closeUsageBill(id, day);
  const [bill] = await getAdminBills();
  assert.deepEqual([bill.segments.length, bill.usage, bill.cnyFen, bill.usdt], [2, 0.003, 1, "0.00"]);
});

test("无效日期、未封账、有读数未封账或已封账但无分段都不能出账", async () => {
  const id = await meter();
  for (const args of [[id, "2026-02-29"], [id, tomorrow], ["missing", day], [id, day]]) {
    await assert.rejects(closeUsageBill(...args), DataValidationError);
  }
  await syncMeter(id, "1");
  await assert.rejects(closeUsageBill(id, day), /未封账/);
  await db.prepare("INSERT INTO usage_days (meter_id, day_key, closed) VALUES (?, ?, 1)").run(id, yesterday);
  await assert.rejects(closeUsageBill(id, yesterday), /分段/);
  assert.deepEqual(await getAdminBills(), []);
});

test("零增量直接核定，并发和重复请求只产生一张账单、一次通知", async (t) => {
  const id = await meter({ initial: "3" });
  await stopMeter(id, "3");
  const notify = t.mock.method(notifications, "queueTelegramNotification", async () => {});
  const results = await Promise.allSettled([closeUsageBill(id, day), closeUsageBill(id, day)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.ok(results.find(result => result.status === "rejected").reason instanceof DataValidationError);
  await assert.rejects(closeUsageBill(id, day), /已出账/);
  const bills = await getMemberBills("alice");
  assert.equal(bills.length, 1);
  const [bill] = bills;
  assert.equal(bill.id, await linked(id));
  assert.deepEqual([bill.status, bill.usage, bill.cnyFen, bill.usdt], ["verified", 0, 0, "0.00"]);
  assert.deepEqual(bill.segments.map(s => [s.fromUnits, s.toUnits]), [[30000, 30000]]);
  assert.deepEqual(notify.mock.calls.map(c => c.arguments), [["alice", "bill-verified", bill.id]]);
});

test("通知入队失败同时回滚账单和计量日关联，允许重试", async (t) => {
  const id = await meter();
  await stopMeter(id, "1");
  const notify = t.mock.method(notifications, "queueTelegramNotification", async (owner, kind, billId) => {
    assert.ok(db.inTransaction);
    assert.deepEqual([owner, kind, await linked(id)], ["alice", "bill-verified", billId]);
    throw new Error("outbox unavailable");
  });
  await assert.rejects(closeUsageBill(id, day), /outbox unavailable/);
  assert.equal(await linked(id), null);
  assert.deepEqual(await getAdminBills(), []);
  notify.mock.restore();
  const billId = await closeUsageBill(id, day);
  assert.equal(await linked(id), billId);
});

test("同会员同日同报价的不同计量账号独立出账，批量查询不串段，手工单不附明细", async (t) => {
  const first = await meter();
  const second = await meter({ accountId: "second-account", quoteId: "other" });
  const bob = await meter({ memberId: "bob", accountId: "bob-account" });
  await stopMeter(first, "1");
  await stopMeter(second, "2");
  await stopMeter(bob, "3");
  // Reproduce two closed histories sharing the exact quote even on schemas with a unique live slot.
  await db.prepare("UPDATE usage_meters SET quote_id = 'q', quote_label = 'Pro' WHERE id = ?").run(second);
  const ids = await Promise.all([first, second, bob].map(id => closeUsageBill(id, day)));
  const legacy = await manual(yesterday);
  const prepare = t.mock.method(db, "prepare");
  const mine = await getMemberBills("alice");
  const all = await getAdminBills();
  assert.equal(prepare.mock.calls.filter(c => c.arguments[0].includes("usage_segments")).length, 2);
  assert.equal(mine.length, 3);
  assert.ok(!mine.some(b => b.id === ids[2]));
  assert.equal(mine.find(b => b.id === legacy).segments, undefined);
  assert.equal(all.length, 4);
  for (const [i, id] of ids.entries()) {
    const bill = all.find(b => b.id === id);
    assert.deepEqual([bill.quoteId, bill.usage, bill.segments.map(s => s.toUnits)], ["q", i + 1, [(i + 1) * 10000]]);
    if (i < 2) assert.deepEqual(mine.find(b => b.id === id), bill);
  }
  assert.equal((await getBillingStats()).usage, 6);
});

test("跨日缺口待核不妨碍之前已封账的历史日出账，不能混入其他日的读数", async () => {
  const id = await meter({ initial: "2" });
  now += 2 * 86_400_000;
  await assert.rejects(syncMeter(id, "9"), DataValidationError);
  await reviewMeter(id, 2, "4", "日终核对", "admin");
  await closeUsageBill(id, day);
  await assert.rejects(closeUsageBill(id, tomorrow), DataValidationError);
  const [bill] = await getAdminBills();
  assert.equal(bill.usage, 2);
  assert.deepEqual(bill.segments.map(s => [s.day, s.fromUnits, s.toUnits, s.reason]), [[day, 20000, 40000, "rollover"]]);
});

test("手工账期避开计量全区间，含待核、未来、已停表未出账以及更换 ID 后的同名报价", async () => {
  await manual(yesterday);
  const id = await meter({ initial: "1" });
  await assert.rejects(manual(day), /重叠/);
  await assert.rejects(manual(tomorrow), /重叠/);
  await assert.rejects(syncMeter(id, "0"), DataValidationError);
  await assert.rejects(manual(tomorrow), /重叠/);
  await reviewMeter(id, 2, "1", "归零核对", "admin");
  await stopMeter(id, "2");
  await db.exec("UPDATE station_quotes SET id = 'new', label = 'pro' WHERE id = 'q'");
  await assert.rejects(manual(day, tomorrow, "new"), /重叠/);
  await manual(tomorrow, tomorrow, "new");
  await manual(day, day, "other");
  await closeUsageBill(id, day);
  await assert.rejects(manual(day, day, "new"), /重叠/);
});

test("已有手工账期阻止开表，历史手工账单重叠也不能再出计量账单", async () => {
  const prior = await manual(yesterday);
  await manual(day, tomorrow, "other");
  await assert.rejects(meter({ quoteId: "other" }), DataValidationError);
  const id = await meter();
  await stopMeter(id, "1");
  // Simulate a pre-existing manual bill that predates the reciprocal write guards.
  await db.prepare("UPDATE billing_records SET end_date = ?, quote_id = 'old', quote_label = 'pro' WHERE id = ?").run(day, prior);
  await assert.rejects(closeUsageBill(id, day), /重叠账期/);
  assert.equal(await linked(id), null);
  assert.equal((await getAdminBills()).length, 2);
});

test("同一计量表跨日分别出账，保留各自的汇率和分段", async () => {
  const id = await meter({ initial: "1" });
  now += 86_400_000;
  await assert.rejects(syncMeter(id, "4"), DataValidationError);
  await reviewMeter(id, 2, "3", "日终核对", "admin");
  const first = await closeUsageBill(id, day);
  await db.exec("UPDATE market_settings SET reference_rate = '5' WHERE id = 1");
  await stopMeter(id, "5");
  const second = await closeUsageBill(id, tomorrow);
  const bills = await getMemberBills("alice");
  assert.deepEqual(bills.map(b => [b.id, b.rate, b.usage, b.usdt]), [[second, "5", 5, "2.00"], [first, "7", 2, "0.57"]]);
  for (const bill of bills) assert.ok(bill.segments.every(s => s.day === bill.startDate));
});

test("并发开表与创建重叠手工账单只能有一方成功", async () => {
  const [quote] = (await getBillingQuotes("alice")).filter(q => q.quoteId === "q");
  const results = await Promise.allSettled([
    meter(), createBill({ memberId: "alice", quoteKey: quote.key, startDate: day, endDate: tomorrow, usage: "1" }),
  ]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.ok(results.find(r => r.status === "rejected").reason instanceof DataValidationError);
  const counts = await db.prepare(`SELECT (SELECT COUNT(*) FROM usage_meters) + (SELECT COUNT(*) FROM billing_records) AS n`).get();
  assert.equal(counts.n, 1);
});

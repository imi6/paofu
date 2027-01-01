"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const mysql = require("../lib/mysql.ts");
const { DataValidationError } = require("../lib/db.ts");
const {
  createWithdrawalRequest, reviewWithdrawalRequest, getMemberWithdrawalRequests, listWithdrawalRequests,
  getWithdrawalPayoutQr, getWithdrawalTotalsForMembers, getWithdrawalHistoryForRecords,
} = require("../lib/withdrawal-requests.ts");
const { open, seal } = require("../lib/field-vault.cjs");

function translate(sql) {
  return sql
    .replace(/\s+FOR UPDATE\b/g, "")
    .replace(/INSERT IGNORE INTO/gi, "INSERT OR IGNORE INTO")
    .replace(/ON DUPLICATE KEY UPDATE\s+settled_usd=VALUES\(settled_usd\),\s*updated_at=VALUES\(updated_at\)/i,
      "ON CONFLICT(member_id, station_id) DO UPDATE SET settled_usd=excluded.settled_usd, updated_at=excluded.updated_at")
    .replace(/ON DUPLICATE KEY UPDATE\s+method\s*=\s*VALUES\(method\),\s*updated_at=VALUES\(updated_at\)/i,
      "ON CONFLICT(member_id) DO UPDATE SET method=excluded.method, updated_at=excluded.updated_at")
    .replace(/ON DUPLICATE KEY UPDATE\s+instant_rate\s*=\s*VALUES\(instant_rate\),\s*daily_rate\s*=\s*VALUES\(daily_rate\),\s*updated_at\s*=\s*VALUES\(updated_at\),\s*updated_by\s*=\s*VALUES\(updated_by\)/i,
      "ON CONFLICT(id) DO UPDATE SET instant_rate=excluded.instant_rate, daily_rate=excluded.daily_rate, updated_at=excluded.updated_at, updated_by=excluded.updated_by");
}

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE members (id TEXT PRIMARY KEY, name TEXT, local_login TEXT);
    CREATE TABLE inventory_seats (
      id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, added_at TEXT NOT NULL,
      available_station_id TEXT, member_id TEXT, claimed_station_id TEXT, claimed_station_name TEXT, claimed_at TEXT,
      UNIQUE (member_id, claimed_station_id)
    );
    CREATE TABLE member_seat_settlements (
      member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      station_id TEXT NOT NULL, settled_usd TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY (member_id, station_id)
    );
    CREATE TABLE member_withdrawal_requests (
      id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      station_id TEXT NOT NULL, station_name TEXT NOT NULL, account_masked TEXT NOT NULL,
      amount_usd TEXT NOT NULL, total_usd TEXT NOT NULL, settled_usd TEXT NOT NULL,
      status TEXT NOT NULL, created_at TEXT NOT NULL, reviewed_at TEXT, reviewed_by TEXT
    );
    CREATE TABLE member_withdrawal_accounts (
      request_id TEXT PRIMARY KEY REFERENCES member_withdrawal_requests(id) ON DELETE CASCADE,
      member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      account_box BLOB NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE station_bindings (
      id TEXT PRIMARY KEY, member_id TEXT NOT NULL, station_id TEXT NOT NULL, station_name TEXT NOT NULL,
      account_hash TEXT, account_box BLOB, status TEXT NOT NULL, created_at TEXT NOT NULL, reviewed_at TEXT
    );
    CREATE TABLE station_withdrawal_settings (
      station_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL
    );
    CREATE TABLE station_withdrawal_limits (
      station_id TEXT PRIMARY KEY, daily_limit INTEGER NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE withdrawal_daily_settings (
      id INTEGER PRIMARY KEY, daily_limit INTEGER NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE station_quote_schedules (
      id TEXT PRIMARY KEY, station_id TEXT NOT NULL, label TEXT NOT NULL DEFAULT '',
      unit_text TEXT NOT NULL DEFAULT '', amount TEXT NOT NULL, effective_date TEXT NOT NULL,
      note TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, canceled_at TEXT
    );
    CREATE TABLE station_quote_schedule_applications (
      schedule_id TEXT PRIMARY KEY REFERENCES station_quote_schedules(id) ON DELETE CASCADE,
      applied_at TEXT NOT NULL
    );
    CREATE TABLE station_rate_schedules (
      id TEXT PRIMARY KEY, station_id TEXT, rate TEXT NOT NULL, effective_date TEXT NOT NULL,
      note TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, canceled_at TEXT, applied_at TEXT
    );
    CREATE TABLE market_settings (id INTEGER PRIMARY KEY, reference_rate TEXT NOT NULL);
    CREATE TABLE station_exchange_rates (
      station_id TEXT PRIMARY KEY, rate TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL
    );
    CREATE TABLE settlement_method_rates (
      id INTEGER PRIMARY KEY, instant_rate TEXT NOT NULL, daily_rate TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL
    );
    CREATE TABLE member_settlement_methods (
      member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE, method TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE member_withdrawal_rates (
      request_id TEXT PRIMARY KEY REFERENCES member_withdrawal_requests(id) ON DELETE CASCADE, rate TEXT NOT NULL, created_at TEXT NOT NULL
    );
    INSERT INTO withdrawal_daily_settings VALUES (1, 99, '2026-12-01T00:00:00.000Z');
    CREATE TABLE station_settlement_prices (
      station_id TEXT PRIMARY KEY, price_cny TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL
    );
    CREATE TABLE station_quotes (
      id TEXT PRIMARY KEY, station_id TEXT NOT NULL, label TEXT NOT NULL DEFAULT '',
      amount TEXT NOT NULL, unit_text TEXT NOT NULL DEFAULT '刀', sort_order INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE member_settlement_price_tiers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      station_id TEXT NOT NULL, from_usd TEXT NOT NULL, price_cny TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE (member_id, station_id, from_usd)
    );
    CREATE TABLE member_withdrawal_payables (
      request_id TEXT PRIMARY KEY REFERENCES member_withdrawal_requests(id) ON DELETE CASCADE,
      member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      amount_cny TEXT NOT NULL, breakdown_json TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE member_withdrawal_payouts (
      request_id TEXT PRIMARY KEY REFERENCES member_withdrawal_requests(id) ON DELETE CASCADE,
      member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      method TEXT NOT NULL, details_box BLOB NOT NULL, qr_box BLOB, qr_type TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE member_withdrawal_rejection_reasons (
      request_id TEXT PRIMARY KEY REFERENCES member_withdrawal_requests(id) ON DELETE CASCADE,
      member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      reason TEXT NOT NULL, created_at TEXT NOT NULL
    );
    INSERT INTO members VALUES ('a', 'Alice', 'alice'), ('b', 'Bob', 'bob');
    INSERT INTO member_settlement_methods VALUES ('a', 'daily', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), ('b', 'daily', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    INSERT INTO inventory_seats (code, added_at, member_id, claimed_station_id, claimed_station_name, claimed_at)
      VALUES ('SEAT-A1', '2026-12-01T00:00:00.000Z', 'a', 'desk', 'Gemini-Never', '2026-12-01T00:00:00.000Z'),
             ('SEAT-B1', '2026-12-01T00:00:00.000Z', 'b', 'desk', 'Gemini-Never', '2026-12-01T00:00:00.000Z');
  `);
  t.mock.method(mysql, "getDatabase", () => ({
    prepare(sql) {
      const stmt = db.prepare(translate(sql));
      return {
        async get(...args) { const row = stmt.get(...args); return row ? { ...row } : row; },
        async all(...args) { return stmt.all(...args).map(row => ({ ...row })); },
        async run(...args) { const r = stmt.run(...args); return { changes: Number(r.changes), insertId: Number(r.lastInsertRowid) }; },
      };
    },
    async transaction(work) {
      db.exec("BEGIN");
      try { const result = await work(); db.exec("COMMIT"); return result; }
      catch (error) { db.exec("ROLLBACK"); throw error; }
    },
  }));
  return db;
}

const base = {
  stationName: "Gemini-Never", accountMasked: "xx***26", accountId: "neverxx-full-account-26",
  totalUsd: "10", settledUsd: "2.5",
  payout: { method: "binance", binanceUid: "12345678", binanceUsername: "alice" },
};

test("会员按总额减已结算提交提现申请，待处理期间不能重复申请", async (t) => {
  const db = fixture(t);
  assert.deepEqual(await getMemberWithdrawalRequests("a"), []);
  const created = await createWithdrawalRequest("a", "desk", base);
  assert.equal(created.memberId, "a");
  assert.equal(created.memberName, "Alice");
  assert.equal(created.stationId, "desk");
  assert.equal(created.stationName, "Gemini-Never");
  assert.equal(created.accountMasked, "xx***26");
  assert.equal(created.accountId, "neverxx-full-account-26");
  assert.equal(created.amountUsd, "7.0000");
  assert.equal(created.totalUsd, "10.0000");
  assert.equal(created.settledUsd, "2.5000");
  assert.equal(created.status, "pending");
  assert.deepEqual(created.payout, base.payout);
  assert.ok(Number.isFinite(Date.parse(created.createdAt)));
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS count FROM member_withdrawal_requests").get().count), 1);

  const mine = await getMemberWithdrawalRequests("a");
  assert.equal(mine.length, 1);
  assert.equal(mine[0].id, created.id);
  const listed = await listWithdrawalRequests("pending", 1);
  assert.equal(listed.records.length, 1);
  assert.equal(listed.records[0].memberName, "Alice");
  assert.equal(listed.records[0].accountId, "neverxx-full-account-26");
  assert.deepEqual(listed.records[0].payout, base.payout);
  assert.equal(listed.hasMore, false);
  // 收款方式明细在数据库中加密保存，不在明文列中出现。
  const stored = db.prepare("SELECT method, details_box FROM member_withdrawal_payouts").get();
  assert.equal(stored.method, "binance");
  assert.equal(Buffer.from(stored.details_box).toString("utf8").includes("12345678"), false);
  assert.deepEqual(JSON.parse(open(Buffer.from(stored.details_box), JSON.stringify(["withdrawal", created.id, "payout"])).toString()), base.payout);
  // 绑定账号完整快照同样加密保存。
  const storedAccount = db.prepare("SELECT member_id, account_box FROM member_withdrawal_accounts WHERE request_id=?").get(created.id);
  assert.equal(Buffer.from(storedAccount.account_box).toString("utf8").includes("neverxx-full-account-26"), false);
  assert.deepEqual(
    [...open(Buffer.from(storedAccount.account_box), JSON.stringify(["withdrawal-account", created.id, "a"]))],
    [...Buffer.from("neverxx-full-account-26")],
  );

  await assert.rejects(createWithdrawalRequest("a", "desk", base), DataValidationError);
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS count FROM member_withdrawal_requests").get().count), 1);
});

test("号台关闭站内提现时事务内拒绝创建申请", async (t) => {
  const db = fixture(t);
  db.prepare("INSERT INTO station_withdrawal_settings (station_id, enabled, updated_at) VALUES (?, ?, ?)")
    .run("desk", 0, "2026-12-01T00:00:00.000Z");
  await assert.rejects(createWithdrawalRequest("a", "desk", base), error => {
    assert.equal(error instanceof DataValidationError, true);
    assert.match(error.message, /站内提现/);
    return true;
  });
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS count FROM member_withdrawal_requests").get().count), 0);

  db.prepare("UPDATE station_withdrawal_settings SET enabled = 1 WHERE station_id = ?").run("desk");
  const created = await createWithdrawalRequest("a", "desk", base);
  assert.equal(created.amountUsd, "7.0000");
});

test("没有可申请金额、未领取账号或非法数据时不创建提现申请", async (t) => {
  fixture(t);
  for (const input of [
    { ...base, settledUsd: "10" },
    { ...base, settledUsd: "12" },
    { ...base, settledUsd: "9.5" },
    { ...base, settledUsd: "9.9999" },
    { ...base, totalUsd: "" },
    { ...base, settledUsd: "-1" },
    { ...base, totalUsd: "1.23456" },
    { ...base, totalUsd: null },
    { ...base, stationName: "" },
    { ...base, stationName: "x".repeat(256) },
    { ...base, accountMasked: "" },
    { ...base, accountMasked: "bad\nname" },
    { ...base, accountId: "" },
    { ...base, accountId: "bad\nname" },
    { ...base, payout: null },
    { ...base, payout: { method: "other" } },
    { ...base, payout: { method: "binance", binanceUid: "0", binanceUsername: "alice" } },
    { ...base, payout: { method: "wallet", bscAddress: "", tronAddress: "" } },
    { ...base, payout: { method: "alipay" } },
    { ...base, payout: { method: "wechat" }, payoutQr: { bytes: Buffer.alloc(0), type: "image/png" } },
    { ...base, payout: { method: "wechat" }, payoutQr: { bytes: Buffer.from("x"), type: "text/plain" } },
    { ...base, payout: { method: "okx", okxId: "abc", okxUsername: "" } },
  ]) {
    await assert.rejects(createWithdrawalRequest("a", "desk", input), DataValidationError);
  }
  await assert.rejects(createWithdrawalRequest("missing", "desk", base), DataValidationError);
  await assert.rejects(createWithdrawalRequest("a", "other", base), DataValidationError);
  await assert.rejects(createWithdrawalRequest("a", "bad id", base), DataValidationError);
  await assert.rejects(createWithdrawalRequest("a", "desk", null), DataValidationError);
});

test("管理员批准提现后登记已结算刀数，且不会超过已登记值或重复审批", async (t) => {
  const db = fixture(t);
  const created = await createWithdrawalRequest("a", "desk", base);
  assert.equal(await Number(db.prepare("SELECT COUNT(*) AS count FROM member_seat_settlements").get().count), 0);

  const approved = await reviewWithdrawalRequest(created.id, "approve", "admin");
  assert.equal(approved.status, "approved");
  assert.equal(approved.reviewedBy, "admin");
  assert.ok(Number.isFinite(Date.parse(approved.reviewedAt)));
  assert.equal(await db.prepare("SELECT settled_usd FROM member_seat_settlements WHERE member_id='a' AND station_id='desk'").get().settled_usd, "9.5000");

  await assert.rejects(reviewWithdrawalRequest(created.id, "approve", "admin"), DataValidationError);
  await assert.rejects(reviewWithdrawalRequest(created.id, "reject", "admin"), DataValidationError);
  await assert.rejects(reviewWithdrawalRequest("missing", "approve", "admin"), DataValidationError);

  const second = await createWithdrawalRequest("a", "desk", { ...base, totalUsd: "20", settledUsd: "10" });
  // 管理员在此之前已手工登记了更高的已结算金额时，批准不会把它调低。
  await db.prepare("UPDATE member_seat_settlements SET settled_usd='15.0000' WHERE member_id='a' AND station_id='desk'").run();
  await reviewWithdrawalRequest(second.id, "approve", "admin");
  assert.equal(await db.prepare("SELECT settled_usd FROM member_seat_settlements WHERE member_id='a' AND station_id='desk'").get().settled_usd, "20.0000");
});

test("管理员拒绝提现不修改已结算刀数，会员可以重新申请", async (t) => {
  const db = fixture(t);
  const created = await createWithdrawalRequest("a", "desk", base);
  for (const reason of [undefined, "", "   ", "x".repeat(501), "bad\nreason"]) {
    await assert.rejects(reviewWithdrawalRequest(created.id, "reject", "admin", reason), DataValidationError);
  }
  const rejected = await reviewWithdrawalRequest(created.id, "reject", "admin", "  资料不符  ");
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.reviewedBy, "admin");
  assert.equal(rejected.rejectionReason, "资料不符");
  assert.equal(await Number(db.prepare("SELECT COUNT(*) AS count FROM member_seat_settlements").get().count), 0);
  const storedReason = db.prepare("SELECT reason FROM member_withdrawal_rejection_reasons WHERE request_id=?").get(created.id);
  assert.equal(storedReason.reason, "资料不符");
  assert.equal((await getMemberWithdrawalRequests("a")).find(item => item.id === created.id).rejectionReason, "资料不符");
  assert.equal((await listWithdrawalRequests("rejected", 1)).records[0].rejectionReason, "资料不符");

  const again = await createWithdrawalRequest("a", "desk", base);
  assert.notEqual(again.id, created.id);
  assert.equal(again.status, "pending");
  assert.equal(again.rejectionReason, null);
  assert.equal((await listWithdrawalRequests("rejected", 1)).records.map(item => item.id).join(), created.id);
  assert.equal((await listWithdrawalRequests("all", 1)).records.length, 2);
  for (const bad of [
    ["", "approve", "admin"], [created.id, "other", "admin"], [created.id, "approve", ""], [created.id, "approve", "x".repeat(129)],
  ]) {
    await assert.rejects(reviewWithdrawalRequest(...bad), DataValidationError);
  }
  assert.equal((await listWithdrawalRequests("unknown", 1)).records.length, 2);
});

test("提现只结算整数 USD，小数部分保留在余额且后续无法单独结算", async (t) => {
  const db = fixture(t);
  db.prepare("INSERT INTO station_settlement_prices VALUES ('desk', '7.2000', '2026-12-01T00:00:00.000Z', 'admin')").run();
  const created = await createWithdrawalRequest("a", "desk", {
    ...base, totalUsd: "731.2515", settledUsd: "0",
  });
  assert.equal(created.amountUsd, "731.0000");
  assert.equal(created.payableCny, "5263.20");
  assert.equal(created.payableSegments.length, 1);
  assert.equal(created.payableSegments[0].toUsd, "731.0000");

  const approved = await reviewWithdrawalRequest(created.id, "approve", "admin");
  assert.equal(approved.status, "approved");
  assert.equal(db.prepare("SELECT settled_usd FROM member_seat_settlements WHERE member_id='a' AND station_id='desk'").get().settled_usd, "731.0000");
  // 小数点后的 0.2515 仍在余额里，但不足 $1.00，不能单独申请结算。
  await assert.rejects(createWithdrawalRequest("a", "desk", {
    ...base, totalUsd: "731.2515", settledUsd: "731.0000",
  }), DataValidationError);

  const single = await createWithdrawalRequest("b", "desk", {
    ...base, totalUsd: "1.9999", settledUsd: "0", accountMasked: "bb***01", accountId: "b-full-account",
  });
  assert.equal(single.amountUsd, "1.0000");
  assert.equal(single.payableCny, "7.20");
});

test("提现申请快照按结算单价与调价分界计算的人民币金额，之后调价不影响已提交申请", async (t) => {
  const db = fixture(t);
  // 没有结算单价时不产生人民币快照。
  const plain = await createWithdrawalRequest("a", "desk", base);
  assert.equal(plain.payableCny, null);
  assert.deepEqual(plain.payableSegments, []);
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS count FROM member_withdrawal_payables").get().count), 0);
  await db.prepare("UPDATE member_withdrawal_requests SET status='rejected' WHERE id=?").run(plain.id);

  db.prepare("INSERT INTO station_settlement_prices VALUES ('desk', '7.2000', '2026-12-01T00:00:00.000Z', 'admin')").run();
  db.prepare(`INSERT INTO member_settlement_price_tiers (member_id, station_id, from_usd, price_cny, created_at)
    VALUES ('a', 'desk', '0.0000', '7.2000', '2026-12-01T00:00:00.000Z'),
           ('a', 'desk', '5.0000', '6.0000', '2026-12-02T00:00:00.000Z')`).run();
  const created = await createWithdrawalRequest("a", "desk", base);
  // 可申请 7.5 只结算整数 7，[2.5, 5) × 7.2 = 18.00，[5, 9.5) × 6 = 27.00。
  assert.equal(created.amountUsd, "7.0000");
  assert.equal(created.payableCny, "45.00");
  assert.deepEqual(created.payableSegments.map(segment => [segment.fromUsd, segment.toUsd, segment.usd, segment.priceCny, segment.cny]), [
    ["2.5000", "5.0000", "2.5000", "7.2000", "18.00"],
    ["5.0000", "9.5000", "4.5000", "6.0000", "27.00"],
  ]);
  const stored = db.prepare("SELECT amount_cny, breakdown_json FROM member_withdrawal_payables WHERE request_id=?").get(created.id);
  assert.equal(stored.amount_cny, "45.00");
  assert.equal(JSON.parse(stored.breakdown_json).length, 2);
  const mine = await getMemberWithdrawalRequests("a");
  assert.equal(mine.find(item => item.id === created.id).payableCny, "45.00");
  assert.equal((await listWithdrawalRequests("all", 1)).records.find(item => item.id === created.id).payableCny, "45.00");

  // 提交后调价不改变已提交申请的快照。
  await db.prepare("UPDATE station_settlement_prices SET price_cny='8.0000' WHERE station_id='desk'").run();
  const approved = await reviewWithdrawalRequest(created.id, "approve", "admin");
  assert.equal(approved.payableCny, "45.00");
  assert.equal(approved.payableSegments.length, 2);
});

test("提现应结单价优先取号台管理报价，缺少美元报价时回退同步记录", async (t) => {
  const db = fixture(t);
  db.prepare("INSERT INTO station_quotes (id, station_id, label, amount, unit_text, sort_order) VALUES ('q1', 'desk', '', '1.8', '刀', 0)").run();
  db.prepare("INSERT INTO station_settlement_prices VALUES ('desk', '7.2000', '2026-12-01T00:00:00.000Z', 'admin')").run();
  const created = await createWithdrawalRequest("a", "desk", base);
  // 可申请 7.5 只结算整数 7，[2.5, 9.5) × 1.8 = 12.60，以号台报价为准而非旧的同步记录。
  assert.equal(created.payableCny, "12.60");
  assert.equal(created.payableSegments[0].priceCny, "1.8000");
  await db.prepare("UPDATE member_withdrawal_requests SET status='rejected' WHERE id=?").run(created.id);

  db.prepare("UPDATE station_quotes SET amount='100', unit_text='积分' WHERE id='q1'").run();
  const fallback = await createWithdrawalRequest("a", "desk", base);
  assert.equal(fallback.payableCny, "50.40");
  assert.equal(fallback.payableSegments[0].priceCny, "7.2000");
});

test("选择支付宝或微信收款码时快照保存收款码，管理员可按申请读取", async (t) => {
  const db = fixture(t);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const created = await createWithdrawalRequest("a", "desk", {
    ...base, payout: { method: "wechat" }, payoutQr: { bytes: png, type: "image/png" },
  });
  assert.deepEqual(created.payout, { method: "wechat" });
  const image = await getWithdrawalPayoutQr(created.id);
  assert.equal(image.type, "image/png");
  assert.deepEqual(Buffer.from(image.bytes), png);
  const stored = db.prepare("SELECT method, details_box, qr_box, qr_type FROM member_withdrawal_payouts WHERE request_id=?").get(created.id);
  assert.equal(stored.method, "wechat");
  assert.equal(Buffer.from(stored.qr_box).toString("utf8").includes("PNG"), false);
  assert.equal(stored.qr_type, "image/png");
  assert.equal(await getWithdrawalPayoutQr("missing"), null);
  assert.equal(await getWithdrawalPayoutQr("bad id"), null);

  const binance = await createWithdrawalRequest("b", "desk", { ...base, payout: { method: "okx", okxId: "87654321", okxUsername: "" } });
  assert.equal(await getWithdrawalPayoutQr(binance.id), null);
});

test("旧申请没有账号快照时回退读取会员已保存的绑定账号", async (t) => {
  const db = fixture(t);
  const created = await createWithdrawalRequest("a", "desk", base);
  db.prepare("DELETE FROM member_withdrawal_accounts WHERE request_id=?").run(created.id);
  const box = seal("legacy-full-account", JSON.stringify(["station-binding", "binding-1", "a", "desk"]));
  db.prepare(`INSERT INTO station_bindings
    (id, member_id, station_id, station_name, account_hash, account_box, status, created_at, reviewed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run("binding-1", "a", "desk", "Gemini-Never", "hash", box, "approved",
      "2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z");
  const listed = await listWithdrawalRequests("pending", 1);
  assert.equal(listed.records[0].accountId, "legacy-full-account");
  assert.equal((await getMemberWithdrawalRequests("a"))[0].accountId, null);
});

test("管理员可按号台筛选提现申请，并与状态筛选组合", async (t) => {
  const db = fixture(t);
  const deskA = await createWithdrawalRequest("a", "desk", base);
  db.prepare(`INSERT INTO inventory_seats (code, added_at, member_id, claimed_station_id, claimed_station_name, claimed_at)
    VALUES ('SEAT-A2', '2026-12-01T00:00:00.000Z', 'a', 'other', 'Other', '2026-12-01T00:00:00.000Z')`).run();
  const otherA = await createWithdrawalRequest("a", "other", { ...base, stationName: "Other" });
  const deskB = await createWithdrawalRequest("b", "desk", { ...base, accountMasked: "bb***01", accountId: "b-full-account" });

  const { listWithdrawalStations } = require("../lib/withdrawal-requests.ts");
  assert.deepEqual(await listWithdrawalStations(), [
    { id: "desk", name: "Gemini-Never" },
    { id: "other", name: "Other" },
  ]);

  const other = await listWithdrawalRequests("all", 1, "other");
  assert.deepEqual(other.records.map(item => item.id), [otherA.id]);
  assert.equal(other.hasMore, false);

  const desk = await listWithdrawalRequests("pending", 1, "desk");
  assert.deepEqual(new Set(desk.records.map(item => item.id)), new Set([deskA.id, deskB.id]));
  assert.ok(desk.records.every(item => item.stationId === "desk"));

  await reviewWithdrawalRequest(otherA.id, "reject", "admin", "测试拒绝");
  assert.deepEqual((await listWithdrawalRequests("rejected", 1, "other")).records.map(item => item.id), [otherA.id]);
  assert.deepEqual((await listWithdrawalRequests("approved", 1, "other")).records, []);
  assert.deepEqual((await listWithdrawalRequests("all", 1, "desk")).records.length, 2);

  // Invalid or missing station filters are safely ignored.
  for (const station of [null, undefined, "", "bad id", "x".repeat(129), 42]) {
    assert.equal((await listWithdrawalRequests("all", 1, station)).records.length, 3, String(station));
  }
});

test("按号台筛选时保持每页 50 条与 hasMore", async (t) => {
  const db = fixture(t);
  const insert = db.prepare(`INSERT INTO member_withdrawal_requests
    (id, member_id, station_id, station_name, account_masked, amount_usd, total_usd, settled_usd,
     status, created_at, reviewed_at, reviewed_by)
    VALUES (?, 'a', ?, ?, 'xx***26', '1.0000', '2.0000', '1.0000', 'pending', ?, NULL, NULL)`);
  for (let index = 0; index < 51; index += 1) {
    insert.run(`other-${String(index).padStart(2, "0")}`, "other", "Other",
      `2026-12-01T00:00:${String(index).padStart(2, "0")}.000Z`);
  }
  insert.run("desk-01", "desk", "Gemini-Never", "2026-12-01T00:01:00.000Z");

  const first = await listWithdrawalRequests("pending", 1, "other");
  assert.equal(first.records.length, 50);
  assert.equal(first.hasMore, true);
  assert.equal(first.total, 51);
  assert.equal(first.totalPages, 2);
  assert.ok(first.records.every(item => item.stationId === "other"));
  const second = await listWithdrawalRequests("pending", 2, "other");
  assert.equal(second.records.length, 1);
  assert.equal(second.hasMore, false);
  assert.equal(second.total, 51);
  assert.equal(second.totalPages, 2);
  assert.equal(second.records[0].id, "other-00");
  const desk = await listWithdrawalRequests("pending", 1, "desk");
  assert.deepEqual(desk.records.map(item => item.id), ["desk-01"]);
  assert.equal(desk.hasMore, false);
});

test("管理员可按会员筛选提现申请，并读取按会员/号台汇总的提现额度", async (t) => {
  const db = fixture(t);
  const aDesk = await createWithdrawalRequest("a", "desk", base);
  db.prepare(`INSERT INTO inventory_seats (code, added_at, member_id, claimed_station_id, claimed_station_name, claimed_at)
    VALUES ('SEAT-A2', '2026-12-01T00:00:00.000Z', 'a', 'other', 'Other', '2026-12-01T00:00:00.000Z')`).run();
  const aOther = await createWithdrawalRequest("a", "other", { ...base, stationName: "Other" });
  const bDesk = await createWithdrawalRequest("b", "desk", { ...base, accountMasked: "bb***01", accountId: "b-full-account" });

  const byMember = await listWithdrawalRequests("all", 1, null, "a");
  assert.deepEqual(new Set(byMember.records.map(item => item.id)), new Set([aDesk.id, aOther.id]));
  assert.ok(byMember.records.every(item => item.memberId === "a"));
  const byBoth = await listWithdrawalRequests("all", 1, "other", "a");
  assert.deepEqual(byBoth.records.map(item => item.id), [aOther.id]);
  for (const member of [null, undefined, "", "bad id", "x".repeat(129), 42]) {
    assert.equal((await listWithdrawalRequests("all", 1, null, member)).records.length, 3, String(member));
  }

  await reviewWithdrawalRequest(aDesk.id, "approve", "admin");
  await reviewWithdrawalRequest(aOther.id, "reject", "admin", "测试拒绝");
  const totals = await getWithdrawalTotalsForMembers(["a", "b"]);
  const { seatTotalsKey } = require("../lib/withdrawal-summary.ts");
  assert.equal(totals.bySeat.get(seatTotalsKey("a", "desk")).approvedUsd, "7.0000");
  assert.equal(totals.bySeat.get(seatTotalsKey("a", "other")).rejectedUsd, "7.0000");
  assert.equal(totals.bySeat.get(seatTotalsKey("b", "desk")).pendingUsd, "7.0000");
  assert.equal(totals.byMember.get("a").approvedUsd, "7.0000");
  assert.equal(totals.byMember.get("a").pendingUsd, "0.0000");
  assert.equal(totals.byMember.get("b").pendingUsd, "7.0000");
  assert.equal(totals.byMember.get("a").rejectedCount, 1);
  await assert.rejects(getWithdrawalTotalsForMembers(["bad id"]), DataValidationError);
  assert.equal((await getWithdrawalTotalsForMembers([])).byMember.size, 0);

  const history = await getWithdrawalHistoryForRecords([
    { memberId: "a", stationId: "desk" },
    { memberId: "a", stationId: "desk" },
    { memberId: "a", stationId: "other" },
  ]);
  assert.deepEqual(history.map(item => item.id).sort(), [aDesk.id, aOther.id].sort());
  assert.ok(history.every(item => item.memberId === "a"));
  assert.equal(history.find(item => item.id === aDesk.id).amountUsd, "7.0000");
  assert.equal(history.find(item => item.id === aOther.id).status, "rejected");
  assert.deepEqual(await getWithdrawalHistoryForRecords([]), []);
  await assert.rejects(getWithdrawalHistoryForRecords([{ memberId: "bad id", stationId: "desk" }]), DataValidationError);
});

test("每日提现次数默认 1 次，按北京时间自然日限制，达到上限后拒绝创建", async (t) => {
  const db = fixture(t);
  const { WithdrawalDailyLimitError } = require("../lib/withdrawal-daily-limit.ts");
  db.exec("DELETE FROM withdrawal_daily_settings");
  const first = await createWithdrawalRequest("a", "desk", base);
  assert.equal(first.status, "pending");
  db.prepare("UPDATE member_withdrawal_requests SET status='rejected' WHERE member_id='a'").run();
  await assert.rejects(createWithdrawalRequest("a", "desk", base), WithdrawalDailyLimitError);
  // 其他会员不受影响
  assert.equal((await createWithdrawalRequest("b", "desk", base)).status, "pending");

  db.exec("INSERT INTO withdrawal_daily_settings VALUES (1, 2, '2026-12-01T00:00:00.000Z')");
  db.prepare("UPDATE member_withdrawal_requests SET status='rejected' WHERE member_id='a'").run();
  assert.equal((await createWithdrawalRequest("a", "desk", base)).status, "pending");
  db.prepare("UPDATE member_withdrawal_requests SET status='rejected' WHERE member_id='a'").run();
  await assert.rejects(createWithdrawalRequest("a", "desk", base), WithdrawalDailyLimitError);

  // 昨天的申请不计入今天
  db.prepare("UPDATE member_withdrawal_requests SET created_at=? WHERE member_id='a'")
    .run(new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString());
  assert.equal((await createWithdrawalRequest("a", "desk", base)).status, "pending");
});

test("每个号台可单独设置每日提现次数，并按号台分别计数", async (t) => {
  const db = fixture(t);
  const { WithdrawalDailyLimitError } = require("../lib/withdrawal-daily-limit.ts");
  db.exec("DELETE FROM withdrawal_daily_settings");
  db.prepare("INSERT INTO station_withdrawal_limits (station_id, daily_limit, updated_at) VALUES (?, ?, ?)")
    .run("desk", 1, "2026-12-01T00:00:00.000Z");
  db.prepare("INSERT INTO station_withdrawal_limits (station_id, daily_limit, updated_at) VALUES (?, ?, ?)")
    .run("other", 2, "2026-12-01T00:00:00.000Z");
  db.prepare("INSERT INTO inventory_seats (code, added_at, member_id, claimed_station_id, claimed_station_name, claimed_at) VALUES ('SEAT-A2','2026-12-01T00:00:00.000Z','a','other','Other','2026-12-01T00:00:00.000Z')").run();
  db.prepare("INSERT INTO inventory_seats (code, added_at, member_id, claimed_station_id, claimed_station_name, claimed_at) VALUES ('SEAT-A3','2026-12-01T00:00:00.000Z','a','third','Third','2026-12-01T00:00:00.000Z')").run();
  // desk 限 1 次
  assert.equal((await createWithdrawalRequest("a", "desk", base)).status, "pending");
  db.prepare("UPDATE member_withdrawal_requests SET status='rejected' WHERE member_id='a' AND station_id='desk'").run();
  await assert.rejects(createWithdrawalRequest("a", "desk", base), WithdrawalDailyLimitError);
  // 同一天 other 台独立计数，可提交 2 次
  assert.equal((await createWithdrawalRequest("a", "other", base)).status, "pending");
  db.prepare("UPDATE member_withdrawal_requests SET status='rejected' WHERE member_id='a' AND station_id='other'").run();
  assert.equal((await createWithdrawalRequest("a", "other", base)).status, "pending");
  db.prepare("UPDATE member_withdrawal_requests SET status='rejected' WHERE member_id='a' AND station_id='other'").run();
  await assert.rejects(createWithdrawalRequest("a", "other", base), WithdrawalDailyLimitError);
  // 未单独设置的号台沿用全局默认
  db.exec("INSERT INTO withdrawal_daily_settings VALUES (1, 3, '2026-12-01T00:00:00.000Z')");
  assert.equal((await createWithdrawalRequest("a", "third", base)).status, "pending");
});

test("提现按会员结算方式取随结/日结汇率并快照，号台专属汇率优先", async (t) => {
  const db = fixture(t);
  db.prepare("INSERT INTO settlement_method_rates VALUES (1, '6.75', '6.7', '2026-12-01T00:00:00.000Z', 'admin')").run();
  // 默认日结 6.7
  const daily = await createWithdrawalRequest("a", "desk", base);
  assert.equal(daily.payableRate, "6.7");
  // 切到随结 6.75
  db.prepare("UPDATE member_settlement_methods SET method='instant', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE member_id='b'").run();
  const instant = await createWithdrawalRequest("b", "desk", base);
  assert.equal(instant.payableRate, "6.75");
  // 号台专属 6.8 优先于随结/日结
  db.prepare("INSERT INTO station_exchange_rates VALUES ('desk', '6.8', '2026-12-01T00:00:00.000Z', 'admin')").run();
  db.prepare("UPDATE member_withdrawal_requests SET status='rejected' WHERE member_id='a'").run();
  db.prepare("UPDATE member_withdrawal_requests SET status='rejected' WHERE member_id='b'").run();
  const overrideDaily = await createWithdrawalRequest("a", "desk", base);
  assert.equal(overrideDaily.payableRate, "6.8");
  db.prepare("UPDATE member_withdrawal_requests SET status='rejected' WHERE member_id='a'").run();
  const overrideInstant = await createWithdrawalRequest("b", "desk", base);
  assert.equal(overrideInstant.payableRate, "6.8");
  // 后续改汇率不影响已提交申请的快照
  db.prepare("UPDATE settlement_method_rates SET daily_rate='6.6', instant_rate='6.9' WHERE id=1").run();
  db.prepare("DELETE FROM station_exchange_rates").run();
  const listed = await getMemberWithdrawalRequests("a");
  assert.equal(listed.find((row) => row.id === daily.id).payableRate, "6.7");
  assert.equal(listed.find((row) => row.id === overrideDaily.id).payableRate, "6.8");
});

test("结算方式选择 7 天内有效，过期后需重新选择", async (t) => {
  const db = fixture(t);
  db.prepare("INSERT INTO settlement_method_rates VALUES (1, '6.75', '6.7', '2026-12-01T00:00:00.000Z', 'admin')").run();
  // 超过 7 天：不能提交提现
  db.prepare("UPDATE member_settlement_methods SET updated_at='2020-01-01T00:00:00.000Z' WHERE member_id='a'").run();
  await assert.rejects(createWithdrawalRequest("a", "desk", base), /结算方式/);
  // 重新选择后恢复
  db.prepare("UPDATE member_settlement_methods SET method='instant', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE member_id='a'").run();
  const created = await createWithdrawalRequest("a", "desk", base);
  assert.equal(created.payableRate, "6.75");
});

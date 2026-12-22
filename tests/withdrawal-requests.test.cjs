"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const mysql = require("../lib/mysql.ts");
const { DataValidationError } = require("../lib/db.ts");
const {
  createWithdrawalRequest, reviewWithdrawalRequest, getMemberWithdrawalRequests, listWithdrawalRequests,
} = require("../lib/withdrawal-requests.ts");

function translate(sql) {
  return sql
    .replace(/\s+FOR UPDATE\b/g, "")
    .replace(/ON DUPLICATE KEY UPDATE\s+settled_usd=VALUES\(settled_usd\),\s*updated_at=VALUES\(updated_at\)/i,
      "ON CONFLICT(member_id, station_id) DO UPDATE SET settled_usd=excluded.settled_usd, updated_at=excluded.updated_at");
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
    INSERT INTO members VALUES ('a', 'Alice', 'alice'), ('b', 'Bob', 'bob');
    INSERT INTO inventory_seats (code, added_at, member_id, claimed_station_id, claimed_station_name, claimed_at)
      VALUES ('SEAT-A1', '2026-12-01T00:00:00.000Z', 'a', 'desk', 'Gemini-Never', '2026-12-01T00:00:00.000Z');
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

const base = { stationName: "Gemini-Never", accountMasked: "xx***26", totalUsd: "10", settledUsd: "2.5" };

test("会员按总额减已结算提交提现申请，待处理期间不能重复申请", async (t) => {
  const db = fixture(t);
  assert.deepEqual(await getMemberWithdrawalRequests("a"), []);
  const created = await createWithdrawalRequest("a", "desk", base);
  assert.equal(created.memberId, "a");
  assert.equal(created.memberName, "Alice");
  assert.equal(created.stationId, "desk");
  assert.equal(created.stationName, "Gemini-Never");
  assert.equal(created.accountMasked, "xx***26");
  assert.equal(created.amountUsd, "7.5000");
  assert.equal(created.totalUsd, "10.0000");
  assert.equal(created.settledUsd, "2.5000");
  assert.equal(created.status, "pending");
  assert.ok(Number.isFinite(Date.parse(created.createdAt)));
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS count FROM member_withdrawal_requests").get().count), 1);

  const mine = await getMemberWithdrawalRequests("a");
  assert.equal(mine.length, 1);
  assert.equal(mine[0].id, created.id);
  const listed = await listWithdrawalRequests("pending", 1);
  assert.equal(listed.records.length, 1);
  assert.equal(listed.records[0].memberName, "Alice");
  assert.equal(listed.hasMore, false);

  await assert.rejects(createWithdrawalRequest("a", "desk", base), DataValidationError);
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS count FROM member_withdrawal_requests").get().count), 1);
});

test("没有可申请金额、未领取席位或非法数据时不创建提现申请", async (t) => {
  fixture(t);
  for (const input of [
    { ...base, settledUsd: "10" },
    { ...base, settledUsd: "12" },
    { ...base, totalUsd: "" },
    { ...base, settledUsd: "-1" },
    { ...base, totalUsd: "1.23456" },
    { ...base, totalUsd: null },
    { ...base, stationName: "" },
    { ...base, stationName: "x".repeat(256) },
    { ...base, accountMasked: "" },
    { ...base, accountMasked: "bad\nname" },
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
  assert.equal(await db.prepare("SELECT settled_usd FROM member_seat_settlements WHERE member_id='a' AND station_id='desk'").get().settled_usd, "10.0000");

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
  const rejected = await reviewWithdrawalRequest(created.id, "reject", "admin");
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.reviewedBy, "admin");
  assert.equal(await Number(db.prepare("SELECT COUNT(*) AS count FROM member_seat_settlements").get().count), 0);

  const again = await createWithdrawalRequest("a", "desk", base);
  assert.notEqual(again.id, created.id);
  assert.equal(again.status, "pending");
  assert.equal((await listWithdrawalRequests("rejected", 1)).records.map(item => item.id).join(), created.id);
  assert.equal((await listWithdrawalRequests("all", 1)).records.length, 2);
  for (const bad of [
    ["", "approve", "admin"], [created.id, "other", "admin"], [created.id, "approve", ""], [created.id, "approve", "x".repeat(129)],
  ]) {
    await assert.rejects(reviewWithdrawalRequest(...bad), DataValidationError);
  }
  assert.equal((await listWithdrawalRequests("unknown", 1)).records.length, 2);
});

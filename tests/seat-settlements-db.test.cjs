"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { DataValidationError } = require("../lib/db.ts");
const {
  saveSeatSettlement, getSeatSettlement, getMemberSeatSettlements,
} = require("../lib/seat-settlements.ts");

test.beforeEach(async () => {
  await resetDatabase();
  await db.exec(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at)
    VALUES ('a', 'Alice', 'alice', 'test', 'test', 'now'), ('b', 'Bob', 'bob', 'test', 'test', 'now')`);
  await db.prepare(`INSERT INTO inventory_seats
    (code, added_at, member_id, claimed_station_id, claimed_station_name, claimed_at)
    VALUES ('SEAT-A1', 'now', 'a', 'desk', 'Desk', 'now'), ('SEAT-B1', 'now', 'b', 'desk', 'Desk', 'now')`).run();
});

test("管理员可保存并读取每个席位的已结算刀数", async () => {
  assert.equal(await getSeatSettlement("a", "desk"), null);
  assert.equal(await saveSeatSettlement("a", "desk", "12.5"), "12.5000");
  const first = await getSeatSettlement("a", "desk");
  assert.equal(first.settledUsd, "12.5000");
  assert.ok(Number.isFinite(Date.parse(first.updatedAt)));
  assert.equal(await getSeatSettlement("b", "desk"), null);
  assert.deepEqual([...(await getMemberSeatSettlements("a")).keys()], ["desk"]);

  assert.equal(await saveSeatSettlement("a", "desk", "0"), "0.0000");
  assert.equal((await getSeatSettlement("a", "desk")).settledUsd, "0.0000");
  assert.equal(await db.prepare("SELECT settled_usd FROM member_seat_settlements WHERE member_id='a'").get().then(r => r.settled_usd), "0.0000");
});

test("非法金额、未知会员或未领取席位不写入已结算刀数", async () => {
  for (const bad of ["", " ", "-1", "1.23456", "NaN", "1e3", null, 12]) {
    await assert.rejects(saveSeatSettlement("a", "desk", bad), DataValidationError);
  }
  await assert.rejects(saveSeatSettlement("missing", "desk", "1"), DataValidationError);
  await assert.rejects(saveSeatSettlement("a", "other", "1"), DataValidationError);
  assert.equal(await db.prepare("SELECT COUNT(*) AS count FROM member_seat_settlements").get().then(r => Number(r.count)), 0);
});

test("删除会员时一并清理其席位已结算刀数", async () => {
  await saveSeatSettlement("a", "desk", "1");
  await saveSeatSettlement("b", "desk", "2");
  await db.prepare("DELETE FROM members WHERE id='a'").run();
  assert.equal(await db.prepare("SELECT COUNT(*) AS count FROM member_seat_settlements WHERE member_id='a'").get().then(r => Number(r.count)), 0);
  assert.equal((await getSeatSettlement("b", "desk")).settledUsd, "2.0000");
});

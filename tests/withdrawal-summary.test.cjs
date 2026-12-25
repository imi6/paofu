"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  summarizeWithdrawals, remainingAfterWithdrawal, seatTotalsKey,
  previousWithdrawals, stationSuppliedUsd, totalSuppliedUsd, withdrawalTotalUsd,
} = require("../lib/withdrawal-summary.ts");

test("累计提现总额为已提现金额加本次申请金额", () => {
  assert.equal(withdrawalTotalUsd("338.0000", "47.0000"), "385.0000");
  assert.equal(withdrawalTotalUsd("0.0000", "17.0000"), "17.0000");
  assert.equal(withdrawalTotalUsd("bad", "47.0000"), null);
});

test("按会员与会员+号台汇总已批准、待审核和已拒绝的提现额度", () => {
  const { bySeat, byMember } = summarizeWithdrawals([
    { memberId: "m1", stationId: "desk", amountUsd: "100.0000", status: "approved" },
    { memberId: "m1", stationId: "desk", amountUsd: "50.0000", status: "pending" },
    { memberId: "m1", stationId: "desk", amountUsd: "20.0000", status: "rejected" },
    { memberId: "m1", stationId: "g1", amountUsd: "30.0000", status: "approved" },
    { memberId: "m2", stationId: "desk", amountUsd: "9.5000", status: "pending" },
  ]);
  assert.deepEqual(bySeat.get(seatTotalsKey("m1", "desk")), {
    approvedUsd: "100.0000", pendingUsd: "50.0000", rejectedUsd: "20.0000",
    approvedCount: 1, pendingCount: 1, rejectedCount: 1,
  });
  assert.deepEqual(bySeat.get(seatTotalsKey("m1", "g1")), {
    approvedUsd: "30.0000", pendingUsd: "0.0000", rejectedUsd: "0.0000",
    approvedCount: 1, pendingCount: 0, rejectedCount: 0,
  });
  assert.deepEqual(byMember.get("m1"), {
    approvedUsd: "130.0000", pendingUsd: "50.0000", rejectedUsd: "20.0000",
    approvedCount: 2, pendingCount: 1, rejectedCount: 1,
  });
  assert.deepEqual(byMember.get("m2"), {
    approvedUsd: "0.0000", pendingUsd: "9.5000", rejectedUsd: "0.0000",
    approvedCount: 0, pendingCount: 1, rejectedCount: 0,
  });
});

test("申请后剩余按申请快照计算，拒绝不扣减额度，非法金额返回 null", () => {
  const base = { totalUsd: "731.2515", settledUsd: "0.0000", amountUsd: "731.0000" };
  assert.equal(remainingAfterWithdrawal({ ...base, status: "pending" }), "0.2515");
  assert.equal(remainingAfterWithdrawal({ ...base, status: "approved" }), "0.2515");
  assert.equal(remainingAfterWithdrawal({ ...base, status: "rejected" }), "731.2515");
  assert.equal(remainingAfterWithdrawal({ totalUsd: "10.0000", settledUsd: "8.0000", amountUsd: "5.0000", status: "pending" }), "0.0000");
  assert.equal(remainingAfterWithdrawal({ totalUsd: "bad", settledUsd: "0.0000", amountUsd: "1.0000", status: "pending" }), null);
});

test("上一次提现按同一会员+号台的时间顺序查找，并计算上次批准后的累计已结算", () => {
  const base = { memberId: "m1", stationId: "desk" };
  const map = previousWithdrawals([
    { ...base, id: "r2", amountUsd: "297.0000", settledUsd: "2468.0000", status: "pending", createdAt: "2026-12-24T10:00:00.000Z" },
    { ...base, id: "r1", amountUsd: "100.0000", settledUsd: "2368.0000", status: "approved", createdAt: "2026-12-20T10:00:00.000Z" },
    { ...base, id: "r3", amountUsd: "20.0000", settledUsd: "2765.0000", status: "rejected", createdAt: "2026-12-25T10:00:00.000Z" },
    { memberId: "m1", stationId: "g1", id: "other", amountUsd: "5.0000", settledUsd: "0.0000", status: "approved", createdAt: "2026-12-21T10:00:00.000Z" },
  ]);
  assert.equal(map.has("r1"), false);
  assert.equal(map.has("other"), false);
  assert.deepEqual(map.get("r2"), {
    id: "r1", amountUsd: "100.0000", settledAfterUsd: "2468.0000", approvedBeforeUsd: "100.0000",
    status: "approved", createdAt: "2026-12-20T10:00:00.000Z",
  });
  assert.deepEqual(map.get("r3"), {
    id: "r2", amountUsd: "297.0000", settledAfterUsd: "2468.0000", approvedBeforeUsd: "100.0000",
    status: "pending", createdAt: "2026-12-24T10:00:00.000Z",
  });
  // Rejected requests do not increase the cumulative withdrawn amount for the next row.
  const rejected = previousWithdrawals([
    { ...base, id: "a", amountUsd: "10.0000", settledUsd: "50.0000", status: "rejected", createdAt: "2026-12-20T10:00:00.000Z" },
    { ...base, id: "b", amountUsd: "7.0000", settledUsd: "50.0000", status: "approved", createdAt: "2026-12-21T10:00:00.000Z" },
    { ...base, id: "c", amountUsd: "5.0000", settledUsd: "50.0000", status: "pending", createdAt: "2026-12-22T10:00:00.000Z" },
    { ...base, id: "d", amountUsd: "3.0000", settledUsd: "57.0000", status: "pending", createdAt: "2026-12-23T10:00:00.000Z" },
  ]);
  assert.equal(rejected.has("b"), false);
  assert.equal(rejected.get("c").id, "b");
  assert.equal(rejected.get("c").approvedBeforeUsd, "7.0000");
  assert.equal(rejected.get("d").id, "c");
  assert.equal(rejected.get("d").approvedBeforeUsd, "7.0000");
  // A rejected request must not become the "previous withdrawal" for later rows.
  const skipped = previousWithdrawals([
    { ...base, id: "p1", amountUsd: "338.0000", settledUsd: "338.0000", status: "approved", createdAt: "2026-12-25T05:51:16.000Z" },
    { ...base, id: "p2", amountUsd: "8.0000", settledUsd: "338.0000", status: "rejected", createdAt: "2026-12-25T08:30:56.000Z" },
    { ...base, id: "p3", amountUsd: "47.0000", settledUsd: "338.0000", status: "pending", createdAt: "2026-12-25T11:10:00.000Z" },
  ]);
  assert.equal(skipped.get("p2").id, "p1");
  assert.equal(skipped.get("p3").id, "p1");
  assert.equal(skipped.get("p3").amountUsd, "338.0000");
  assert.equal(skipped.get("p3").approvedBeforeUsd, "338.0000");
  assert.equal(skipped.get("p3").settledAfterUsd, "676.0000");
});

test("会员账号总金额按号台去重后累加已提现与未提现的全部金额", () => {
  assert.equal(totalSuppliedUsd([]), "0.0000");
  assert.equal(totalSuppliedUsd([
    { stationId: "desk", totalUsd: "731.2515" },
    { stationId: "desk", totalUsd: "731.2515" },
    { stationId: "g1", totalUsd: "268.7485" },
  ]), "1000.0000");
  assert.equal(totalSuppliedUsd([{ stationId: "desk", totalUsd: "bad" }]), null);
});

test("当前号台总金额只取该号台的绑定快照，没有快照时返回 null", () => {
  const snapshots = [
    { stationId: "desk", totalUsd: "2766.6104" },
    { stationId: "desk", totalUsd: "2766.6104" },
    { stationId: "g1", totalUsd: "56.4102" },
  ];
  assert.equal(stationSuppliedUsd(snapshots, "desk"), "2766.6104");
  assert.equal(stationSuppliedUsd(snapshots, "g1"), "56.4102");
  assert.equal(stationSuppliedUsd(snapshots, "missing"), null);
  assert.equal(stationSuppliedUsd([], "desk"), null);
});

"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  summarizeWithdrawals, remainingAfterWithdrawal, seatTotalsKey,
} = require("../lib/withdrawal-summary.ts");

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

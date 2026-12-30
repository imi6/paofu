"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");

const mysql = require("../lib/mysql.ts");
mysql.getDatabase = () => ({ prepare() { throw new Error("DB_CALLED"); } });
const { saveAdminSupplierSnapshot } = require("../lib/admin-supplier-snapshots.ts");

function summary(overrides = {}) {
  return {
    username: "8088-admin",
    totalUsd: "10.0000",
    settledUsd: "0.0000",
    unsettledUsd: "10.0000",
    entryCount: 1,
    memberCount: 1,
    activeCount: 1,
    members: [{
      id: 1,
      username: "sub-01",
      displayName: "Sub 01",
      role: "user",
      active: true,
      allowFastBrush: false,
      allowedProviders: [],
      canCreateUser: false,
      parentId: 1,
      depth: 1,
      accountCount: 0,
      accountCountTotal: 1,
      costUsd: "1.0000",
      costUsdTotal: "10.0000",
      descendantCount: 0,
      createdAt: "2026-12-28T05:00:00.000Z",
    }],
    overview: {
      todayCostCny: "2.0000",
      weekCostCny: "8.0000",
      totalCostBeforeCutover: "100.0000",
      totalCostFromCutover: "20.0000",
    },
    fetchedAt: "2026-12-28T05:00:00.000Z",
    ...overrides,
  };
}

test("8088 snapshot validation accepts a valid summary", async () => {
  await assert.rejects(saveAdminSupplierSnapshot("8088", summary()), /DB_CALLED/);
});

test("8088 snapshot validation rejects malformed amounts and members", async () => {
  await assert.rejects(saveAdminSupplierSnapshot("8088", summary({ totalUsd: "1.2" })), /Invalid admin supplier result/);
  const badMember = summary();
  badMember.members[0].username = "bad\u0007name";
  await assert.rejects(saveAdminSupplierSnapshot("8088", badMember), /Invalid admin supplier result/);
});

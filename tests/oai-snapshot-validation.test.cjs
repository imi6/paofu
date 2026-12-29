"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");

const mysql = require("../lib/mysql.ts");
mysql.getDatabase = () => ({ prepare() { throw new Error("DB_CALLED"); } });
const { saveAdminSupplierSnapshot } = require("../lib/admin-supplier-snapshots.ts");

const at = "2026-12-28T05:00:00.000Z";

function summary(overrides = {}) {
  return {
    username: "oai-admin",
    totalUsd: "10.0000",
    settledUsd: "6.0000",
    unsettledUsd: "4.0000",
    entryCount: 1,
    memberCount: 1,
    activeCount: 1,
    paidByCurrency: { RMB: "6.0000" },
    members: [{
      id: 1,
      username: "member name",
      displayName: "Member",
      principalName: "",
      status: "active",
      enabledKeyTypes: ["oaix"],
      totalUsage: "10.0000",
      pendingUsage: "4.0000",
      paidByCurrency: { RMB: "6.0000" },
    }],
    settlements: [{
      id: 9,
      targetId: 1,
      targetName: "member name",
      principalName: "",
      billingMode: "usage",
      incrementalUsage: "4.0000",
      settledAmount: "8.0000",
      currencyCode: "RMB",
      status: "confirmed",
      remark: "",
      createdAt: "2026-12-28T05:00:00.000Z",
    }],
    fetchedAt: at,
    ...overrides,
  };
}

test("OAI snapshot validation accepts member names with ordinary spaces", async () => {
  await assert.rejects(saveAdminSupplierSnapshot("oai", summary()), /DB_CALLED/);
});

test("OAI snapshot validation rejects control characters and malformed amounts", async () => {
  const badName = summary();
  badName.members[0].username = "bad\u0007name";
  await assert.rejects(saveAdminSupplierSnapshot("oai", badName), /Invalid admin supplier result/);

  const badAmount = summary();
  badAmount.members[0].paidByCurrency = { RMB: "1.2" };
  await assert.rejects(saveAdminSupplierSnapshot("oai", badAmount), /Invalid admin supplier result/);
});

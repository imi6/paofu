"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");

const mysql = require("../lib/mysql.ts");
mysql.getDatabase = () => ({ prepare() { throw new Error("DB_CALLED"); } });
const { saveAdminSupplierSnapshot } = require("../lib/admin-supplier-snapshots.ts");

const at = "2026-12-28T05:00:00.000Z";

function principal(overrides = {}) {
  return {
    username: "manager",
    totalUsd: "0.0000",
    settledUsd: "0.0000",
    unsettledUsd: "0.0000",
    entryCount: 1,
    fetchedAt: at,
    members: [{
      username: "sub account 1",
      alias: "a b",
      accountCount: 0,
      effectiveAccountCount: 0,
      totalUsd: "0.0000",
      settledUsd: "0.0000",
      settleableUsd: "0.0000",
      disabled: false,
    }],
    ...overrides,
  };
}

test("Hotkey principal snapshot accepts member usernames containing ordinary spaces", async () => {
  await assert.rejects(saveAdminSupplierSnapshot("hotkey", principal()), /DB_CALLED/);
});

test("Hotkey principal snapshot rejects control characters in member fields", async () => {
  const badUsername = principal();
  badUsername.members[0].username = "bad\u0007name";
  await assert.rejects(saveAdminSupplierSnapshot("hotkey", badUsername), /Invalid admin supplier result/);

  const badAlias = principal();
  badAlias.members[0].alias = "bad\u0007alias";
  await assert.rejects(saveAdminSupplierSnapshot("hotkey", badAlias), /Invalid admin supplier result/);
});

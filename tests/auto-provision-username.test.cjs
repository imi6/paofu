"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const mysql = require("../lib/mysql.ts");
const hashes = require("../lib/apihub-account.ts");
const { autoProvisionUsernameIsFree } = require("../lib/auto-provision-username.ts");

test("checks every provider hash and pending job table with matching SQL parameters", async t => {
  let sql = "";
  let params = [];
  t.mock.method(mysql, "getDatabase", () => ({
    prepare(statement) {
      sql = statement;
      return {
        async get(...args) {
          params = args;
          return undefined;
        },
      };
    },
  }));
  assert.equal(await autoProvisionUsernameIsFree("bykey001"), true);
  const questionCount = (sql.match(/\?/g) || []).length;
  assert.equal(params.length, questionCount);
  assert.equal(params.length, 38);
  const expected = [
    hashes.apiHubAccountHash, hashes.g1AccountHash, hashes.kangarooAccountHash, hashes.one19AccountHash,
    hashes.supperAccountHash, hashes.tmdAccountHash, hashes.nonoapiAccountHash, hashes.bykeyAccountHash,
    hashes.hotkeyAccountHash, hashes.oaiAccountHash, hashes.gateway8088AccountHash, hashes.xlinkAccountHash, hashes.lk999AccountHash,
  ].map(hash => hash("bykey001"));
  assert.deepEqual(params.slice(0, 13), expected);
  assert.deepEqual(params.slice(13, 26), expected);
  assert.deepEqual(params.slice(26), [
    hashes.g1AccountHash, hashes.apiHubAccountHash, hashes.kangarooAccountHash, hashes.supperAccountHash,
    hashes.tmdAccountHash, hashes.nonoapiAccountHash, hashes.bykeyAccountHash,
    hashes.hotkeyAccountHash, hashes.oaiAccountHash, hashes.gateway8088AccountHash, hashes.xlinkAccountHash, hashes.lk999AccountHash,
  ].map(hash => hash("bykey001")));
  for (const table of [
    "inventory_auto_provision_jobs", "inventory_apihub_auto_provision_jobs",
    "inventory_kangaroo_auto_provision_jobs", "inventory_supper_auto_provision_jobs",
    "inventory_tmd_auto_provision_jobs", "inventory_nonoapi_auto_provision_jobs",
    "inventory_bykey_auto_provision_jobs", "inventory_hotkey_auto_provision_jobs",
    "inventory_oai_auto_provision_jobs", "inventory_8088_auto_provision_jobs",
    "inventory_xlink_auto_provision_jobs", "inventory_lk999_auto_provision_jobs",
  ]) assert.match(sql, new RegExp(table));
});

test("reports a collision when any provider seat, binding or pending job matches", async t => {
  t.mock.method(mysql, "getDatabase", () => ({
    prepare() {
      return { async get() { return { found: 1 }; } };
    },
  }));
  assert.equal(await autoProvisionUsernameIsFree("bykey001"), false);
});

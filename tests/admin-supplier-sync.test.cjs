"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { saveStation } = require("../lib/db.ts");
const { bindVerifiedAccount } = require("../lib/station-bindings.ts");
const { getBindingSnapshots, getSnapshots } = require("../lib/external-snapshots.ts");
const {
  saveSupplierCredentials, clearSupplierCredentials, getSupplierCredentialsSummary,
  getSavedSupplierCredentials,
} = require("../lib/admin-supplier-credentials.ts");
const { saveAdminSupplierSnapshot, getAdminSupplierSnapshot } = require("../lib/admin-supplier-snapshots.ts");
const {
  syncSupplierSnapshots, planOne19BindingSnapshots, planG1BindingSnapshots, SUPPLIER_SYNC_INTERVAL_MS,
} = require("../lib/supplier-sync-worker.ts");
const { getBykeyPersonUsage } = require("../lib/bykey-usage.ts");
const bykey = require("../lib/bykey.ts");
const one19 = require("../lib/one19.ts");
const adminAccess = require("../lib/admin-access.ts");
const yesSettings = require("../lib/yescaptcha-settings.ts");
const { queryBykeyAction } = require("../app/admin/bykey/actions.ts");

const at = "2026-12-22T05:00:00.000Z";
const bykeyResult = {
  username: "fixture_supplier", totalUsd: "13.1236", settledUsd: "2.5000", unsettledUsd: "10.6236",
  entryCount: 3, products: ["antigravity"], fetchedAt: at,
};
const bykeyUsageResult = {
  product: "antigravity", from: "2026-11-23", to: "2026-12-22",
  total: { accounts: 380, requests: 1807806, tokens: 138395038289, usd: "161860.550665925", cny: "0" },
  uncertainTokens: true, personRows: 2, fetchedAt: "2026-12-22T05:00:00.000Z",
  people: [
    {
      username: "zzslx34", name: "zzslx34", team: "aiff01", uiRole: "user",
      accounts: 47, requests: 488624, tokens: 25533415538, usd: "42577.13460245", cny: "0", hasData: true,
    },
    {
      username: "aiff01", name: "aiff01", team: "aiff01", uiRole: "supplier",
      accounts: 0, requests: 0, tokens: 0, usd: "0", cny: "0", hasData: false,
    },
  ],
};
const one19Result = {
  username: "supplier@example.test", totalUsd: "12.5000", settledUsd: "3.0000", unsettledUsd: "9.5000",
  entryCount: 2, fetchedAt: at,
  children: [
    {
      username: "Alpha@Example.test", modelBillUsd: "12.5000", pricedPayableUsd: null, pendingCount: 1,
      prepaidUsd: "0.0000", settledUsd: "3.0000", unsettledUsd: "9.5000", entryCount: 2,
    },
    {
      username: "unbound@example.test", modelBillUsd: "1.0000", pricedPayableUsd: "1.0000", pendingCount: 0,
      prepaidUsd: "0.0000", settledUsd: "0.0000", unsettledUsd: "1.0000", entryCount: 1,
    },
  ],
};

let now, desk;
function stateRow(provider) {
  return db.prepare(`SELECT next_sync_ms AS nextSyncMs, leased_until AS leasedUntil
    FROM admin_supplier_sync_state WHERE provider=?`).get(provider);
}

async function station(name) {
  return saveStation({
    name, serviceTypes: ["coding"], modelTags: ["demo"], modelDescription: "", accountTags: [],
    requirementText: "", publicNote: "", internalNote: "", sortOrder: 1, collectionStatus: "collecting",
    publicationStatus: "published", quotes: [{ label: "标准", amount: "2", unitText: "千次" }],
  }, "fixture");
}

test.beforeEach(async t => {
  await resetDatabase();
  now = Date.parse("2026-12-22T05:00:00.000Z");
  t.mock.method(Date, "now", () => now);
  await db.exec(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at) VALUES
    ('alice', 'Alice', 'alice', 'test', 'test', 'now')`);
  desk = await station("号台一");
});

test("saved supplier credentials and snapshots are encrypted, validated and cleared", async () => {
  assert.deepEqual(await getSupplierCredentialsSummary("119"), { configured: false, usernameMasked: "", updatedAt: null });
  const saved = await saveSupplierCredentials("119", " supplier@example.test ", "fixture-pass-word");
  assert.equal(saved.configured, true);
  assert.equal(saved.usernameMasked, "s********t");
  assert.equal(JSON.stringify(saved).includes("supplier@example.test"), false);
  assert.deepEqual(await getSavedSupplierCredentials("119"), {
    username: "supplier@example.test", password: "fixture-pass-word",
  });

  const row = await db.prepare("SELECT * FROM admin_supplier_credentials WHERE provider='119'").get();
  for (const [column, value] of Object.entries(row)) {
    const text = (Buffer.isBuffer(value) ? value.toString("latin1") : String(value)).toLowerCase();
    assert.equal(text.includes("supplier@example.test"), false, column);
    assert.equal(text.includes("fixture-pass-word"), false, column);
  }
  for (const bad of [["", "x"], ["two words", "x"], ["ok", ""], ["ok", "line\nbreak"]]) {
    await assert.rejects(saveSupplierCredentials("bykey", ...bad));
  }
  assert.deepEqual(await getSavedSupplierCredentials("bykey"), null);

  await saveAdminSupplierSnapshot("119", one19Result);
  assert.deepEqual(await getAdminSupplierSnapshot("119"), one19Result);
  const snapshotRow = await db.prepare("SELECT * FROM admin_supplier_snapshots WHERE provider='119'").get();
  for (const [column, value] of Object.entries(snapshotRow)) {
    const text = (Buffer.isBuffer(value) ? value.toString("latin1") : String(value)).toLowerCase();
    assert.equal(text.includes("alpha@example.test"), false, column);
  }
  assert.equal(await getAdminSupplierSnapshot("bykey"), null);
  await saveAdminSupplierSnapshot("bykey", bykeyResult);
  assert.deepEqual(await getAdminSupplierSnapshot("bykey"), bykeyResult);

  await clearSupplierCredentials("119");
  assert.deepEqual(await getSupplierCredentialsSummary("119"), { configured: false, usernameMasked: "", updatedAt: null });
  assert.equal(await getSavedSupplierCredentials("119"), null);
});

test("119 sub-accounts refresh matching approved binding snapshots and newest member snapshot", () => {
  const hash = require("../lib/apihub-account.ts").one19AccountHash("alpha@example.test");
  const bindings = [
    { id: "old", memberId: "alice", stationId: "s1", accountHash: hash, reviewedAt: "2026-12-01T00:00:00.000Z", createdAt: "2026-12-01T00:00:00.000Z" },
    { id: "new", memberId: "alice", stationId: "s2", accountHash: hash, reviewedAt: "2026-12-10T00:00:00.000Z", createdAt: "2026-12-10T00:00:00.000Z" },
    { id: "other", memberId: "bob", stationId: "s1", accountHash: "x".repeat(64), reviewedAt: "2026-12-11T00:00:00.000Z", createdAt: "2026-12-11T00:00:00.000Z" },
  ];
  const planned = planOne19BindingSnapshots(one19Result.children, bindings, at);
  assert.deepEqual(planned.bindingSnapshots.map(item => [item.bindingId, item.memberId, item.summary.masked, item.summary.unsettledUsd]),
    [["new", "alice", "Al***st", "9.5000"], ["old", "alice", "Al***st", "9.5000"]]);
  assert.deepEqual(planned.memberSnapshots.map(item => [item.memberId, item.summary.unsettledUsd]), [["alice", "9.5000"]]);
});

test("G1 sub-accounts refresh matching approved binding snapshots and newest member snapshot", () => {
  const hash = require("../lib/apihub-account.ts").g1AccountHash("xgzzs013");
  const bindings = [
    { id: "old", memberId: "alice", stationId: "s1", accountHash: hash, reviewedAt: "2026-12-01T00:00:00.000Z", createdAt: "2026-12-01T00:00:00.000Z" },
    { id: "new", memberId: "alice", stationId: "s2", accountHash: hash, reviewedAt: "2026-12-10T00:00:00.000Z", createdAt: "2026-12-10T00:00:00.000Z" },
    { id: "other", memberId: "bob", stationId: "s1", accountHash: "x".repeat(64), reviewedAt: "2026-12-11T00:00:00.000Z", createdAt: "2026-12-11T00:00:00.000Z" },
  ];
  const planned = planG1BindingSnapshots([{ username: "XGZZS013", totalUsd: "12.3456" }], bindings, at);
  assert.deepEqual(planned.bindingSnapshots.map(item => [item.bindingId, item.memberId, item.summary.masked, item.summary.totalUsd, item.summary.fetchedAt]),
    [["new", "alice", "XG***13", "12.3456", at], ["old", "alice", "XG***13", "12.3456", at]]);
  assert.deepEqual(planned.memberSnapshots.map(item => [item.memberId, item.summary.totalUsd, item.summary.fetchedAt]),
    [["alice", "12.3456", at]]);
});

test("scheduled sync queries saved accounts, stores encrypted results, refreshes 119 bindings and respects interval", async t => {
  assert.equal(await syncSupplierSnapshots("119"), "unconfigured");
  assert.equal(Number((await stateRow("119")).nextSyncMs), now + 60_000);
  await clearSupplierCredentials("119");

  await bindVerifiedAccount("alice", desk.id, "Alpha@Example.test", "pass-alice", "119");
  await saveSupplierCredentials("119", "supplier@example.test", "fixture-pass-word");
  const read119 = t.mock.method(one19, "readOne19Finance", async () => one19Result);

  now += 60_000;
  assert.equal(await syncSupplierSnapshots("119"), "synced");
  assert.equal(read119.mock.callCount(), 1);
  assert.deepEqual(read119.mock.calls[0].arguments, ["supplier@example.test", "fixture-pass-word"]);
  assert.deepEqual(await getAdminSupplierSnapshot("119"), one19Result);
  const binding = await getBindingSnapshots("alice");
  assert.equal(binding.length, 1);
  assert.equal(binding[0].summary.provider, "119");
  assert.equal(binding[0].summary.unsettledUsd, "9.5000");
  const memberSnapshot = await getSnapshots("alice");
  assert.equal(memberSnapshot.length, 1);
  assert.equal(memberSnapshot[0].masked, "Al***st");
  assert.equal(Number((await stateRow("119")).nextSyncMs), now + SUPPLIER_SYNC_INTERVAL_MS);
  assert.equal(Number((await stateRow("119")).leasedUntil), 0);

  now += SUPPLIER_SYNC_INTERVAL_MS - 1;
  assert.equal(await syncSupplierSnapshots("119"), "idle");
  assert.equal(read119.mock.callCount(), 1);

  // A failed refresh keeps the previous encrypted result and retries after a minute.
  now += 1;
  read119.mock.mockImplementation(async () => { throw new one19.One19Error("unavailable"); });
  assert.equal(await syncSupplierSnapshots("119"), "deferred");
  assert.deepEqual(await getAdminSupplierSnapshot("119"), one19Result);
  assert.equal(Number((await stateRow("119")).nextSyncMs), now + 60_000);

  await saveSupplierCredentials("bykey", "fixture_supplier", "fixture-pass-word");
  const readBykey = t.mock.method(bykey, "readBykeyBills", async () => bykeyResult);
  const readBykeyUsage = t.mock.method(bykey, "readBykeyUsage", async () => bykeyUsageResult);
  assert.equal(await syncSupplierSnapshots("bykey"), "synced");
  assert.equal(readBykey.mock.callCount(), 1);
  assert.equal(readBykeyUsage.mock.callCount(), 1);
  assert.deepEqual(readBykeyUsage.mock.calls[0].arguments.slice(0, 2), ["fixture_supplier", "fixture-pass-word"]);
  assert.deepEqual(await getAdminSupplierSnapshot("bykey"), bykeyResult);
  const usageRows = await getBykeyPersonUsage();
  assert.deepEqual(usageRows.map(row => [row.username, row.usd, row.hasData, row.fromDate, row.toDate]), [
    ["zzslx34", "42577.13460245", true, "2026-11-23", "2026-12-22"],
    ["aiff01", "0", false, "2026-11-23", "2026-12-22"],
  ]);
  assert.equal(Number((await stateRow("bykey")).nextSyncMs), now + SUPPLIER_SYNC_INTERVAL_MS);

  // Usage failure is safe: the bills snapshot still updates, the previous usage snapshot stays,
  // and the provider is still considered synced.
  now += SUPPLIER_SYNC_INTERVAL_MS;
  const changedBills = { ...bykeyResult, totalUsd: "14.0000", fetchedAt: "2026-12-22T05:06:00.000Z" };
  readBykey.mock.mockImplementation(async () => changedBills);
  readBykeyUsage.mock.mockImplementation(async () => { throw new bykey.BykeyError("unavailable"); });
  assert.equal(await syncSupplierSnapshots("bykey"), "synced");
  assert.deepEqual(await getAdminSupplierSnapshot("bykey"), changedBills);
  assert.equal((await getBykeyPersonUsage()).length, 2);
  assert.equal((await getBykeyPersonUsage())[0].usd, "42577.13460245");

  // A partial/invalid usage payload is rejected without touching the stored snapshot.
  now += SUPPLIER_SYNC_INTERVAL_MS;
  readBykeyUsage.mock.mockImplementation(async () => ({ ...bykeyUsageResult, personRows: 3 }));
  assert.equal(await syncSupplierSnapshots("bykey"), "synced");
  assert.equal((await getBykeyPersonUsage()).length, 2);
  assert.equal((await getBykeyPersonUsage())[0].usd, "42577.13460245");
  assert.equal(Number((await stateRow("bykey")).leasedUntil), 0);
});

test("admin ByKey action saves credentials encrypted, queries with them when fields are empty, and clears", async t => {
  t.mock.method(adminAccess, "adminAccessRedirect", async () => null);
  t.mock.method(yesSettings, "getYesCaptchaConfig", async () => null);
  const read = t.mock.method(bykey, "readBykeyBills", async (name, pass, config) => {
    assert.equal(name, "fixture_supplier");
    assert.equal(pass, "fixture-pass-word");
    assert.equal(config, null);
    return bykeyResult;
  });
  const readUsage = t.mock.method(bykey, "readBykeyUsage", async (name, pass, config) => {
    assert.equal(name, "fixture_supplier");
    assert.equal(pass, "fixture-pass-word");
    assert.equal(config, null);
    return bykeyUsageResult;
  });

  const save = new FormData();
  save.set("action", "save");
  save.set("username", "fixture_supplier");
  save.set("password", "fixture-pass-word");
  const saved = await queryBykeyAction(save);
  assert.equal(saved.ok, true);
  assert.equal(saved.saved.configured, true);
  assert.equal(JSON.stringify(saved).includes("fixture-pass-word"), false);

  const query = new FormData();
  const result = await queryBykeyAction(query);
  assert.equal(result.ok, true);
  assert.deepEqual(result.result, bykeyResult);
  assert.equal(result.usage.personRows, 2);
  assert.equal(result.usage.people[0].usd, "42577.13460245");
  assert.equal(read.mock.callCount(), 1);
  assert.equal(readUsage.mock.callCount(), 1);
  assert.deepEqual(await getAdminSupplierSnapshot("bykey"), bykeyResult);
  const storedUsage = await getBykeyPersonUsage();
  assert.deepEqual(storedUsage.map(row => [row.username, row.usd]), [
    ["zzslx34", "42577.13460245"],
    ["aiff01", "0"],
  ]);

  // A usage failure still returns the bills result with a warning instead of failing the query.
  readUsage.mock.mockImplementation(async () => { throw new bykey.BykeyError("unavailable"); });
  const partial = await queryBykeyAction(query);
  assert.equal(partial.ok, true);
  assert.deepEqual(partial.result, bykeyResult);
  assert.equal(partial.usage, undefined);
  assert.ok(partial.warning);
  assert.equal((await getBykeyPersonUsage()).length, 2);

  const clear = new FormData();
  clear.set("action", "clear");
  const cleared = await queryBykeyAction(clear);
  assert.equal(cleared.ok, true);
  assert.equal(cleared.saved.configured, false);
  assert.equal(await getSavedSupplierCredentials("bykey"), null);
});

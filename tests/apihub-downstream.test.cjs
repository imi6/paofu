"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { ApiHubKnifeError, readApiHubDownstream } = require("../lib/apihub-knife.ts");
const { apiHubAccountHash } = require("../lib/apihub-account.ts");
const { planApiHubSnapshots, planApiHubBindingSnapshots, syncApiHubSnapshots, startApiHubSyncWorker, APAIHUB_SYNC_INTERVAL_MS } = require("../lib/apihub-sync-worker.ts");
const knife = require("../lib/apihub-knife.ts");
const credentials = require("../lib/admin-apihub-credentials.ts");
const snapshots = require("../lib/external-snapshots.ts");
const supplierStore = require("../lib/apihub-suppliers.ts");
const adminSnapshots = require("../lib/admin-supplier-snapshots.ts");
const mysql = require("../lib/mysql.ts");

const urls = {
  login: "https://apihub.nicoai.store/api/v1/auth/login",
  statements: "https://apihub.nicoai.store/api/v1/statements?settlement=downstream",
};
const adminUsername = "org_admin_fixture";
const adminPassword = "fixture-admin-password-only";
const token = "fixture.jwt.token-not-a-real-secret";
const fetchedAt = "2026-12-21T03:04:05.000Z";
const headers = { "Content-Type": "application/json; charset=utf-8" };
const json = (body, status = 200) => new Response(body, { status, headers });
const login = (role = "org_admin") => json(JSON.stringify({ token, user: { username: adminUsername, role } }));
const statement = body => json(typeof body === "string" ? body : JSON.stringify(body));
const api = (t, statementsBody, loginResponse = login()) => t.mock.fn(async url => (
  url === urls.login ? loginResponse : statementsBody
));

async function expectCode(promise, code) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof ApiHubKnifeError);
    assert.equal(error.code, code);
    assert.equal(error.message, "APIHub query failed");
    return true;
  });
}

function supplier(username, totalUsd, settledUsd, unsettledUsd, entryCount = 1) {
  return { username, totalUsd, settledUsd, unsettledUsd, entryCount };
}

function binding(id, memberId, account, reviewedAt, createdAt = reviewedAt, stationId = "desk") {
  return { id, memberId, stationId, accountHash: apiHubAccountHash(account), reviewedAt, createdAt };
}

// ---------------------------------------------------------------------------
// readApiHubDownstream: per-supplier parsing from the org_admin downstream statement
// ---------------------------------------------------------------------------

test("downstream statements return the overall summary and per-supplier balances without double counting", async t => {
  const fetch = api(t, statement({
    items: [
      {
        supplier_username: "supplier-a", knife_usd: 29.5933, knife_own_usd: 29.5933, settled_knife_usd: 0,
        settlement: "downstream", knife_rollup: true,
        subtree_contributors: [{ username: "supplier-a", knife_usd: 29.5933, is_self: true }],
      },
      {
        supplier_username: "supplier-b", knife_usd: 10.5, knife_own_usd: 4.25, settled_knife_usd: 2.0001,
        settlement: "downstream", knife_rollup: true,
      },
      { supplier_username: "supplier-a", knife_usd: 100, settled_knife_usd: 0, is_subtree_detail: true },
    ],
    suppliers: [
      { supplier_username: "supplier-a", knife_usd: 29.5933, settled_knife_usd: 0 },
      { supplier_username: "supplier-b", knife_usd: 10.5, settled_knife_usd: 2.0001 },
      { supplier_username: "supplier-c", knife_usd: 5.25, knife_own_usd: 0, settled_knife_usd: 1 },
      { supplier_username: "supplier-d", knife_usd: 0, knife_own_usd: 0, settled_knife_usd: 0 },
      { supplier_username: "supplier-e", knife_own_usd: 3.25 },
      { supplier_username: "bad name!", knife_usd: 9, settled_knife_usd: 0 },
    ],
    scope_role: "org_admin", settlement: "downstream",
  }));
  const at = new Date(fetchedAt);
  const result = await readApiHubDownstream(` ${adminUsername} `, adminPassword, fetch, () => at);

  assert.deepEqual(result.summary, {
    username: adminUsername, totalUsd: "40.0933", settledUsd: "2.0001",
    unsettledUsd: "38.0932", entryCount: 2, fetchedAt,
  });
  assert.deepEqual(result.perSupplier, [
    supplier("supplier-a", "29.5933", "0.0000", "29.5933"),
    supplier("supplier-b", "10.5000", "2.0001", "8.4999"),
    supplier("supplier-c", "5.2500", "1.0000", "4.2500"),
    supplier("supplier-e", "0.0000", "0.0000", "0.0000"),
  ]);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes(adminPassword), false);
  assert.equal(serialized.includes(token), false);
});

test("duplicate case variants merge exactly, keeping the first spelling and summing entry counts", async t => {
  const fetch = api(t, statement(
    '{"items":['
    + '{"supplier_username":"Supplier-A","knife_usd":0.1,"settled_knife_usd":0.05},'
    + '{"supplier_username":"supplier-a","knife_usd":0.2,"settled_knife_usd":0},'
    + '{"supplier_username":"supplier-b","knife_usd":999999999999.123456789012345678,"settled_knife_usd":0.00005}'
    + ']}',
  ));
  const result = await readApiHubDownstream(adminUsername, adminPassword, fetch, () => new Date(fetchedAt));
  assert.deepEqual(result.perSupplier, [
    supplier("Supplier-A", "0.3000", "0.0500", "0.2500", 2),
    supplier("supplier-b", "999999999999.1235", "0.0001", "999999999999.1234"),
  ]);
});

test("negative unsettled clamps to zero and null settled counts as zero", async t => {
  const fetch = api(t, statement({
    items: [
      { supplier_username: "supplier-x", knife_usd: 1.25, settled_knife_usd: 2.75 },
      { supplier_username: "supplier-y", knife_usd: 3, settled_knife_usd: null },
    ],
  }));
  const result = await readApiHubDownstream(adminUsername, adminPassword, fetch, () => new Date(fetchedAt));
  assert.deepEqual([result.summary.totalUsd, result.summary.settledUsd, result.summary.unsettledUsd, result.summary.entryCount],
    ["4.2500", "2.7500", "1.5000", 2]);
  assert.deepEqual(result.perSupplier, [
    supplier("supplier-x", "1.2500", "2.7500", "0.0000"),
    supplier("supplier-y", "3.0000", "0.0000", "3.0000"),
  ]);
});

test("empty or absent supplier lists produce a real zero without requests beyond login and statements", async t => {
  const fetch = api(t, statement({ items: [] }));
  const result = await readApiHubDownstream(adminUsername, adminPassword, fetch, () => new Date(fetchedAt));
  assert.deepEqual(result.perSupplier, []);
  assert.equal(result.summary.entryCount, 0);
  assert.equal(fetch.mock.callCount(), 2);
});

test("suppliers entries using the newer `username` field are included when absent from items", async t => {
  const fetch = api(t, statement({
    items: [{ supplier_username: "supplier-a", knife_usd: 4, settled_knife_usd: 1 }],
    suppliers: [
      { username: "supplier-a", knife_usd: 4, settled_knife_usd: 1 },
      { username: "supplier-f", knife_usd: 2.5, knife_own_usd: 2.5, settled_knife_usd: 0 },
      { username: "supplier-zero", knife_usd: 0, knife_own_usd: 0, settled_knife_usd: 0 },
    ],
  }));
  const result = await readApiHubDownstream(adminUsername, adminPassword, fetch, () => new Date(fetchedAt));
  assert.deepEqual(result.perSupplier, [
    supplier("supplier-a", "4.0000", "1.0000", "3.0000"),
    supplier("supplier-f", "2.5000", "0.0000", "2.5000"),
  ]);
});

test("malformed downstream rows and amounts fail closed without exposing upstream data", async t => {
  for (const payload of [
    { items: [], suppliers: {} },
    { items: [], suppliers: [null] },
    { items: [{ supplier_username: "supplier-a", knife_usd: "NaN" }] },
    { items: [{ supplier_username: "supplier-a", knife_usd: null }] },
    { items: [{ supplier_username: "supplier-a" }] },
    { items: [{ supplier_username: "supplier-a", knife_usd: 1, settled_knife_usd: "1.2.3" }] },
    { items: [{ supplier_username: "supplier-a", knife_usd: 1e40 }] },
    { items: [], suppliers: [{ supplier_username: "supplier-a", knife_usd: "bad" }] },
    { items: [], suppliers: [{ supplier_username: "supplier-a", knife_usd: 1, knife_own_usd: "-1.2.3" }] },
  ]) {
    const fetch = api(t, statement(payload));
    await expectCode(readApiHubDownstream(adminUsername, adminPassword, fetch), "invalidResponse");
  }
});

test("login and statement failures map to stable codes and never leak credentials, tokens or bodies", async t => {
  for (const status of [401, 403]) {
    const body = JSON.stringify({ detail: `denied ${adminPassword}` });
    const fetch = t.mock.fn(async () => json(body, status));
    await expectCode(readApiHubDownstream(adminUsername, adminPassword, fetch), "auth");
    assert.equal(fetch.mock.callCount(), 1);
  }
  const forbidden = t.mock.fn(async url => (
    url === urls.login ? login() : json(JSON.stringify({ detail: adminPassword }), 403)
  ));
  await expectCode(readApiHubDownstream(adminUsername, adminPassword, forbidden), "notSupplier");
  assert.equal(forbidden.mock.callCount(), 2);

  const network = t.mock.fn(async () => { throw Error(`socket closed ${adminPassword} ${token}`); });
  await expectCode(readApiHubDownstream(adminUsername, adminPassword, network), "unavailable");

  const serverError = t.mock.fn(async () => json(JSON.stringify({ error: adminPassword }), 503));
  await expectCode(readApiHubDownstream(adminUsername, adminPassword, serverError), "unavailable");

  const malformed = t.mock.fn(async () => json(JSON.stringify({ user: { role: "org_admin" } })));
  await expectCode(readApiHubDownstream(adminUsername, adminPassword, malformed), "invalidResponse");
  assert.equal(malformed.mock.callCount(), 1);

  const blocked = t.mock.fn();
  await expectCode(readApiHubDownstream(null, adminPassword, blocked), "invalidUsername");
  await expectCode(readApiHubDownstream(adminUsername, "", blocked), "invalidPassword");
  assert.equal(blocked.mock.callCount(), 0);
});

// ---------------------------------------------------------------------------
// planApiHubSnapshots: member mapping and conflict resolution
// ---------------------------------------------------------------------------

test("planner maps only the newest approved binding per member to a masked summary with one timestamp", () => {
  const bindings = [
    binding("b-1", "alice", "Supplier-A", "2026-12-20T00:00:00.000Z"),
    binding("b-2", "bob", "supplier-b", "2026-12-20T00:00:00.000Z"),
    binding("b-old", "carol", "supplier-c", "2026-12-19T00:00:00.000Z"),
    binding("b-new", "carol", "supplier-d", "2026-12-20T01:00:00.000Z"),
  ];
  const planned = planApiHubSnapshots([
    supplier("Supplier-A", "30.0000", "5.0000", "25.0000", 2),
    supplier("supplier-b", "12.0000", "0.0000", "12.0000"),
    supplier("supplier-c", "99.0000", "0.0000", "99.0000"),
    supplier("supplier-d", "7.7500", "2.2500", "5.5000"),
    supplier("supplier-unmapped", "50.0000", "0.0000", "50.0000"),
  ], bindings, fetchedAt);

  assert.deepEqual(planned, [
    {
      memberId: "alice",
      summary: { provider: "apihub", masked: "Su***-A", totalUsd: "30.0000", settledUsd: "5.0000", unsettledUsd: "25.0000", entryCount: 2, fetchedAt },
    },
    {
      memberId: "bob",
      summary: { provider: "apihub", masked: "su***-b", totalUsd: "12.0000", settledUsd: "0.0000", unsettledUsd: "12.0000", entryCount: 1, fetchedAt },
    },
    {
      memberId: "carol",
      summary: { provider: "apihub", masked: "su***-d", totalUsd: "7.7500", settledUsd: "2.2500", unsettledUsd: "5.5000", entryCount: 1, fetchedAt },
    },
  ]);
  const serialized = JSON.stringify(planned);
  for (const username of ["supplier-a", "supplier-b", "supplier-c", "supplier-d", "supplier-unmapped"]) {
    assert.equal(serialized.toLowerCase().includes(username), false, username);
  }
});

test("planner breaks ties by creation time then id, ignores null review times and skips invalid summaries", () => {
  const bindings = [
    binding("e-old", "erin", "supplier-e1", "2026-12-20T00:00:00.000Z", "2026-12-01T00:00:00.000Z"),
    binding("e-new", "erin", "supplier-e2", "2026-12-20T00:00:00.000Z", "2026-12-02T00:00:00.000Z"),
    binding("f-1", "frank", "supplier-f1", "2026-12-20T00:00:00.000Z", "2026-12-01T00:00:00.000Z"),
    binding("f-2", "frank", "supplier-f2", "2026-12-20T00:00:00.000Z", "2026-12-01T00:00:00.000Z"),
    binding("g-null", "grace", "supplier-g", null, "2026-12-30T00:00:00.000Z"),
    binding("g-reviewed", "grace", "abcd", "2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z"),
    binding("h-1", "heidi", "supplier-h", "2026-12-20T00:00:00.000Z"),
  ];
  const planned = planApiHubSnapshots([
    supplier("supplier-e1", "1.0000", "0.0000", "1.0000"),
    supplier("supplier-e2", "2.0000", "0.0000", "2.0000"),
    supplier("supplier-f1", "3.0000", "0.0000", "3.0000"),
    supplier("supplier-f2", "4.0000", "0.0000", "4.0000"),
    supplier("supplier-g", "5.0000", "0.0000", "5.0000"),
    supplier("abcd", "6.0000", "0.0000", "6.0000"),
    supplier("supplier-h", "bad", "0.0000", "0.0000"),
  ], bindings, fetchedAt);

  assert.deepEqual(planned.map(item => [item.memberId, item.summary.masked, item.summary.totalUsd]), [
    ["erin", "su***e2", "2.0000"],
    ["frank", "su***f2", "4.0000"],
    ["grace", "***", "6.0000"],
  ]);
});

test("planner ignores suppliers without a matching binding and tolerates malformed rows", () => {
  assert.deepEqual(planApiHubSnapshots([supplier("supplier-z", "1.0000", "0.0000", "1.0000")], [], fetchedAt), []);
  assert.deepEqual(planApiHubSnapshots([{ username: null, totalUsd: "1.0000" }], [], fetchedAt), []);
});

test("binding planner stores one summary per approved binding, including older accounts of the same member", () => {
  const bindings = [
    binding("b-old", "carol", "supplier-c", "2026-12-19T00:00:00.000Z", undefined, "desk-old"),
    binding("b-new", "carol", "supplier-d", "2026-12-20T01:00:00.000Z", undefined, "desk-new"),
    binding("b-alice", "alice", "Supplier-A", "2026-12-20T00:00:00.000Z", undefined, "desk-a"),
  ];
  const planned = planApiHubBindingSnapshots([
    supplier("supplier-c", "99.0000", "0.0000", "99.0000"),
    supplier("supplier-d", "7.7500", "2.2500", "5.5000"),
    supplier("Supplier-A", "30.0000", "5.0000", "25.0000", 2),
    supplier("supplier-unmapped", "50.0000", "0.0000", "50.0000"),
  ], bindings, fetchedAt);
  assert.deepEqual(planned, [
    {
      bindingId: "b-alice", memberId: "alice", stationId: "desk-a",
      summary: { provider: "apihub", masked: "Su***-A", totalUsd: "30.0000", settledUsd: "5.0000", unsettledUsd: "25.0000", entryCount: 2, fetchedAt },
    },
    {
      bindingId: "b-new", memberId: "carol", stationId: "desk-new",
      summary: { provider: "apihub", masked: "su***-d", totalUsd: "7.7500", settledUsd: "2.2500", unsettledUsd: "5.5000", entryCount: 1, fetchedAt },
    },
    {
      bindingId: "b-old", memberId: "carol", stationId: "desk-old",
      summary: { provider: "apihub", masked: "su***-c", totalUsd: "99.0000", settledUsd: "0.0000", unsettledUsd: "99.0000", entryCount: 1, fetchedAt },
    },
  ]);
  assert.deepEqual(planApiHubBindingSnapshots([{ username: null, totalUsd: "1.0000" }], bindings, fetchedAt), []);
  assert.deepEqual(planApiHubBindingSnapshots([supplier("supplier-z", "1.0000", "0.0000", "1.0000")], bindings, fetchedAt), []);
  assert.deepEqual(planApiHubBindingSnapshots([
    supplier("supplier-h", "bad", "0.0000", "0.0000"),
  ], [binding("h-1", "heidi", "supplier-h", "2026-12-20T00:00:00.000Z")], fetchedAt), []);
});

// ---------------------------------------------------------------------------
// Worker orchestration against an in-memory sqlite schema and mocked collaborators
// ---------------------------------------------------------------------------

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE apihub_sync_state (
      id INTEGER NOT NULL PRIMARY KEY,
      next_sync_ms INTEGER NOT NULL DEFAULT 0,
      leased_until INTEGER NOT NULL DEFAULT 0,
      CHECK (id = 1)
    );
    CREATE TABLE station_bindings (
      id TEXT PRIMARY KEY, member_id TEXT NOT NULL, station_id TEXT NOT NULL,
      account_hash TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, reviewed_at TEXT
    );
  `);
  t.mock.method(mysql, "getDatabase", () => ({
    prepare(sql) {
      const stmt = db.prepare(sql.replace("INSERT IGNORE INTO", "INSERT OR IGNORE INTO"));
      return {
        all: async (...params) => stmt.all(...params),
        get: async (...params) => stmt.get(...params),
        run: async (...params) => stmt.run(...params),
      };
    },
  }));
  const insert = db.prepare(`INSERT INTO station_bindings
    (id, member_id, station_id, account_hash, status, created_at, reviewed_at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const addBinding = ({ id, memberId, account, stationId = "desk", status = "approved",
    reviewedAt = "2026-12-20T00:00:00.000Z", createdAt = reviewedAt ?? "2026-12-20T00:00:00.000Z" }) => {
    insert.run(id, memberId, stationId, apiHubAccountHash(account), status, createdAt, reviewedAt);
  };
  const state = () => {
    const row = db.prepare("SELECT next_sync_ms AS nextSyncMs, leased_until AS leasedUntil FROM apihub_sync_state WHERE id=1").get();
    return row && { next_sync_ms: row.nextSyncMs, leased_until: row.leasedUntil };
  };
  const saved = [];
  const savedBindings = [];
  const savedSuppliers = [];
  const savedCredentials = t.mock.method(credentials, "getSavedApiHubCredentials", async () => (
    { username: adminUsername, password: adminPassword }
  ));
  const save = t.mock.method(snapshots, "saveSnapshot", async (memberId, summary) => {
    saved.push({ memberId, summary });
  });
  const saveBinding = t.mock.method(snapshots, "saveBindingSnapshot", async (bindingId, memberId, stationId, summary) => {
    savedBindings.push({ bindingId, memberId, stationId, summary });
  });
  const saveSuppliers = t.mock.method(supplierStore, "saveApiHubSuppliers", async (list, fetchedAt) => {
    savedSuppliers.push({ list, fetchedAt });
    return list.length;
  });
  const savedSummaries = [];
  const saveAdminSnapshot = t.mock.method(adminSnapshots, "saveAdminSupplierSnapshot", async (provider, summary) => {
    savedSummaries.push({ provider, summary });
  });
  const warn = t.mock.method(console, "warn", () => {});
  const warnText = () => warn.mock.calls.map(call => call.arguments.map(String).join(" ")).join("\n");
  return { db, addBinding, state, saved, savedBindings, savedSuppliers, savedSummaries, savedCredentials, save, saveBinding, saveSuppliers, saveAdminSnapshot, warn, warnText };
}

function readMock(t, perSupplier, error) {
  return t.mock.method(knife, "readApiHubDownstream", async () => {
    if (error) throw error;
    return {
      summary: { username: adminUsername, totalUsd: "0.0000", settledUsd: "0.0000", unsettledUsd: "0.0000", entryCount: 0, fetchedAt },
      perSupplier: typeof perSupplier === "function" ? perSupplier() : perSupplier,
    };
  });
}

test("worker syncs due rows only, skips excluded bindings, and schedules the next run five minutes later", async t => {
  const { addBinding, state, saved, savedSuppliers, save } = fixture(t);
  let now = Date.parse("2026-12-21T03:00:00.000Z");
  t.mock.method(Date, "now", () => now);
  addBinding({ id: "b-1", memberId: "alice", account: "supplier-a" });
  addBinding({ id: "b-2", memberId: "bob", account: "supplier-b", stationId: "__member_bykey__" });
  addBinding({ id: "b-3", memberId: "carol", account: "supplier-c", status: "pending", reviewedAt: null });
  addBinding({ id: "b-4", memberId: "dave", account: "supplier-d", status: "rejected" });
  addBinding({ id: "b-5", memberId: "erin", account: "supplier-e", stationId: "desk-2" });
  const read = readMock(t, [
    supplier("supplier-a", "30.0000", "5.0000", "25.0000", 2),
    supplier("supplier-b", "12.0000", "0.0000", "12.0000"),
    supplier("supplier-c", "1.0000", "0.0000", "1.0000"),
    supplier("supplier-d", "2.0000", "0.0000", "2.0000"),
    supplier("supplier-e", "3.0000", "0.0000", "3.0000"),
    supplier("supplier-z", "99.0000", "0.0000", "99.0000"),
  ]);

  assert.equal(await syncApiHubSnapshots(), "synced");
  assert.equal(read.mock.callCount(), 1);
  assert.deepEqual(read.mock.calls[0].arguments.slice(0, 2), [adminUsername, adminPassword]);
  assert.equal(read.mock.calls[0].arguments.length, 5);
  assert.equal(typeof read.mock.calls[0].arguments[4].read, "function");
  assert.equal(typeof read.mock.calls[0].arguments[4].write, "function");
  assert.deepEqual(saved, [
    {
      memberId: "alice",
      summary: { provider: "apihub", masked: "su***-a", totalUsd: "30.0000", settledUsd: "5.0000", unsettledUsd: "25.0000", entryCount: 2, fetchedAt },
    },
    {
      memberId: "erin",
      summary: { provider: "apihub", masked: "su***-e", totalUsd: "3.0000", settledUsd: "0.0000", unsettledUsd: "3.0000", entryCount: 1, fetchedAt },
    },
  ]);
  assert.equal(save.mock.callCount(), 2);
  assert.equal(savedSuppliers.length, 1);
  assert.deepEqual(savedSuppliers[0].list.map(item => item.username).sort(),
    ["supplier-a", "supplier-b", "supplier-c", "supplier-d", "supplier-e", "supplier-z"]);
  assert.equal(savedSuppliers[0].fetchedAt, fetchedAt);
  assert.deepEqual(state(), { next_sync_ms: now + APAIHUB_SYNC_INTERVAL_MS, leased_until: 0 });

  const between = now + APAIHUB_SYNC_INTERVAL_MS - 1;
  now = between;
  assert.equal(await syncApiHubSnapshots(), "idle");
  assert.equal(read.mock.callCount(), 1);
  assert.deepEqual(state(), { next_sync_ms: between + 1, leased_until: 0 });

  now += 1;
  assert.equal(await syncApiHubSnapshots(), "synced");
  assert.equal(read.mock.callCount(), 2);
  assert.equal(saved.length, 4);
  assert.deepEqual(state(), { next_sync_ms: now + APAIHUB_SYNC_INTERVAL_MS, leased_until: 0 });
});

test("worker retries sixty seconds after an upstream failure and logs only a generic warning", async t => {
  const { addBinding, state, saved, warn, warnText } = fixture(t);
  let now = Date.parse("2026-12-21T03:00:00.000Z");
  t.mock.method(Date, "now", () => now);
  addBinding({ id: "b-1", memberId: "alice", account: "supplier-a" });

  const leaky = new ApiHubKnifeError("auth");
  const fails = t.mock.method(knife, "readApiHubDownstream", async () => { throw leaky; });
  assert.equal(await syncApiHubSnapshots(), "deferred");
  assert.equal(fails.mock.callCount(), 1);
  assert.equal(saved.length, 0);
  assert.deepEqual(state(), { next_sync_ms: now + 60_000, leased_until: 0 });
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(warnText(), "APIHub sync deferred");
  for (const secret of [adminUsername, adminPassword, token, "supplier-a"]) {
    assert.equal(warnText().includes(secret), false);
  }

  now += 59_999;
  assert.equal(await syncApiHubSnapshots(), "idle");
  assert.equal(fails.mock.callCount(), 1);
  now += 1;
  fails.mock.mockImplementation(async () => ({
    summary: { username: adminUsername, totalUsd: "0.0000", settledUsd: "0.0000", unsettledUsd: "0.0000", entryCount: 0, fetchedAt },
    perSupplier: [supplier("supplier-a", "10.0000", "0.0000", "10.0000")],
  }));
  assert.equal(await syncApiHubSnapshots(), "synced");
  assert.equal(saved.length, 1);
  assert.deepEqual(state(), { next_sync_ms: now + APAIHUB_SYNC_INTERVAL_MS, leased_until: 0 });
});

test("worker stays silent without saved credentials and retries within a minute", async t => {
  const { savedCredentials, state, warn } = fixture(t);
  let now = Date.parse("2026-12-21T03:00:00.000Z");
  t.mock.method(Date, "now", () => now);
  savedCredentials.mock.mockImplementation(async () => null);
  const read = readMock(t, []);
  assert.equal(await syncApiHubSnapshots(), "unconfigured");
  assert.equal(read.mock.callCount(), 0);
  assert.equal(warn.mock.callCount(), 0);
  assert.deepEqual(state(), { next_sync_ms: now + 60_000, leased_until: 0 });

  savedCredentials.mock.mockImplementation(async () => ({ username: adminUsername, password: adminPassword }));
  now += 60_000;
  assert.equal(await syncApiHubSnapshots(), "synced");
  assert.equal(read.mock.callCount(), 1);
});

test("worker treats credential read errors and rejected snapshots as deferred failures", async t => {
  const { addBinding, savedCredentials, save, warn, warnText, state } = fixture(t);
  let now = Date.parse("2026-12-21T03:00:00.000Z");
  t.mock.method(Date, "now", () => now);
  addBinding({ id: "b-1", memberId: "alice", account: "supplier-a" });
  addBinding({ id: "b-2", memberId: "bob", account: "supplier-b" });
  const read = readMock(t, [
    supplier("supplier-a", "1.0000", "0.0000", "1.0000"),
    supplier("supplier-b", "2.0000", "0.0000", "2.0000"),
  ]);

  savedCredentials.mock.mockImplementationOnce(async () => { throw Error(`vault ${adminPassword}`); });
  assert.equal(await syncApiHubSnapshots(), "deferred");
  assert.equal(read.mock.callCount(), 0);
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(warnText().includes(adminPassword), false);
  assert.deepEqual(state(), { next_sync_ms: now + 60_000, leased_until: 0 });

  now += 60_000;
  const attempts = [];
  save.mock.mockImplementation(async (memberId, summary) => {
    attempts.push({ memberId, summary });
    if (memberId === "bob") throw Error("database unavailable");
  });
  assert.equal(await syncApiHubSnapshots(), "deferred");
  assert.equal(save.mock.callCount(), 2);
  assert.deepEqual(attempts.map(item => item.memberId), ["alice", "bob"]);
  assert.equal(warn.mock.callCount(), 2);
  assert.equal(warnText().includes("database unavailable"), false);
  assert.deepEqual(state(), { next_sync_ms: now + 60_000, leased_until: 0 });
});

test("an in-flight lease blocks other workers and a stale holder cannot overwrite a newer schedule", async t => {
  const { addBinding, state, saved, save } = fixture(t);
  let now = Date.parse("2026-12-21T03:00:00.000Z");
  t.mock.method(Date, "now", () => now);
  addBinding({ id: "b-1", memberId: "alice", account: "supplier-a" });

  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  let calls = 0;
  const read = t.mock.method(knife, "readApiHubDownstream", () => {
    calls += 1;
    return (calls === 1 ? first : second).promise;
  });
  const payload = perSupplier => ({
    summary: { username: adminUsername, totalUsd: "0.0000", settledUsd: "0.0000", unsettledUsd: "0.0000", entryCount: 0, fetchedAt },
    perSupplier,
  });

  const slow = syncApiHubSnapshots();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(read.mock.callCount(), 1);
  assert.deepEqual(state(), { next_sync_ms: now + 120_000, leased_until: now + 120_000 });
  assert.equal(await syncApiHubSnapshots(), "idle");
  assert.equal(read.mock.callCount(), 1);

  now += 120_000;
  const takeover = syncApiHubSnapshots();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(read.mock.callCount(), 2);
  second.resolve(payload([supplier("supplier-a", "20.0000", "0.0000", "20.0000")]));
  assert.equal(await takeover, "synced");
  assert.equal(save.mock.callCount(), 1);
  assert.deepEqual(saved[0].summary.totalUsd, "20.0000");
  const scheduled = { next_sync_ms: now + APAIHUB_SYNC_INTERVAL_MS, leased_until: 0 };
  assert.deepEqual(state(), scheduled);

  first.resolve(payload([supplier("supplier-a", "10.0000", "0.0000", "10.0000")]));
  assert.equal(await slow, "synced");
  assert.deepEqual(state(), scheduled);
});

test("startApiHubSyncWorker registers one unref'd interval, skips overlapping ticks and syncs when due", async t => {
  const { addBinding, save, savedCredentials } = fixture(t);
  let now = Date.parse("2026-12-21T03:00:00.000Z");
  t.mock.method(Date, "now", () => now);
  addBinding({ id: "b-1", memberId: "alice", account: "supplier-a" });
  const shared = globalThis;
  delete shared.paofuApiHubSyncTimer;
  t.after(() => { delete shared.paofuApiHubSyncTimer; });
  t.mock.timers.enable({ apis: ["setInterval"] });

  const first = Promise.withResolvers();
  let calls = 0;
  const read = t.mock.method(knife, "readApiHubDownstream", async () => {
    calls += 1;
    if (calls === 1) await first.promise;
    return {
      summary: { username: adminUsername, totalUsd: "0.0000", settledUsd: "0.0000", unsettledUsd: "0.0000", entryCount: 0, fetchedAt },
      perSupplier: [supplier("supplier-a", "10.0000", "0.0000", "10.0000")],
    };
  });
  const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };

  startApiHubSyncWorker();
  const timer = shared.paofuApiHubSyncTimer;
  assert.ok(timer);
  assert.equal(typeof timer.unref, "function");
  await flush();
  assert.equal(read.mock.callCount(), 1);

  startApiHubSyncWorker();
  assert.equal(shared.paofuApiHubSyncTimer, timer);
  t.mock.timers.tick(5_000);
  await flush();
  assert.equal(read.mock.callCount(), 1, "busy tick must not re-enter");

  first.resolve();
  await flush();
  assert.equal(save.mock.callCount(), 1);
  t.mock.timers.tick(5_000);
  await flush();
  assert.equal(read.mock.callCount(), 1, "not due yet");

  now += APAIHUB_SYNC_INTERVAL_MS;
  t.mock.timers.tick(5_000);
  await flush();
  assert.equal(read.mock.callCount(), 2);
  assert.equal(save.mock.callCount(), 2);
  assert.equal(savedCredentials.mock.callCount(), 2);
});

"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { DataValidationError } = require("../lib/db.ts");
const g1 = require("../lib/g1.ts");
const { g1AccountHash } = require("../lib/apihub-account.ts");
const { open, seal } = require("../lib/field-vault.cjs");
const {
  claimSeat, getAdminInventory, listAvailableSeats, saveInventory,
} = require("../lib/inventory.ts");
const {
  clearSupplierCredentials, saveSupplierCredentials,
} = require("../lib/admin-supplier-credentials.ts");
const { provisionG1Station } = require("../lib/g1-auto-provision.ts");
const { completeG1ClaimSnapshot } = require("../lib/g1-claim-snapshot.ts");
const { getBindingSnapshots, getSnapshots } = require("../lib/external-snapshots.ts");

const supplierUsername = "fixture_g1_supplier";
const supplierPassword = "fixture-g1-password-only";
const defaultScope = { platforms: ["antigravity"], methods: ["oauth", "refresh_token", "file"], groups: [1, 5] };

test.beforeEach(async () => {
  await resetDatabase();
  await db.exec(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at) VALUES
    ('m1', 'Member One', 'm1', 'test', 'test', 'now'),
    ('m2', 'Member Two', 'm2', 'test', 'test', 'now')`);
});

async function station(id, autoProvision = { enabled: true, targetStock: 2 }) {
  const now = new Date().toISOString();
  await db.prepare(`
    INSERT INTO stations (id, name, service_types, model_tags, platform_tags, model_description, account_tags, requirement_text, public_note, internal_note, source_text, website_url, publication_status, collection_status, created_at, updated_at)
    VALUES (?, ?, '[]', '[]', '[]', '', '[]', '', '', '', '', '', 'published', 'paused', ?, ?)
  `).run(id, `Gemini-G1-${id}`, now, now);
  await saveInventory({ stationId: id, revision: 0, mode: "open", message: "", codes: "", autoProvision });
}

function fakeUpstream(t) {
  const state = {
    children: new Set(),
    calls: [],
    quota: { enabled: true, max: 0, count: 0, canCreate: true },
    scope: { blocked: false, scope: defaultScope },
    openError: null,
    createError: null,
  };
  const client = {
    async listChildren() {
      return {
        usernames: [...state.children],
        maxShareRatio: 1,
        quota: { ...state.quota },
      };
    },
    async readScope() { return state.scope; },
    async createChild(input) {
      if (state.createError) throw state.createError;
      state.calls.push(input);
      state.children.add(input.username);
      state.quota.count++;
      return { username: input.username };
    },
  };
  const open = t.mock.method(g1, "openG1ProvisionClient", async () => {
    if (state.openError) throw state.openError;
    return client;
  });
  return { state, open, client };
}

async function autoRow(stationId) {
  const row = await db.prepare(`SELECT next_run_ms AS nextRunMs, last_status AS lastStatus,
    last_error AS lastError, last_created_at AS lastCreatedAt
    FROM station_auto_provision WHERE station_id = ?`).get(stationId);
  return { ...row, nextRunMs: Number(row?.nextRunMs) };
}

async function makeDue(stationId) {
  await db.prepare("UPDATE station_auto_provision SET next_run_ms = 0 WHERE station_id = ?").run(stationId);
}

test("auto-provision settings share inventory revision validation and persistence", async () => {
  await station("g1", { enabled: true, targetStock: 2 });
  let row = (await getAdminInventory()).find(item => item.id === "g1");
  assert.deepEqual(row.autoProvision, {
    provider: "g1", enabled: true, targetStock: 2, usernamePrefix: "xgzzs", gasRate: 76, gcpRate: 34,
    status: "", error: "", lastRunAt: null, lastCreatedAt: null,
  });
  assert.equal(row.revision, 1);

  for (const autoProvision of [
    { enabled: true, targetStock: 0 },
    { enabled: true, targetStock: 501 },
    { enabled: true, targetStock: 1.5 },
    { enabled: false, targetStock: -1 },
    { enabled: "yes", targetStock: 1 },
    { enabled: true, targetStock: 1, usernamePrefix: "" },
    { enabled: true, targetStock: 1, usernamePrefix: "1abc" },
    { enabled: true, targetStock: 1, usernamePrefix: "a.b" },
    { enabled: true, targetStock: 1, usernamePrefix: "a".repeat(17) },
    { enabled: true, targetStock: 1, gasRate: 101 },
    { enabled: true, targetStock: 1, gcpRate: -1 },
    { enabled: true, targetStock: 1, gasRate: 50.5 },
  ]) {
    await assert.rejects(saveInventory({
      stationId: "g1", revision: 1, mode: "open", message: "", codes: "", autoProvision,
    }), DataValidationError);
  }
  row = (await getAdminInventory()).find(item => item.id === "g1");
  assert.equal(row.revision, 1);
  assert.equal(row.autoProvision.targetStock, 2);

  await saveInventory({
    stationId: "g1", revision: 1, mode: "paused", message: "", codes: "",
    autoProvision: { enabled: false, targetStock: 0 },
  });
  row = (await getAdminInventory()).find(item => item.id === "g1");
  assert.equal(row.revision, 2);
  assert.equal(row.autoProvision.enabled, false);
  assert.equal(row.autoProvision.targetStock, 0);
});

test("provisions G1 child accounts to target, stores encrypted credentials and links claims as G1", async t => {
  await station("g1", { enabled: true, targetStock: 2 });
  await saveSupplierCredentials("g1", supplierUsername, supplierPassword);
  const upstream = fakeUpstream(t);

  assert.equal(await provisionG1Station("g1"), "completed");
  assert.equal(upstream.state.calls.length, 2);
  for (const call of upstream.state.calls) {
    assert.deepEqual(call.scope, defaultScope);
    assert.equal(call.shareRatio, 1);
    assert.match(call.password, /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)[A-Za-z0-9]{12}$/);
  }
  assert.deepEqual(upstream.state.calls.map(call => call.username), ["xgzzs001", "xgzzs002"]);

  let row = (await getAdminInventory()).find(item => item.id === "g1");
  assert.equal(row.available, 2);
  assert.equal(row.autoProvision.enabled, false);
  assert.equal(row.autoProvision.targetStock, 2);
  assert.equal(row.autoProvision.status, "completed");
  assert.equal(row.autoProvision.error, "");
  assert.ok(row.autoProvision.lastRunAt);
  assert.ok(row.autoProvision.lastCreatedAt);

  const seats = await listAvailableSeats("g1");
  assert.deepEqual(seats.map(seat => [seat.username, seat.password]), [
    [upstream.state.calls[0].username, upstream.state.calls[0].password],
    [upstream.state.calls[1].username, upstream.state.calls[1].password],
  ]);
  const credentialRows = await db.prepare(`SELECT c.account_hash AS accountHash, c.credential_box AS box,
    c.seat_id AS seatId, c.station_id AS stationId FROM inventory_seat_credentials c`).all();
  assert.equal(credentialRows.length, 2);
  for (const credential of credentialRows) {
    const plain = open(credential.box, JSON.stringify([
      "inventory-seat-credential", String(credential.seatId), credential.stationId,
    ]));
    const saved = JSON.parse(plain.toString("utf8"));
    plain.fill(0);
    assert.equal(credential.accountHash, g1AccountHash(saved.username));
    const raw = credential.box.toString("latin1");
    assert.equal(raw.includes(saved.username), false);
    assert.equal(raw.includes(saved.password), false);
  }
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM inventory_auto_provision_jobs").get().then(r => Number(r.n)), 0);

  const receipt = await claimSeat("m1", "g1");
  assert.equal(receipt.credentials.username, seats[0].username);
  assert.equal(receipt.credentials.password, seats[0].password);
  const binding = await db.prepare(`SELECT account_hash AS accountHash, status FROM station_bindings
    WHERE member_id = 'm1' AND station_id = 'g1'`).get();
  assert.equal(binding.accountHash, g1AccountHash(seats[0].username));
  assert.equal(binding.status, "approved");

  // The batch finished, so claiming one account must not trigger automatic refill.
  await makeDue("g1");
  assert.equal(await provisionG1Station("g1"), "idle");
  assert.equal(upstream.state.calls.length, 2);
  row = (await getAdminInventory()).find(item => item.id === "g1");
  assert.equal(row.available, 1);
  assert.equal(row.autoProvision.enabled, false);

  // Explicitly enabling another batch tops up to the target and stops again.
  await saveInventory({
    stationId: "g1", revision: row.revision, mode: "open", message: "", codes: "",
    autoProvision: { enabled: true, targetStock: 2, usernamePrefix: "xgzzs" },
  });
  assert.equal(await provisionG1Station("g1"), "completed");
  assert.equal(upstream.state.calls.length, 3);
  assert.equal(upstream.state.calls[2].username, "xgzzs003");
  row = (await getAdminInventory()).find(item => item.id === "g1");
  assert.equal(row.available, 2);
  assert.equal(row.autoProvision.enabled, false);
  assert.equal(row.autoProvision.status, "completed");

  await makeDue("g1");
  assert.equal(await provisionG1Station("g1"), "idle");
  assert.equal(upstream.state.calls.length, 3);
});

function insertPendingJob(id, stationId, username, password, at) {
  const context = JSON.stringify(["inventory-auto-provision-job", id, stationId]);
  const box = seal(Buffer.from(JSON.stringify({ username, password }), "utf8"), context);
  return db.prepare(`INSERT INTO inventory_auto_provision_jobs
    (id, station_id, provider, username_hash, credential_box, status, created_at, updated_at)
    VALUES (?, ?, 'g1', ?, ?, 'pending', ?, ?)`)
    .run(id, stationId, g1AccountHash(username), box, at, at);
}

test("pending jobs that already exist upstream are finalized without duplicates", async t => {
  await station("g1", { enabled: true, targetStock: 1 });
  await saveSupplierCredentials("g1", supplierUsername, supplierPassword);
  const upstream = fakeUpstream(t);
  upstream.state.children.add("pfrecover01");
  await insertPendingJob("job-existing", "g1", "pfrecover01", "fixture-recovered-pass", new Date().toISOString());

  assert.equal(await provisionG1Station("g1"), "completed");
  assert.equal(upstream.state.calls.length, 0);
  assert.deepEqual((await listAvailableSeats("g1")).map(seat => [seat.username, seat.password]), [
    ["pfrecover01", "fixture-recovered-pass"],
  ]);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM inventory_auto_provision_jobs").get().then(r => Number(r.n)), 0);
});

test("pending jobs missing upstream are recreated with the staged password", async t => {
  await station("g1", { enabled: true, targetStock: 1 });
  await saveSupplierCredentials("g1", supplierUsername, supplierPassword);
  const upstream = fakeUpstream(t);
  await insertPendingJob("job-new", "g1", "pfresume02", "fixture-resumed-pass", new Date().toISOString());

  assert.equal(await provisionG1Station("g1"), "completed");
  assert.equal(upstream.state.calls.length, 1);
  assert.equal(upstream.state.calls[0].username, "pfresume02");
  assert.equal(upstream.state.calls[0].password, "fixture-resumed-pass");
  assert.deepEqual((await listAvailableSeats("g1")).map(seat => [seat.username, seat.password]), [
    ["pfresume02", "fixture-resumed-pass"],
  ]);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM inventory_auto_provision_jobs").get().then(r => Number(r.n)), 0);
});

test("quota, missing credentials, auth errors and blocked scopes stop safely with status", async t => {
  const upstream = fakeUpstream(t);
  await station("quota", { enabled: true, targetStock: 2 });
  await saveSupplierCredentials("g1", supplierUsername, supplierPassword);
  upstream.state.quota = { enabled: true, max: 1, count: 1, canCreate: true };
  assert.equal(await provisionG1Station("quota"), "quota");
  assert.equal(upstream.state.calls.length, 0);
  assert.equal((await autoRow("quota")).lastStatus, "quota");
  assert.equal((await getAdminInventory()).find(item => item.id === "quota").available, 0);

  await clearSupplierCredentials("g1");
  await station("missing", { enabled: true, targetStock: 1 });
  assert.equal(await provisionG1Station("missing"), "unconfigured");
  assert.equal((await autoRow("missing")).lastStatus, "unconfigured");

  await saveSupplierCredentials("g1", supplierUsername, supplierPassword);
  await station("auth", { enabled: true, targetStock: 1 });
  upstream.state.openError = new g1.G1Error("auth");
  assert.equal(await provisionG1Station("auth"), "error");
  const auth = await autoRow("auth");
  assert.equal(auth.lastStatus, "error");
  assert.equal(auth.lastError, "auth");
  assert.equal((await getAdminInventory()).find(item => item.id === "auth").available, 0);

  upstream.state.openError = null;
  upstream.state.quota = { enabled: true, max: 0, count: 0, canCreate: true };
  upstream.state.scope = { blocked: true, scope: null };
  await station("blocked", { enabled: true, targetStock: 1 });
  assert.equal(await provisionG1Station("blocked"), "error");
  const blockedRow = await autoRow("blocked");
  assert.equal(blockedRow.lastStatus, "error");
  assert.equal(blockedRow.lastError, "blocked");
  assert.equal(upstream.state.calls.length, 0);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM inventory_auto_provision_jobs WHERE station_id='blocked'").get().then(r => Number(r.n)), 0);
});

test("rejected child creation removes the staged job; above-target stock is never deleted", async t => {
  const upstream = fakeUpstream(t);
  await station("reject", { enabled: true, targetStock: 1 });
  await saveSupplierCredentials("g1", supplierUsername, supplierPassword);
  upstream.state.createError = new g1.G1Error("rejected");
  assert.equal(await provisionG1Station("reject"), "error");
  assert.equal((await autoRow("reject")).lastError, "rejected");
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM inventory_auto_provision_jobs WHERE station_id='reject'").get().then(r => Number(r.n)), 0);

  upstream.state.createError = null;
  await station("above", { enabled: true, targetStock: 2 });
  assert.equal(await provisionG1Station("above"), "completed");
  assert.equal(upstream.state.calls.length, 2);
  const current = (await getAdminInventory()).find(item => item.id === "above");
  await saveInventory({
    stationId: "above", revision: current.revision, mode: "open", message: "", codes: "",
    autoProvision: { enabled: true, targetStock: 1 },
  });
  await makeDue("above");
  assert.equal(await provisionG1Station("above"), "above_target");
  assert.equal((await getAdminInventory()).find(item => item.id === "above").available, 2);
  assert.equal(upstream.state.calls.length, 2);

  await saveInventory({
    stationId: "above", revision: current.revision + 1, mode: "open", message: "", codes: "",
    autoProvision: { enabled: false, targetStock: 1 },
  });
  await makeDue("above");
  assert.equal(await provisionG1Station("above"), "idle");
  assert.equal((await getAdminInventory()).find(item => item.id === "above").autoProvision.enabled, false);
  assert.equal(upstream.state.calls.length, 2);
});


test("auto-provision respects a custom prefix and continues after the highest upstream number", async t => {
  await station("prefix", { enabled: true, targetStock: 2, usernamePrefix: "abc" });
  await saveSupplierCredentials("g1", supplierUsername, supplierPassword);
  const upstream = fakeUpstream(t);
  upstream.state.children.add("abc001");
  upstream.state.children.add("abc007");
  assert.equal(await provisionG1Station("prefix"), "completed");
  assert.deepEqual(upstream.state.calls.map(call => call.username), ["abc008", "abc009"]);
  assert.equal((await getAdminInventory()).find(item => item.id === "prefix").autoProvision.usernamePrefix, "abc");
});

test("auto-provision only creates accounts while the station is open and keeps stock when paused", async t => {
  await station("modes", { enabled: true, targetStock: 2 });
  await saveSupplierCredentials("g1", supplierUsername, supplierPassword);
  const upstream = fakeUpstream(t);
  assert.equal(await provisionG1Station("modes"), "completed");
  assert.deepEqual(upstream.state.calls.map(call => call.username), ["xgzzs001", "xgzzs002"]);
  await claimSeat("m1", "modes");
  let current = (await getAdminInventory()).find(item => item.id === "modes");
  assert.equal(current.available, 1);

  await saveInventory({
    stationId: "modes", revision: current.revision, mode: "paused", message: "", codes: "",
    autoProvision: { enabled: true, targetStock: 2, usernamePrefix: "xgzzs" },
  });
  await makeDue("modes");
  assert.equal(await provisionG1Station("modes"), "paused");
  assert.equal(upstream.state.calls.length, 2);
  current = (await getAdminInventory()).find(item => item.id === "modes");
  assert.equal(current.available, 1);
  assert.equal(current.autoProvision.targetStock, 2);
  assert.equal(current.autoProvision.status, "paused");
  assert.equal((await autoRow("modes")).lastStatus, "paused");

  await saveInventory({
    stationId: "modes", revision: current.revision, mode: "open", message: "", codes: "",
    autoProvision: { enabled: true, targetStock: 2, usernamePrefix: "xgzzs" },
  });
  assert.equal(await provisionG1Station("modes"), "completed");
  assert.deepEqual(upstream.state.calls.map(call => call.username), ["xgzzs001", "xgzzs002", "xgzzs003"]);
  assert.equal((await getAdminInventory()).find(item => item.id === "modes").available, 2);
});

test("paused station finalizes an upstream-created pending child but never creates a new one", async t => {
  await saveSupplierCredentials("g1", supplierUsername, supplierPassword);
  await station("paused-pending", { enabled: true, targetStock: 2 });
  const current = (await getAdminInventory()).find(item => item.id === "paused-pending");
  await saveInventory({
    stationId: "paused-pending", revision: current.revision, mode: "paused", message: "", codes: "",
    autoProvision: { enabled: true, targetStock: 2 },
  });
  const upstream = fakeUpstream(t);
  upstream.state.children.add("xgzzs005");
  await insertPendingJob("job-a", "paused-pending", "xgzzs005", "fixture-existing-pass", "2026-01-01T00:00:00.000Z");
  await insertPendingJob("job-b", "paused-pending", "xgzzs006", "fixture-absent-pass", "2026-01-01T00:00:01.000Z");
  assert.equal(await provisionG1Station("paused-pending"), "paused");
  assert.equal(upstream.state.calls.length, 0);
  assert.deepEqual((await listAvailableSeats("paused-pending")).map(seat => [seat.username, seat.password]), [
    ["xgzzs005", "fixture-existing-pass"],
  ]);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM inventory_auto_provision_jobs WHERE station_id='paused-pending'").get().then(r => Number(r.n)), 0);
});


test("claiming an auto-provisioned G1 seat stores the G1 binding and balance snapshots", async t => {
  await station("snapshot", { enabled: true, targetStock: 1 });
  await saveSupplierCredentials("g1", supplierUsername, supplierPassword);
  const upstream = fakeUpstream(t);
  assert.equal(await provisionG1Station("snapshot"), "completed");
  const receipt = await claimSeat("m1", "snapshot");
  assert.equal(receipt.credentials.username, "xgzzs001");

  const read = t.mock.method(g1, "readG1Account", async (username, password) => {
    assert.equal(username, "xgzzs001");
    assert.equal(password, receipt.credentials.password);
    return {
      username,
      totalUsd: "12.5000",
      settledUsd: "10.0000",
      unsettledUsd: "2.5000",
      entryCount: 0,
      fetchedAt: "2026-12-24T01:02:03.000Z",
    };
  });
  assert.equal(await completeG1ClaimSnapshot("m1", "snapshot", receipt.credentials), true);
  assert.equal(read.mock.callCount(), 1);

  const bindings = await getBindingSnapshots("m1");
  assert.equal(bindings.length, 1);
  assert.equal(bindings[0].stationId, "snapshot");
  assert.deepEqual({ provider: bindings[0].summary.provider, totalUsd: bindings[0].summary.totalUsd,
    unsettledUsd: bindings[0].summary.unsettledUsd, masked: bindings[0].summary.masked },
  { provider: "g1", totalUsd: "12.5000", unsettledUsd: "2.5000", masked: "xg***01" });
  const snapshots = await getSnapshots("m1");
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].provider, "g1");
  assert.equal(snapshots[0].settledUsd, "10.0000");
});

test("G1 snapshot failure after claiming never throws or removes the binding", async t => {
  await station("snapshot-fail", { enabled: true, targetStock: 1 });
  await saveSupplierCredentials("g1", supplierUsername, supplierPassword);
  fakeUpstream(t);
  assert.equal(await provisionG1Station("snapshot-fail"), "completed");
  const receipt = await claimSeat("m1", "snapshot-fail");
  t.mock.method(g1, "readG1Account", async () => { throw new g1.G1Error("unavailable"); });
  assert.equal(await completeG1ClaimSnapshot("m1", "snapshot-fail", receipt.credentials), false);
  const binding = await db.prepare(`SELECT status FROM station_bindings
    WHERE member_id = 'm1' AND station_id = 'snapshot-fail'`).get();
  assert.equal(binding.status, "approved");
  assert.equal((await getBindingSnapshots("m1")).length, 0);
  assert.equal((await getSnapshots("m1")).length, 0);
});


test("large batches continue across runs and stop once the target count is reached", async t => {
  await station("batch7", { enabled: true, targetStock: 7 });
  await saveSupplierCredentials("g1", supplierUsername, supplierPassword);
  const upstream = fakeUpstream(t);
  assert.equal(await provisionG1Station("batch7"), "provisioned");
  assert.equal(upstream.state.calls.length, 5);
  let row = (await getAdminInventory()).find(item => item.id === "batch7");
  assert.equal(row.available, 5);
  assert.equal(row.autoProvision.enabled, true);
  assert.equal(row.autoProvision.status, "provisioned");

  await makeDue("batch7");
  assert.equal(await provisionG1Station("batch7"), "completed");
  assert.equal(upstream.state.calls.length, 7);
  row = (await getAdminInventory()).find(item => item.id === "batch7");
  assert.equal(row.available, 7);
  assert.equal(row.autoProvision.enabled, false);
  assert.equal(row.autoProvision.status, "completed");
  assert.deepEqual(upstream.state.calls.map(call => call.username),
    ["xgzzs001", "xgzzs002", "xgzzs003", "xgzzs004", "xgzzs005", "xgzzs006", "xgzzs007"]);

  await claimSeat("m1", "batch7");
  await makeDue("batch7");
  assert.equal(await provisionG1Station("batch7"), "idle");
  assert.equal(upstream.state.calls.length, 7);
});

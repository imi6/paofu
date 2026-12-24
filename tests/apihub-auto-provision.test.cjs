"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { DataValidationError } = require("../lib/db.ts");
const apihub = require("../lib/apihub-provision.ts");
const { apiHubAccountHash, g1AccountHash } = require("../lib/apihub-account.ts");
const { open, seal } = require("../lib/field-vault.cjs");
const {
  claimSeat, getAdminInventory, listAvailableSeats, saveInventory,
} = require("../lib/inventory.ts");
const { clearApiHubCredentials, saveApiHubCredentials } = require("../lib/admin-apihub-credentials.ts");
const { provisionApiHubStation } = require("../lib/apihub-auto-provision.ts");

const supplierUsername = "fixture_apihub_admin";
const supplierPassword = "fixture-apihub-password-only";

test.beforeEach(async () => {
  await resetDatabase();
  await db.exec(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at) VALUES
    ('m1', 'Member One', 'm1', 'test', 'test', 'now')`);
});

async function station(id, autoProvision = { provider: "apihub", enabled: true, targetStock: 2 }) {
  const now = new Date().toISOString();
  await db.prepare(`
    INSERT INTO stations (id, name, service_types, model_tags, platform_tags, model_description, account_tags, requirement_text, public_note, internal_note, source_text, website_url, publication_status, collection_status, created_at, updated_at)
    VALUES (?, ?, '[]', '[]', '[]', '', '[]', '', '', '', '', '', 'published', 'paused', ?, ?)
  `).run(id, `APIHub-${id}`, now, now);
  await saveInventory({
    stationId: id, revision: 0, mode: "open", message: "", codes: "",
    autoProvision: { provider: "apihub", ...autoProvision },
  });
}

function fakeUpstream(t) {
  const state = {
    users: new Set(),
    calls: [],
    openError: null,
    createError: null,
  };
  const client = {
    async listUsernames() { return [...state.users]; },
    async createSupplier(input) {
      if (state.createError) throw state.createError;
      state.calls.push(input);
      state.users.add(input.username);
      return { id: `id-${state.users.size}` };
    },
  };
  const mocked = t.mock.method(apihub, "openApiHubProvisionClient", async () => {
    if (state.openError) throw state.openError;
    return client;
  });
  return { state, mocked, client };
}

async function makeDue(stationId) {
  await db.prepare("UPDATE station_apihub_auto_provision SET next_run_ms = 0 WHERE station_id = ?").run(stationId);
}

async function autoRow(stationId) {
  const row = await db.prepare(`SELECT next_run_ms AS nextRunMs, last_status AS lastStatus,
    last_error AS lastError FROM station_apihub_auto_provision WHERE station_id = ?`).get(stationId);
  return { ...row, nextRunMs: Number(row?.nextRunMs) };
}

test("saves APIHub provisioning settings and provisions a single batch into APIHub stock", async t => {
  await station("api", { enabled: true, targetStock: 2 });
  let row = (await getAdminInventory()).find(item => item.id === "api");
  assert.equal(row.autoProvision.provider, "apihub");
  assert.equal(row.autoProvision.usernamePrefix, "apihub");
  assert.equal(Number(await db.prepare("SELECT COUNT(*) AS n FROM station_auto_provision WHERE station_id='api'").get().then(r => r.n)), 0);

  await saveApiHubCredentials(supplierUsername, supplierPassword);
  const upstream = fakeUpstream(t);
  assert.equal(await provisionApiHubStation("api"), "completed");
  assert.equal(upstream.state.calls.length, 2);
  assert.deepEqual(upstream.state.calls.map(call => call.username), ["apihub001", "apihub002"]);
  for (const call of upstream.state.calls) {
    assert.match(call.password, /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)[A-Za-z0-9]{12}$/);
  }

  row = (await getAdminInventory()).find(item => item.id === "api");
  assert.equal(row.available, 2);
  assert.equal(row.autoProvision.enabled, false);
  assert.equal(row.autoProvision.status, "completed");
  assert.ok(row.autoProvision.lastCreatedAt);

  const seats = await listAvailableSeats("api");
  assert.deepEqual(seats.map(seat => [seat.username, seat.password]), [
    [upstream.state.calls[0].username, upstream.state.calls[0].password],
    [upstream.state.calls[1].username, upstream.state.calls[1].password],
  ]);
  const credentials = await db.prepare(`SELECT account_hash AS accountHash, credential_box AS box,
    seat_id AS seatId, station_id AS stationId FROM inventory_seat_credentials`).all();
  for (const credential of credentials) {
    const plain = open(credential.box, JSON.stringify([
      "inventory-seat-credential", String(credential.seatId), credential.stationId,
    ]));
    const saved = JSON.parse(plain.toString("utf8"));
    plain.fill(0);
    assert.equal(credential.accountHash, apiHubAccountHash(saved.username));
  }

  const receipt = await claimSeat("m1", "api");
  const binding = await db.prepare(`SELECT account_hash AS accountHash, status FROM station_bindings
    WHERE member_id = 'm1' AND station_id = 'api'`).get();
  assert.equal(binding.accountHash, apiHubAccountHash(receipt.credentials.username));
  assert.equal(binding.status, "approved");

  await makeDue("api");
  assert.equal(await provisionApiHubStation("api"), "idle");
  assert.equal(upstream.state.calls.length, 2);
});

test("continues after the highest APIHub username and stops at the target", async t => {
  await station("api", { enabled: true, targetStock: 2, usernamePrefix: "abc" });
  await saveApiHubCredentials(supplierUsername, supplierPassword);
  const upstream = fakeUpstream(t);
  upstream.state.users.add("abc007");
  upstream.state.users.add("abc001");
  assert.equal(await provisionApiHubStation("api"), "completed");
  assert.deepEqual(upstream.state.calls.map(call => call.username), ["abc008", "abc009"]);
});

test("pauses while claims are closed, recovers pending jobs and reports missing credentials and upstream errors", async t => {
  await saveApiHubCredentials(supplierUsername, supplierPassword);
  await station("paused", { enabled: true, targetStock: 2 });
  const current = (await getAdminInventory()).find(item => item.id === "paused");
  await saveInventory({
    stationId: "paused", revision: current.revision, mode: "paused", message: "", codes: "",
    autoProvision: { provider: "apihub", enabled: true, targetStock: 2, usernamePrefix: "apihub" },
  });
  const upstream = fakeUpstream(t);
  const id = "job-existing";
  const box = seal(Buffer.from(JSON.stringify({ username: "apihub005", password: "fixture-existing-pass" }), "utf8"),
    JSON.stringify(["inventory-apihub-auto-provision-job", id, "paused"]));
  await db.prepare(`INSERT INTO inventory_apihub_auto_provision_jobs
    (id, station_id, username_hash, credential_box, status, created_at, updated_at)
    VALUES (?, 'paused', ?, ?, 'pending', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`)
    .run(id, apiHubAccountHash("apihub005"), box);
  upstream.state.users.add("apihub005");
  assert.equal(await provisionApiHubStation("paused"), "paused");
  assert.equal(upstream.state.calls.length, 0);
  assert.deepEqual((await listAvailableSeats("paused")).map(seat => [seat.username, seat.password]), [
    ["apihub005", "fixture-existing-pass"],
  ]);

  await station("missing", { enabled: true, targetStock: 1 });
  await clearApiHubCredentials();
  assert.equal(await provisionApiHubStation("missing"), "unconfigured");

  await saveApiHubCredentials(supplierUsername, supplierPassword);
  await station("denied", { enabled: true, targetStock: 1 });
  upstream.state.openError = new apihub.ApiHubProvisionError("forbidden");
  assert.equal(await provisionApiHubStation("denied"), "error");
  const denied = await autoRow("denied");
  assert.equal(denied.lastStatus, "error");
  assert.equal(denied.lastError, "forbidden");

  upstream.state.openError = null;
  await station("reject", { enabled: true, targetStock: 1 });
  upstream.state.createError = new apihub.ApiHubProvisionError("rejected");
  assert.equal(await provisionApiHubStation("reject"), "error");
  assert.equal((await autoRow("reject")).lastError, "rejected");
  assert.equal(Number(await db.prepare("SELECT COUNT(*) AS n FROM inventory_apihub_auto_provision_jobs WHERE station_id='reject'").get().then(r => r.n)), 0);
});

test("switching provisioning providers replaces the config and blocks while a staged job is pending", async t => {
  await station("switch", { enabled: true, targetStock: 1 });
  let current = (await getAdminInventory()).find(item => item.id === "switch");
  await saveInventory({
    stationId: "switch", revision: current.revision, mode: "open", message: "", codes: "",
    autoProvision: { provider: "g1", enabled: true, targetStock: 1, usernamePrefix: "xgzzs" },
  });
  assert.equal(Number(await db.prepare("SELECT COUNT(*) AS n FROM station_apihub_auto_provision WHERE station_id='switch'").get().then(r => r.n)), 0);
  current = (await getAdminInventory()).find(item => item.id === "switch");
  assert.equal(current.autoProvision.provider, "g1");

  const pending = seal(Buffer.from(JSON.stringify({ username: "xgzzs001", password: "fixture-staged-pass" }), "utf8"),
    JSON.stringify(["inventory-auto-provision-job", "job-g1", "switch"]));
  await db.prepare(`INSERT INTO inventory_auto_provision_jobs
    (id, station_id, provider, username_hash, credential_box, status, created_at, updated_at)
    VALUES ('job-g1', 'switch', 'g1', ?, ?, 'pending', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`)
    .run(g1AccountHash("xgzzs001"), pending);
  await assert.rejects(saveInventory({
    stationId: "switch", revision: current.revision, mode: "open", message: "", codes: "",
    autoProvision: { provider: "apihub", enabled: true, targetStock: 1, usernamePrefix: "apihub" },
  }), DataValidationError);
});

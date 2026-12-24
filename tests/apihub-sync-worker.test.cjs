"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { saveStation } = require("../lib/db.ts");
const { saveInventory, claimSeat } = require("../lib/inventory.ts");
const { bindVerifiedAccount } = require("../lib/station-bindings.ts");
const { saveApiHubCredentials, clearApiHubCredentials } = require("../lib/admin-apihub-credentials.ts");
const { getSnapshots, getBindingSnapshots } = require("../lib/external-snapshots.ts");
const { getApiHubSuppliers, saveApiHubSuppliers } = require("../lib/apihub-suppliers.ts");
const { getAdminSupplierSnapshot } = require("../lib/admin-supplier-snapshots.ts");
const { apiHubAccountHash } = require("../lib/apihub-account.ts");
const { memberBykeyStationId } = require("../lib/binding-types.ts");
const { seal } = require("../lib/field-vault.cjs");
const { syncApiHubSnapshots, APAIHUB_SYNC_INTERVAL_MS } = require("../lib/apihub-sync-worker.ts");

const adminUsername = "org_admin_fixture";
const adminPassword = "fixture-admin-password-only";
const token = "fixture.jwt.token-not-a-real-secret";
const start = Date.parse("2026-12-21T03:00:00.000Z");

let now, desk, desk2, fetchMock, loginStatus, items;

async function station(name) {
  return saveStation({
    name, serviceTypes: ["coding"], modelTags: ["demo"], modelDescription: "", accountTags: [],
    requirementText: "", publicNote: "", internalNote: "", sortOrder: 1, collectionStatus: "collecting",
    publicationStatus: "published", quotes: [{ label: "标准", amount: "2", unitText: "千次" }],
  }, "fixture");
}

function stateRow() {
  return db.prepare(`SELECT next_sync_ms AS nextSyncMs, leased_until AS leasedUntil
    FROM apihub_sync_state WHERE id=1`).get();
}

test.beforeEach(async t => {
  await resetDatabase();
  now = start;
  loginStatus = 200;
  items = [];
  t.mock.method(Date, "now", () => now);
  fetchMock = t.mock.method(globalThis, "fetch", async url => {
    if (String(url).endsWith("/auth/login")) {
      return loginStatus === 200
        ? Response.json({ token, user: { username: adminUsername, role: "org_admin" } })
        : new Response("denied", { status: loginStatus });
    }
    return Response.json({ items, suppliers: [] });
  });
  await db.exec(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at) VALUES
    ('alice', 'Alice', 'alice', 'test', 'test', 'now'),
    ('bob', 'Bob', 'bob', 'test', 'test', 'now'),
    ('carol', 'Carol', 'carol', 'test', 'test', 'now')`);
  desk = await station("号台一");
  desk2 = await station("号台二");
});

async function onlySnapshot(memberId) {
  const rows = await getSnapshots(memberId);
  assert.equal(rows.length, 1);
  return rows[0];
}

test("同步用已保存凭据拉取下游账单，按最新已批准绑定写入加密快照并隐藏明文账号", async () => {
  await saveApiHubCredentials(adminUsername, adminPassword);
  // 手动验证绑定
  await bindVerifiedAccount("alice", desk.id, "Supplier_Alpha", "pass-alice");
  // 领取账号自动创建的子账号绑定
  await saveInventory({ stationId: desk2.id, mode: "open", codes: "supplier_beta|pass-bob", message: "", revision: 0 });
  const claimed = await claimSeat("bob", desk2.id);
  assert.deepEqual(claimed.credentials, { username: "supplier_beta", password: "pass-bob" });
  // 同一会员有两个已批准账号时只同步最新绑定对应的账号
  await bindVerifiedAccount("carol", desk.id, "supplier-gamma", "pass-carol-old");
  await bindVerifiedAccount("carol", desk2.id, "supplier_carol", "pass-carol-new");
  await db.prepare("UPDATE station_bindings SET created_at=?, reviewed_at=? WHERE account_hash=?")
    .run("2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z", apiHubAccountHash("supplier-gamma"));
  await db.prepare("UPDATE station_bindings SET created_at=?, reviewed_at=? WHERE account_hash=?")
    .run("2026-12-10T00:00:00.000Z", "2026-12-10T00:00:00.000Z", apiHubAccountHash("supplier_carol"));
  // 会员自己的量序云绑定不参与 APIHub 账号映射，即使它是最新批准的绑定
  await db.prepare(`INSERT INTO station_bindings
    (id, member_id, station_id, station_name, account_hash, account_box, status, created_at, reviewed_at)
    VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, ?)`)
    .run("bykey-1", "bob", memberBykeyStationId, "量序云", apiHubAccountHash("supplier_bykey"),
      seal("supplier_bykey", "fixture"), "2026-12-20T00:00:00.000Z", "2026-12-20T00:00:00.000Z");

  items = [
    { supplier_username: "Supplier_Alpha", knife_usd: 30.5, knife_own_usd: 30.5, settled_knife_usd: 5.1234 },
    { supplier_username: "supplier_beta", knife_usd: 12.25, knife_own_usd: 12.25, settled_knife_usd: 0 },
    { supplier_username: "supplier-gamma", knife_usd: 100, knife_own_usd: 100, settled_knife_usd: 0 },
    { supplier_username: "supplier_carol", knife_usd: 7.75, knife_own_usd: 7.75, settled_knife_usd: 2.25 },
    { supplier_username: "supplier_unknown", knife_usd: 50, knife_own_usd: 50, settled_knife_usd: 0 },
  ];

  assert.equal(await syncApiHubSnapshots(), "synced");
  assert.equal(fetchMock.mock.callCount(), 2);

  const storedSummary = await getAdminSupplierSnapshot("apihub");
  assert.equal(storedSummary.username, adminUsername);
  assert.deepEqual(
    [storedSummary.totalUsd, storedSummary.settledUsd, storedSummary.unsettledUsd, storedSummary.entryCount],
    ["200.5000", "7.3734", "193.1266", 5],
  );
  const summaryRow = await db.prepare("SELECT * FROM admin_supplier_snapshots WHERE provider='apihub'").get();
  assert.ok(summaryRow);
  assert.equal(JSON.stringify(summaryRow).includes(adminUsername), false);

  const alice = await onlySnapshot("alice");
  assert.equal(alice.provider, "apihub");
  assert.equal(alice.masked, "Su***ha");
  assert.deepEqual([alice.totalUsd, alice.settledUsd, alice.unsettledUsd, alice.entryCount],
    ["30.5000", "5.1234", "25.3766", 1]);
  assert.match(alice.fetchedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  const bob = await onlySnapshot("bob");
  assert.deepEqual([bob.masked, bob.totalUsd, bob.settledUsd, bob.unsettledUsd, bob.entryCount],
    ["su***ta", "12.2500", "0.0000", "12.2500", 1]);
  assert.equal(bob.fetchedAt, alice.fetchedAt);
  const carol = await onlySnapshot("carol");
  assert.deepEqual([carol.masked, carol.totalUsd, carol.settledUsd, carol.unsettledUsd, carol.entryCount],
    ["su***ol", "7.7500", "2.2500", "5.5000", 1]);
  assert.equal(carol.fetchedAt, alice.fetchedAt);

  // 每个已批准绑定都保存自己的摘要，多号台会员的旧账号也可在账单页读取。
  const byStation = async member => (await getBindingSnapshots(member))
    .map(item => [item.stationId, item.summary.masked, item.summary.totalUsd, item.summary.unsettledUsd]);
  assert.deepEqual(await byStation("alice"), [[desk.id, "Su***ha", "30.5000", "25.3766"]]);
  assert.deepEqual(await byStation("bob"), [[desk2.id, "su***ta", "12.2500", "12.2500"]]);
  assert.deepEqual((await byStation("carol")).sort(), [
    [desk.id, "su***ma", "100.0000", "100.0000"],
    [desk2.id, "su***ol", "7.7500", "5.5000"],
  ].sort());

  // 总供应商返回的全部用户（包括未绑定本站的账号）都会加密保存。
  const directory = new Map((await getApiHubSuppliers()).map(item => [item.username, item]));
  assert.equal(directory.size, 5);
  assert.deepEqual(
    ["supplier_unknown", "Supplier_Alpha", "supplier_beta", "supplier-gamma", "supplier_carol"]
      .map(name => directory.get(name) && [directory.get(name).totalUsd, directory.get(name).settledUsd,
        directory.get(name).unsettledUsd, directory.get(name).entryCount]),
    [["50.0000", "0.0000", "50.0000", 1], ["30.5000", "5.1234", "25.3766", 1],
      ["12.2500", "0.0000", "12.2500", 1], ["100.0000", "0.0000", "100.0000", 1],
      ["7.7500", "2.2500", "5.5000", 1]],
  );

  const state = await stateRow();
  assert.equal(Number(state.nextSyncMs), now + APAIHUB_SYNC_INTERVAL_MS);
  assert.equal(Number(state.leasedUntil), 0);

  const stored = [
    ...await db.prepare("SELECT * FROM member_query_snapshots").all(),
    ...await db.prepare("SELECT * FROM station_binding_snapshots").all(),
    ...await db.prepare("SELECT * FROM apihub_suppliers").all(),
    ...await db.prepare("SELECT * FROM apihub_sync_state").all(),
  ];
  for (const row of stored) {
    for (const [column, value] of Object.entries(row)) {
      const text = (Buffer.isBuffer(value) ? value.toString("latin1") : String(value)).toLowerCase();
      for (const secret of [
        "supplier_alpha", "supplier_beta", "supplier-gamma", "supplier_carol", "supplier_bykey",
        "supplier_unknown", adminUsername, adminPassword, token,
      ]) {
        assert.equal(text.includes(secret), false, `${column} 包含明文 ${secret}`);
      }
    }
  }
});

test("五分钟到点才同步，失败一分钟后重试且保留上次快照，缺少凭据时静默跳过", async () => {
  await bindVerifiedAccount("alice", desk.id, "supplier-alpha", "pass-alice");
  items = [{ supplier_username: "supplier-alpha", knife_usd: 10, knife_own_usd: 10, settled_knife_usd: 0 }];

  assert.equal(await syncApiHubSnapshots(), "unconfigured");
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.deepEqual(await getSnapshots("alice"), []);
  assert.equal(Number((await stateRow()).nextSyncMs), now + 60_000);
  assert.equal(Number((await stateRow()).leasedUntil), 0);

  await saveApiHubCredentials(adminUsername, adminPassword);
  now += 60_000;
  assert.equal(await syncApiHubSnapshots(), "synced");
  assert.equal(fetchMock.mock.callCount(), 2);
  assert.equal((await onlySnapshot("alice")).totalUsd, "10.0000");
  assert.equal(Number((await stateRow()).nextSyncMs), now + APAIHUB_SYNC_INTERVAL_MS);

  now += APAIHUB_SYNC_INTERVAL_MS - 1;
  assert.equal(await syncApiHubSnapshots(), "idle");
  assert.equal(fetchMock.mock.callCount(), 2);
  now += 1;
  items = [{ supplier_username: "supplier-alpha", knife_usd: 11, knife_own_usd: 11, settled_knife_usd: 0 }];
  assert.equal(await syncApiHubSnapshots(), "synced");
  assert.equal(fetchMock.mock.callCount(), 4);
  assert.equal((await onlySnapshot("alice")).totalUsd, "11.0000");

  // 登录失败：进入一分钟重试，不改动快照
  now += APAIHUB_SYNC_INTERVAL_MS;
  loginStatus = 401;
  assert.equal(await syncApiHubSnapshots(), "deferred");
  assert.equal(fetchMock.mock.callCount(), 5);
  assert.equal((await onlySnapshot("alice")).totalUsd, "11.0000");
  assert.deepEqual(
    [Number((await stateRow()).nextSyncMs), Number((await stateRow()).leasedUntil)],
    [now + 60_000, 0],
  );
  now += 59_999;
  assert.equal(await syncApiHubSnapshots(), "idle");
  assert.equal(fetchMock.mock.callCount(), 5);
  now += 1;
  loginStatus = 200;
  items = [{ supplier_username: "supplier-alpha", knife_usd: 12, knife_own_usd: 12, settled_knife_usd: 2 }];
  assert.equal(await syncApiHubSnapshots(), "synced");
  assert.equal(fetchMock.mock.callCount(), 7);
  assert.deepEqual(
    [(await onlySnapshot("alice")).unsettledUsd, Number((await stateRow()).nextSyncMs)],
    ["10.0000", now + APAIHUB_SYNC_INTERVAL_MS],
  );

  await clearApiHubCredentials();
  now += APAIHUB_SYNC_INTERVAL_MS;
  assert.equal(await syncApiHubSnapshots(), "unconfigured");
  assert.equal(fetchMock.mock.callCount(), 7);
  assert.equal(Number((await stateRow()).nextSyncMs), now + 60_000);
});

test("上游请求进行中时租约阻止其他 worker 同步", async () => {
  await saveApiHubCredentials(adminUsername, adminPassword);
  await bindVerifiedAccount("alice", desk.id, "supplier-alpha", "pass-alice");
  const entered = Promise.withResolvers();
  const reply = Promise.withResolvers();
  let logins = 0;
  fetchMock.mock.mockImplementation(async url => {
    if (String(url).endsWith("/auth/login")) {
      logins += 1;
      entered.resolve();
      return reply.promise;
    }
    return Response.json({ items: [{ supplier_username: "supplier-alpha", knife_usd: 10, knife_own_usd: 10, settled_knife_usd: 0 }] });
  });

  const pending = syncApiHubSnapshots();
  await Promise.race([entered.promise, pending.then(() => assert.fail("未发起预期的上游请求"))]);
  const leased = await stateRow();
  assert.deepEqual([Number(leased.nextSyncMs), Number(leased.leasedUntil)], [now + 120_000, now + 120_000]);
  assert.deepEqual(await Promise.all([syncApiHubSnapshots(), syncApiHubSnapshots()]), ["idle", "idle"]);
  assert.equal(logins, 1);
  assert.deepEqual(await getSnapshots("alice"), []);

  reply.resolve(Response.json({ token, user: { username: adminUsername, role: "org_admin" } }));
  assert.equal(await pending, "synced");
  assert.equal((await onlySnapshot("alice")).totalUsd, "10.0000");
  const done = await stateRow();
  assert.deepEqual([Number(done.nextSyncMs), Number(done.leasedUntil)], [now + APAIHUB_SYNC_INTERVAL_MS, 0]);
});

test("供应商目录保存全部上游用户，后续同步移除消失账号，迟到或非法结果不覆盖", async () => {
  await saveApiHubCredentials(adminUsername, adminPassword);
  items = [
    { supplier_username: "supplier-a", knife_usd: 10, knife_own_usd: 10, settled_knife_usd: 1 },
    { supplier_username: "supplier-b", knife_usd: 20, knife_own_usd: 20, settled_knife_usd: 0 },
  ];
  assert.equal(await syncApiHubSnapshots(), "synced");
  assert.deepEqual((await getApiHubSuppliers()).map(item => item.username).sort(), ["supplier-a", "supplier-b"]);
  const newer = (await getApiHubSuppliers()).find(item => item.username === "supplier-a").fetchedAt;

  now += APAIHUB_SYNC_INTERVAL_MS;
  items = [{ supplier_username: "supplier-b", knife_usd: 21, knife_own_usd: 21, settled_knife_usd: 0 }];
  assert.equal(await syncApiHubSnapshots(), "synced");
  assert.deepEqual((await getApiHubSuppliers()).map(item => [item.username, item.totalUsd]), [["supplier-b", "21.0000"]]);

  const latest = (await getApiHubSuppliers())[0].fetchedAt;
  await saveApiHubSuppliers([
    { username: "supplier-old", totalUsd: "1.0000", settledUsd: "0.0000", unsettledUsd: "1.0000", entryCount: 1 },
  ], "2020-01-01T00:00:00.000Z");
  await assert.rejects(saveApiHubSuppliers([
    { username: "supplier-bad", totalUsd: "bad", settledUsd: "0.0000", unsettledUsd: "0.0000", entryCount: 1 },
  ], latest));
  assert.deepEqual((await getApiHubSuppliers()).map(item => [item.username, item.totalUsd]), [["supplier-b", "21.0000"]]);
  assert.ok(newer);
});

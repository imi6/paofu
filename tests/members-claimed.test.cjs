"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const mysql = require("../lib/mysql.ts");
const { seal } = require("../lib/field-vault.cjs");
const { apiHubAccountHash } = require("../lib/apihub-account.ts");
const { memberSeatSummary } = require("../app/admin/members/member-list.ts");
const { getAssignmentsForMembers, listClaimedSeats } = require("../lib/inventory.ts");
const { getBindingSnapshotsForMembers } = require("../lib/external-snapshots.ts");
const { getMemberSeatSettlementsForMembers } = require("../lib/seat-settlements.ts");

function translate(sql) {
  return sql.replace(/CAST\(([^()]+?)\s+AS\s+CHAR\)/gi, "CAST($1 AS TEXT)");
}

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE inventory_seats (
      id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, added_at TEXT NOT NULL,
      available_station_id TEXT, member_id TEXT, claimed_station_id TEXT, claimed_station_name TEXT, claimed_at TEXT
    );
    CREATE TABLE station_bindings (
      id TEXT PRIMARY KEY, member_id TEXT, station_id TEXT, station_name TEXT,
      account_hash TEXT, account_box BLOB, status TEXT
    );
    CREATE TABLE inventory_seat_credentials (
      seat_id INTEGER PRIMARY KEY, station_id TEXT, account_hash TEXT, credential_box BLOB
    );
    CREATE TABLE members (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE station_binding_snapshots (
      binding_id TEXT PRIMARY KEY, member_id TEXT, station_id TEXT, snapshot_box BLOB, fetched_at TEXT
    );
    CREATE TABLE member_seat_settlements (
      member_id TEXT, station_id TEXT, settled_usd TEXT, updated_at TEXT, PRIMARY KEY (member_id, station_id)
    );
  `);
  const fixRow = (row) => row ? Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key, value instanceof Uint8Array && !Buffer.isBuffer(value)
      ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : value])) : row;
  t.mock.method(mysql, "getDatabase", () => ({
    prepare(sql) {
      const stmt = db.prepare(translate(sql));
      return { async all(...args) { return stmt.all(...args).map(fixRow); } };
    },
  }));
  return db;
}

function addSnapshot(db, bindingId, memberId, stationId, summary) {
  const account = `${bindingId}-account`;
  const accountBox = seal(Buffer.from(account, "utf8"), JSON.stringify(["station-binding", bindingId, memberId, stationId]));
  db.prepare(`INSERT INTO station_bindings (id, member_id, station_id, station_name, account_hash, account_box, status)
    VALUES (?, ?, ?, ?, ?, ?, 'approved')`)
    .run(bindingId, memberId, stationId, stationId, apiHubAccountHash(account), accountBox);
  const snapshotBox = seal(JSON.stringify(summary),
    JSON.stringify(["station-binding-snapshot", bindingId, memberId, stationId]));
  db.prepare(`INSERT INTO station_binding_snapshots (binding_id, member_id, station_id, snapshot_box, fetched_at)
    VALUES (?, ?, ?, ?, ?)`).run(bindingId, memberId, stationId, snapshotBox, summary.fetchedAt);
}

test("已领个数与总价按席位匹配首个同号台快照，无快照显示为空值", () => {
  const seats = [{ stationId: "a" }, { stationId: "b" }, { stationId: "c" }];
  const snapshots = [
    { stationId: "a", summary: { totalUsd: "1.2345" } },
    { stationId: "a", summary: { totalUsd: "99.0000" } },
    { stationId: "b", summary: { totalUsd: "2.0000" } },
  ];
  assert.deepEqual(memberSeatSummary(seats, snapshots), { count: 3, totalUsd: "3.2345" });
  assert.deepEqual(memberSeatSummary(seats, []), { count: 3, totalUsd: null });
  assert.deepEqual(memberSeatSummary([], snapshots), { count: 0, totalUsd: null });
  assert.deepEqual(memberSeatSummary(seats, [{ stationId: "b", summary: { totalUsd: "0.0000" } }]),
    { count: 3, totalUsd: "0.0000" });
  assert.deepEqual(memberSeatSummary(
    [{ stationId: "big" }],
    [{ stationId: "big", summary: { totalUsd: "9007199254740993.1234" } }],
  ), { count: 1, totalUsd: "9007199254740993.1234" });
});

test("批量查询一次返回多个会员的席位、快照与已结算刀数", async (t) => {
  const db = fixture(t);
  db.exec(`
    INSERT INTO inventory_seats (code, added_at, member_id, claimed_station_id, claimed_station_name, claimed_at) VALUES
      ('S1', 'now', 'a', 'desk-a', 'Desk A', '2026-01-02T00:00:00Z'),
      ('S2', 'now', 'a', 'desk-b', 'Desk B', '2026-01-01T00:00:00Z'),
      ('S3', 'now', 'b', 'desk-a', 'Desk A', '2026-01-03T00:00:00Z'),
      ('S4', 'now', NULL, NULL, NULL, NULL)
  `);
  const summary = (totalUsd, fetchedAt) => ({
    provider: "apihub", masked: "ab***yz", totalUsd, settledUsd: "0.0000",
    unsettledUsd: totalUsd, entryCount: 1, fetchedAt,
  });
  addSnapshot(db, "bind-a1", "a", "desk-a", summary("10.5000", "2026-01-02T00:00:00Z"));
  addSnapshot(db, "bind-a2", "a", "desk-b", summary("20.2500", "2026-01-02T00:00:00Z"));
  addSnapshot(db, "bind-b1", "b", "desk-a", summary("5.0000", "2026-01-03T00:00:00Z"));
  db.exec(`INSERT INTO member_seat_settlements VALUES
    ('a', 'desk-a', '1.0000', '2026-01-02T00:00:00Z'), ('b', 'desk-a', '2.5000', '2026-01-03T00:00:00Z')`);

  const assignments = await getAssignmentsForMembers(["a", "b", "c", "a"]);
  assert.deepEqual(assignments.get("a")?.map((seat) => seat.code), ["S1", "S2"]);
  assert.deepEqual(assignments.get("b")?.map((seat) => seat.code), ["S3"]);
  assert.equal(assignments.has("c"), false);
  assert.equal("credentials" in (assignments.get("a")?.[0] ?? {}), false);
  assert.deepEqual(await getAssignmentsForMembers([]), new Map());

  const snapshots = await getBindingSnapshotsForMembers(["a", "b", "c"]);
  assert.deepEqual(snapshots.get("a")?.map((item) => [item.stationId, item.summary.totalUsd]),
    [["desk-a", "10.5000"], ["desk-b", "20.2500"]]);
  assert.deepEqual(snapshots.get("b")?.map((item) => item.summary.totalUsd), ["5.0000"]);

  const settlements = await getMemberSeatSettlementsForMembers(["a", "b", "c"]);
  assert.equal(settlements.get("a")?.get("desk-a")?.settledUsd, "1.0000");
  assert.equal(settlements.get("b")?.get("desk-a")?.settledUsd, "2.5000");
  assert.equal(settlements.has("c"), false);
  assert.deepEqual(await getMemberSeatSettlementsForMembers([]), new Map());

  const members = ["a", "b"];
  const totals = new Map(members.map((id) => [id,
    memberSeatSummary(assignments.get(id) ?? [], snapshots.get(id) ?? [])]));
  assert.deepEqual(totals.get("a"), { count: 2, totalUsd: "30.7500" });
  assert.deepEqual(totals.get("b"), { count: 1, totalUsd: "5.0000" });
  await assert.rejects(getAssignmentsForMembers(["bad id"]));
  await assert.rejects(getMemberSeatSettlementsForMembers(["bad id"]));
});

test("已领席位列表返回号台账号名，凭据缺失时回退到已通过绑定的账号", async (t) => {
  const db = fixture(t);
  db.exec(`INSERT INTO members (id, name) VALUES ('m1', 'Alice'), ('m2', 'Bob')`);
  db.exec(`INSERT INTO inventory_seats (id, code, added_at, member_id, claimed_station_id, claimed_station_name, claimed_at) VALUES
    (1, 'SEAT-1', 'now', 'm1', 'desk-a', 'Desk A', '2026-01-02T00:00:00Z'),
    (2, 'SEAT-2', 'now', 'm2', 'desk-b', 'Desk B', '2026-01-01T00:00:00Z'),
    (3, 'SEAT-3', 'now', 'm1', 'desk-c', 'Desk C', '2026-01-03T00:00:00Z')`);
  const credentialBox = seal(
    Buffer.from(JSON.stringify({ username: "acc-one", password: "pw" }), "utf8"),
    JSON.stringify(["inventory-seat-credential", "1", "desk-a"]),
  );
  db.prepare("INSERT INTO inventory_seat_credentials (seat_id, station_id, account_hash, credential_box) VALUES (?, ?, ?, ?)")
    .run(1, "desk-a", apiHubAccountHash("acc-one"), credentialBox);
  const accountBox = seal(
    Buffer.from("bound-two", "utf8"),
    JSON.stringify(["station-binding", "bind-2", "m2", "desk-b"]),
  );
  db.prepare(`INSERT INTO station_bindings (id, member_id, station_id, station_name, account_hash, account_box, status)
    VALUES (?, ?, ?, ?, ?, ?, 'approved')`)
    .run("bind-2", "m2", "desk-b", "Desk B", apiHubAccountHash("bound-two"), accountBox);

  const seats = await listClaimedSeats();
  assert.deepEqual(seats.map((seat) => [seat.code, seat.stationName, seat.memberName, seat.accountName]), [
    ["SEAT-3", "Desk C", "Alice", undefined],
    ["SEAT-1", "Desk A", "Alice", "acc-one"],
    ["SEAT-2", "Desk B", "Bob", "bound-two"],
  ]);
  const filtered = await listClaimedSeats("desk-a");
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].accountName, "acc-one");

  const assignments = await getAssignmentsForMembers(["m1", "m2"]);
  assert.deepEqual(assignments.get("m1")?.map((seat) => [seat.code, seat.accountName]), [
    ["SEAT-3", undefined],
    ["SEAT-1", "acc-one"],
  ]);
  assert.deepEqual(assignments.get("m2")?.map((seat) => [seat.code, seat.accountName]), [
    ["SEAT-2", "bound-two"],
  ]);
});

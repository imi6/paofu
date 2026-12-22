"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const mysql = require("../lib/mysql.ts");
const members = require("../lib/members.ts");
const { memberBykeyStationId } = require("../lib/binding-types.ts");
const { clearLegacyCredentialsAction, clearSnapshotsAction } = require("../app/me/privacy-actions.ts");

function fixture(t) {
  // Only identifiers are needed. No credentials, vault operations or external database.
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE members (id TEXT PRIMARY KEY);
    INSERT INTO members VALUES ('a'), ('b');
    CREATE TABLE station_bindings (
      id TEXT PRIMARY KEY, member_id TEXT REFERENCES members(id), station_id TEXT, status TEXT
    );
    CREATE TABLE station_binding_secrets (
      binding_id TEXT PRIMARY KEY REFERENCES station_bindings(id) ON DELETE RESTRICT
    );
    CREATE TABLE member_query_snapshots (member_id TEXT REFERENCES members(id), provider TEXT);
    INSERT INTO member_query_snapshots VALUES ('a','bykey'), ('a','apihub'), ('b','bykey');
  `);
  const insert = db.prepare("INSERT INTO station_bindings VALUES (?, ?, ?, ?)");
  for (const member of ["a", "b"]) {
    insert.run(`${member}-api`, member, "apihub", "approved");
    insert.run(`${member}-pending`, member, "other", "pending");
    insert.run(`${member}-old`, member, memberBykeyStationId, "approved");
    insert.run(`${member}-rejected`, member, memberBykeyStationId, "rejected");
  }
  db.exec("INSERT INTO station_binding_secrets SELECT id FROM station_bindings");
  db.exec(`CREATE TABLE station_binding_snapshots (
    binding_id TEXT PRIMARY KEY REFERENCES station_bindings(id) ON DELETE CASCADE,
    member_id TEXT REFERENCES members(id), station_id TEXT
  )`);
  db.exec("INSERT INTO station_binding_snapshots VALUES ('a-api','a','apihub'), ('b-api','b','apihub')");
  const database = t.mock.method(mysql, "getDatabase", () => ({
    prepare: sql => db.prepare(sql.replace(/ FOR UPDATE$/, "")),
    async transaction(work) {
      db.exec("BEGIN");
      try {
        const result = await work();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  }));
  const session = t.mock.method(members, "currentMember", async () => ({ id: "a" }));
  const refresh = t.mock.method(require("next/cache"), "revalidatePath", () => {});
  const bindings = () => db.prepare("SELECT * FROM station_bindings ORDER BY id").all();
  const secrets = () => db.prepare("SELECT binding_id FROM station_binding_secrets ORDER BY binding_id").all().map(row => row.binding_id);
  const snapshots = () => db.prepare("SELECT member_id FROM member_query_snapshots ORDER BY member_id").all().map(row => row.member_id);
  const bindingSnapshots = () => db.prepare("SELECT binding_id FROM station_binding_snapshots ORDER BY binding_id").all().map(row => row.binding_id);
  return { db, database, session, refresh, bindings, secrets, snapshots, bindingSnapshots };
}

test("both privacy actions reject signed-out and mismatched sessions before storage access", async t => {
  const { database, session, refresh } = fixture(t);
  for (const action of [clearLegacyCredentialsAction, clearSnapshotsAction]) {
    session.mock.mockImplementationOnce(async () => null);
    assert.deepEqual(await action("a"), { ok: false, reason: "session" });
    assert.deepEqual(await action("b"), { ok: false, reason: "session" });
  }
  assert.equal(database.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("credential cleanup clears only own secrets and reserved rows, keeping ordinary bindings and snapshots", async t => {
  const { bindings, secrets, snapshots, refresh } = fixture(t);
  const kept = bindings().filter(row => row.member_id !== "a" || row.station_id !== memberBykeyStationId);
  const otherSecrets = secrets().filter(id => id.startsWith("b-"));
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await clearLegacyCredentialsAction("a"), { ok: true });
    assert.deepEqual(bindings(), kept);
    assert.deepEqual(secrets(), otherSecrets);
    assert.deepEqual(snapshots(), ["a", "a", "b"]);
  }
  assert.ok(refresh.mock.calls.some(call => call.arguments[0] === "/me"));
});

test("snapshot cleanup removes only own summaries, not credentials or bindings", async t => {
  const { bindings, secrets, snapshots, bindingSnapshots, refresh } = fixture(t);
  const before = [bindings(), secrets()];
  assert.deepEqual(await clearSnapshotsAction("a"), { ok: true });
  assert.deepEqual(snapshots(), ["b"]);
  assert.deepEqual(bindingSnapshots(), ["b-api"]);
  assert.deepEqual([bindings(), secrets()], before);
  assert.ok(refresh.mock.calls.some(call => call.arguments[0] === "/me"));
});

test("a failed parent deletion rolls back child cleanup and returns no database details", async t => {
  const { db, secrets, refresh } = fixture(t);
  const before = secrets();
  db.exec(`CREATE TRIGGER fail_cleanup BEFORE DELETE ON station_bindings
    BEGIN SELECT RAISE(ABORT, 'internal fixture details'); END;`);
  assert.deepEqual(await clearLegacyCredentialsAction("a"), { ok: false, reason: "failed" });
  assert.deepEqual(secrets(), before);
  assert.equal(refresh.mock.callCount(), 0);
});

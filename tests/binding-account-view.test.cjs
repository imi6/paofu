require("./register.cjs");
// SQLite-backed checks for verified APIHub binding and the /me account view.
// translate() rewrites the few MySQL-only clauses used by lib/station-bindings.ts
// and lib/inventory.ts so the real code paths run without a MySQL server.
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const mysql = require("../lib/mysql.ts");
const { DataValidationError } = require("../lib/db.ts");
const { activeKeyId, envelopeKeyId, fingerprint, open, seal } = require("../lib/field-vault.cjs");
const { bindVerifiedAccount, submitBinding, reviewBinding, memberBindings, adminBindings, lookupBindingLogin } = require("../lib/station-bindings.ts");
const { getAssignments } = require("../lib/inventory.ts");

const utf8 = new TextDecoder("utf-8", { fatal: true });

function translate(sql) {
  return sql
    .replace(/\s+FOR UPDATE\b/g, "")
    .replace(/CAST\(([^()]+?)\s+AS\s+CHAR\)/gi, "CAST($1 AS TEXT)")
    .replace(/ON DUPLICATE KEY UPDATE\s+(\w+)\s*=\s*VALUES\(\1\)/i, "ON CONFLICT DO UPDATE SET");
}

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE members (id TEXT PRIMARY KEY, name TEXT, local_login TEXT);
    CREATE TABLE stations (id TEXT PRIMARY KEY, name TEXT, publication_status TEXT);
    CREATE TABLE station_bindings (
      id TEXT PRIMARY KEY, member_id TEXT REFERENCES members(id), station_id TEXT, station_name TEXT,
      account_hash TEXT NOT NULL, account_box BLOB NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL, reviewed_at TEXT,
      active INTEGER GENERATED ALWAYS AS (CASE WHEN status = 'rejected' THEN NULL ELSE 1 END) VIRTUAL,
      approved INTEGER GENERATED ALWAYS AS (CASE WHEN status = 'approved' THEN 1 ELSE NULL END) VIRTUAL,
      UNIQUE (member_id, station_id, active), UNIQUE (account_hash, approved)
    );
    CREATE TABLE binding_rejections (binding_id TEXT PRIMARY KEY REFERENCES station_bindings(id), reason TEXT);
    CREATE TABLE station_binding_secrets (
      binding_id TEXT PRIMARY KEY REFERENCES station_bindings(id) ON DELETE CASCADE, password_box BLOB NOT NULL
    );
    CREATE TABLE inventory_seats (
      id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, added_at TEXT NOT NULL,
      available_station_id TEXT, member_id TEXT, claimed_station_id TEXT, claimed_station_name TEXT, claimed_at TEXT,
      UNIQUE (member_id, claimed_station_id)
    );
    CREATE TABLE inventory_seat_credentials (
      seat_id INTEGER PRIMARY KEY REFERENCES inventory_seats(id) ON DELETE CASCADE, station_id TEXT NOT NULL,
      account_hash TEXT NOT NULL UNIQUE, credential_box BLOB NOT NULL
    );
    CREATE TABLE change_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, station_id TEXT, station_name TEXT, action TEXT, actor TEXT,
      changes_json TEXT, created_at TEXT
    );
    INSERT INTO members VALUES ('a', 'Alice', 'alice-login'), ('b', 'Bob', NULL);
    INSERT INTO stations VALUES ('desk', '号台-desk', 'published'), ('other', '号台-other', 'published'), ('draft', '草稿', 'draft');
  `);
  const upsert = /^\s*INSERT INTO station_binding_secrets \(binding_id, password_box\) VALUES \(\?, \?\)\s+ON DUPLICATE KEY UPDATE password_box = VALUES\(password_box\)\s*$/i;
  t.mock.method(mysql, "getDatabase", () => ({
    prepare(sql) {
      if (upsert.test(sql)) {
        const stmt = db.prepare("INSERT INTO station_binding_secrets (binding_id, password_box) VALUES (?, ?) ON CONFLICT(binding_id) DO UPDATE SET password_box = excluded.password_box");
        return { run: async (id, box) => { const r = stmt.run(id, box); return { changes: Number(r.changes) }; } };
      }
      const stmt = db.prepare(translate(sql));
      return {
        async get(...args) { return fixRow(stmt.get(...args)); },
        async all(...args) { return stmt.all(...args).map(fixRow); },
        async run(...args) { const r = stmt.run(...args); return { changes: Number(r.changes), insertId: Number(r.lastInsertRowid) }; },
      };
    },
    async transaction(work) {
      db.exec("BEGIN");
      try { const result = await work(); db.exec("COMMIT"); return result; }
      catch (error) { db.exec("ROLLBACK"); throw error; }
    },
  }));
  return db;
}

// node:sqlite returns null-prototype rows and Uint8Array blobs; mysql2 returns
// plain objects and Buffers, which the vault helpers expect.
function fixRow(row) {
  if (!row) return row;
  return Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key, value instanceof Uint8Array && !Buffer.isBuffer(value) ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : value]));
}

function asBuffer(value) {
  return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
}

function openUtf8(box, context) {
  const plain = open(box, context);
  try { return utf8.decode(plain); } finally { plain.fill(0); }
}

function bindingPasswordContext(id) { return JSON.stringify(["station-binding-password", id]); }

test("验证绑定立即建立席位并加密保存密码，仅本人的账号视图返回账号和密码", async (t) => {
  const db = fixture(t);
  const accountId = "Yu_Supplier-01";
  const password = "Pass \"word\\ 123-中文";
  const id = await bindVerifiedAccount("a", "desk", accountId, password);
  const binding = db.prepare("SELECT * FROM station_bindings WHERE id=?").get(id);
  assert.equal(binding.member_id, "a");
  assert.equal(binding.station_id, "desk");
  assert.equal(binding.status, "approved");
  assert.equal(binding.account_hash, fingerprint("station-binding:apihub", accountId.toLowerCase()));
  assert.equal(envelopeKeyId(asBuffer(binding.account_box)), activeKeyId());
  assert.deepEqual(open(asBuffer(binding.account_box), JSON.stringify(["station-binding", id, "a", "desk"])), Buffer.from(accountId));
  const secret = db.prepare("SELECT * FROM station_binding_secrets WHERE binding_id=?").get(id);
  assert.equal(envelopeKeyId(asBuffer(secret.password_box)), activeKeyId());
  assert.equal(openUtf8(asBuffer(secret.password_box), bindingPasswordContext(id)), password);
  for (const row of [binding, secret, ...db.prepare("SELECT * FROM inventory_seats").all(),
    ...db.prepare("SELECT * FROM change_logs").all()]) {
    for (const [column, value] of Object.entries(row)) {
      const text = String(value).toLowerCase();
      assert.equal(text.includes(accountId.toLowerCase()), false, `${column} 包含明文账号`);
      assert.equal(text.includes(password.toLowerCase()), false, `${column} 包含明文密码`);
    }
  }

  const seats = await getAssignments("a", true);
  assert.equal(seats.length, 1);
  assert.equal(seats[0].stationId, "desk");
  assert.deepEqual(seats[0].credentials, { username: accountId, password });
  assert.equal("credentials" in (await getAssignments("a"))[0], false);
  assert.deepEqual(await getAssignments("b", true), []);

  const memberView = (await memberBindings("a")).find(r => r.id === id);
  const adminView = (await adminBindings(1, "approved")).records.find(r => r.id === id);
  assert.equal(memberView.accountId, accountId);
  assert.equal(adminView.accountId, accountId);
  for (const view of [memberView, adminView]) {
    assert.equal("password" in view, false);
    assert.equal("credentials" in view, false);
    assert.doesNotMatch(JSON.stringify(view), /Pass|word\\|中文/);
  }
});

test("同一会员对同一号台重新验证只更新加密密码，不新增绑定或席位", async (t) => {
  const db = fixture(t);
  const id = await bindVerifiedAccount("a", "desk", "Yu_Update", "first-password");
  const second = await bindVerifiedAccount("a", "desk", "yu_update", "second-password");
  assert.equal(second, id);
  assert.deepEqual(db.prepare("SELECT id FROM station_bindings").all().map(r => ({ ...r })), [{ id }]);
  assert.equal(db.prepare("SELECT id FROM inventory_seats").all().length, 1);
  assert.deepEqual(db.prepare("SELECT binding_id FROM station_binding_secrets").all().map(r => ({ ...r })), [{ binding_id: id }]);
  const secret = db.prepare("SELECT password_box FROM station_binding_secrets WHERE binding_id=?").get(id);
  assert.equal(openUtf8(asBuffer(secret.password_box), bindingPasswordContext(id)), "second-password");
  assert.deepEqual((await getAssignments("a", true))[0].credentials, { username: "Yu_Update", password: "second-password" });
});

test("待审申请通过验证绑定后转为已批准并保存密码", async (t) => {
  const db = fixture(t);
  const id = await submitBinding("a", "desk", "Pending_01");
  assert.deepEqual(db.prepare("SELECT binding_id FROM station_binding_secrets").all(), []);
  const verified = await bindVerifiedAccount("a", "desk", "Pending_01", "pending-secret");
  assert.equal(verified, id);
  const binding = db.prepare("SELECT status, reviewed_at FROM station_bindings WHERE id=?").get(id);
  assert.equal(binding.status, "approved");
  assert.ok(binding.reviewed_at);
  assert.deepEqual((await getAssignments("a", true))[0].credentials, { username: "Pending_01", password: "pending-secret" });
});

test("验证绑定拒绝非法密码，也拒绝与其他会员或号台冲突的账号", async (t) => {
  const db = fixture(t);
  for (const bad of ["", "p".repeat(257), "line\nbreak", "null\u0000byte", null, 42]) {
    await assert.rejects(bindVerifiedAccount("a", "desk", "Valid_01", bad), DataValidationError);
  }
  for (const bad of ["中文", "a b", "x".repeat(129), ""]) {
    await assert.rejects(bindVerifiedAccount("a", "desk", bad, "valid-pass"), DataValidationError);
  }
  assert.deepEqual(db.prepare("SELECT id FROM station_bindings").all(), []);
  assert.deepEqual(db.prepare("SELECT binding_id FROM station_binding_secrets").all(), []);
  assert.deepEqual(await getAssignments("a", true), []);

  await bindVerifiedAccount("a", "desk", "Shared_01", "secret-a");
  await assert.rejects(bindVerifiedAccount("b", "desk", "shared_01", "secret-b"), DataValidationError);
  await assert.rejects(bindVerifiedAccount("a", "other", "shared_01", "secret-a2"), DataValidationError);
  await bindVerifiedAccount("a", "other", "Second_02", "secret-a3");
  assert.equal(await bindVerifiedAccount("a", "other", "SECOND_02", "secret-a4"),
    db.prepare("SELECT id FROM station_bindings WHERE member_id='a' AND station_id='other'").get().id);
  await assert.rejects(bindVerifiedAccount("b", "other", "Second_02", "secret-b2"), DataValidationError);
  await assert.rejects(bindVerifiedAccount("a", "draft", "Draft_01", "secret-d"), DataValidationError);
  await assert.rejects(bindVerifiedAccount("missing", "desk", "Ghost_01", "secret-g"), DataValidationError);
  assert.deepEqual(db.prepare("SELECT member_id, claimed_station_id AS station FROM inventory_seats ORDER BY member_id, claimed_station_id").all()
    .map(row => ({ ...row })), [{ member_id: "a", station: "desk" }, { member_id: "a", station: "other" }]);
  assert.deepEqual(db.prepare(`SELECT b.member_id AS member, b.station_id AS station FROM station_binding_secrets s
    JOIN station_bindings b ON b.id=s.binding_id ORDER BY b.member_id, b.station_id`).all().map(row => ({ ...row })),
  [{ member: "a", station: "desk" }, { member: "a", station: "other" }]);
});

test("手动批准的绑定没有密码时账号视图只显示账号，重新验证会补存密码", async (t) => {
  const db = fixture(t);
  const id = await submitBinding("a", "desk", "Manual_01");
  await reviewBinding(id, true, "reviewer");
  assert.deepEqual((await getAssignments("a", true))[0].credentials, { username: "Manual_01" });
  await bindVerifiedAccount("a", "desk", "Manual_01", "saved-later");
  assert.deepEqual((await getAssignments("a", true))[0].credentials, { username: "Manual_01", password: "saved-later" });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM inventory_seats").get().n, 1);
});

test("已保存的损坏或旧格式密码不会在账号视图中返回，量序占位绑定也不会回退", async (t) => {
  const db = fixture(t);
  const id = await bindVerifiedAccount("a", "desk", "Corrupt_01", "good-pass");
  const corrupt = Buffer.alloc(64, 7);
  db.prepare("UPDATE station_binding_secrets SET password_box=? WHERE binding_id=?").run(corrupt, id);
  assert.deepEqual((await getAssignments("a", true))[0].credentials, { username: "Corrupt_01" });

  // Legacy bytes that decrypt but are not valid UTF-8 are treated as missing.
  const { memberBykeyStationId } = require("../lib/binding-types.ts");
  const legacyId = "legacy-bykey-a";
  const legacyAccount = "Liangxu_Legacy_01";
  db.prepare(`INSERT INTO station_bindings
    (id,member_id,station_id,station_name,account_hash,account_box,status,created_at,reviewed_at)
    VALUES (?,'a',?,'量序云',?,?,'approved','now','now')`).run(
    legacyId, memberBykeyStationId, fingerprint("station-binding:apihub", legacyAccount.toLowerCase()),
    seal(legacyAccount, JSON.stringify(["station-binding", legacyId, "a", memberBykeyStationId])));
  db.prepare(`INSERT INTO inventory_seats (code,added_at,member_id,claimed_station_id,claimed_station_name,claimed_at)
    VALUES ('BX-LEGACY','now','a',?,'量序云','now')`).run(memberBykeyStationId);
  const rows = await getAssignments("a", true);
  const byStation = Object.fromEntries(rows.map(row => [row.stationId, row]));
  assert.equal("credentials" in byStation[memberBykeyStationId], false);
  assert.deepEqual(byStation.desk.credentials, { username: "Corrupt_01" });
});


test("119 平台绑定使用独立账号哈希命名空间并标记 provider", async (t) => {
  const db = fixture(t);
  const account = "SupplierUser01";
  const id = await bindVerifiedAccount("a", "desk", account, "one19-password", "119");
  const row = db.prepare("SELECT * FROM station_bindings WHERE id=?").get(id);
  assert.equal(row.account_hash, fingerprint("station-binding:119", account.toLowerCase()));
  assert.notEqual(row.account_hash, fingerprint("station-binding:apihub", account.toLowerCase()));
  const memberView = (await memberBindings("a")).find(item => item.id === id);
  const adminView = (await adminBindings(1, "approved")).records.find(item => item.id === id);
  assert.equal(memberView.provider, "119");
  assert.equal(adminView.provider, "119");
  assert.equal(memberView.accountId, account);
  assert.equal(await lookupBindingLogin(account), "alice-login");

  // The same account string may still bind as an APIHub account on another platform.
  const apiHubId = await bindVerifiedAccount("b", "other", account, "apihub-password");
  const apiView = (await memberBindings("b")).find(item => item.id === apiHubId);
  assert.equal(apiView.provider, undefined);

  // A 119 binding cannot silently overwrite an APIHub binding on the same platform.
  await assert.rejects(bindVerifiedAccount("a", "desk", account, "another", "apihub"), DataValidationError);
});

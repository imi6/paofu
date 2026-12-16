const test = require("node:test");
const assert = require("node:assert/strict");

process.env.DATABASE_PATH = ":memory:";
const { DataValidationError, getDatabase, deleteStations } = require("../lib/db.ts");
const {
  claimSeat, getAdminInventory, getAllocationHistory, getAssignments,
  getStocks, inventoryCount, saveInventory,
} = require("../lib/inventory.ts");

const db = getDatabase();
assert.equal(db.name, ":memory:");
test.after(() => db.close());

function station(id, publication = "published", collection = "paused") {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO stations (id, name, publication_status, collection_status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, `号台-${id}`, publication, collection, now, now);
  return { stationId: id, revision: 0, mode: "open", message: "", codes: "" };
}

test("published stock defaults to paused; drafts and archives stay private even with stock", () => {
  const published = station("live");
  const draft = station("draft", "draft");
  const archived = station("archive", "archived");
  assert.deepEqual(getStocks().live, { mode: "paused", available: 0, message: "", updatedAt: null });
  assert.throws(() => claimSeat("alice", "live"), DataValidationError);
  const before = inventoryCount();
  saveInventory({ ...published, mode: "paused", codes: "L-1", message: " 下期开放 " });
  saveInventory({ ...draft, codes: "D-1" });
  saveInventory({ ...archived, codes: "A-1" });
  const stocks = getStocks();
  assert.equal(stocks.live.message, "下期开放");
  assert.equal(stocks.live.available, 1);
  assert.equal(stocks.draft, undefined);
  assert.equal(stocks.archive, undefined);
  assert.equal(inventoryCount(), before + 1);
  assert.equal(getAdminInventory().find((row) => row.id === "draft").available, 1);
  for (const id of ["live", "draft", "archive", "missing"]) {
    assert.throws(() => claimSeat("alice", id), DataValidationError);
  }
  saveInventory({ ...published, revision: 1, mode: "legacy" });
  assert.throws(() => claimSeat("alice", "live"), DataValidationError);
  assert.equal(getStocks().live.available, 1);
});

test("batch, duplicate, revision and validation failures cannot partially change stock", () => {
  const input = station("batch");
  for (const codes of ["name@example.test", "a:b", "sk-test", "password123", "TOKEN-A", "A 1", "中文", "__", "x".repeat(33), "ok\nOK"]) {
    assert.throws(() => saveInventory({ ...input, codes }), DataValidationError);
  }
  const tooMany = Array.from({ length: 501 }, (_, i) => `NUM-${i}`).join("\n");
  assert.throws(() => saveInventory({ ...input, codes: tooMany }), DataValidationError);
  assert.throws(() => saveInventory({ ...input, mode: "unknown" }), DataValidationError);
  assert.throws(() => saveInventory({ ...input, message: "密码：示例" }), DataValidationError);
  assert.throws(() => saveInventory({ ...input, stationId: "absent" }), DataValidationError);
  assert.equal(getStocks().batch.updatedAt, null);
  assert.equal(saveInventory({ ...input, codes: " Batch-A\r\n\nBatch_B " }), 2);
  const saved = getStocks().batch;
  assert.throws(() => saveInventory({ ...input, mode: "paused" }), DataValidationError);
  assert.throws(() => saveInventory({ ...input, revision: 1, mode: "paused", codes: "Batch-C\nbatch-a" }), DataValidationError);
  assert.throws(() => saveInventory({ ...station("another"), codes: "batch_b" }), DataValidationError);
  assert.deepEqual(getStocks().batch, saved);
  assert.equal(saveInventory({ ...input, revision: 1, codes: "Batch-C" }), 1);
});

test("FIFO claims are per member and station, idempotent and independent of collection", () => {
  saveInventory({ ...station("one", "published", "full"), codes: "X_2\nX_1" });
  saveInventory({ ...station("two"), codes: "Y-1" });
  const before = inventoryCount();
  assert.throws(() => claimSeat(" ", "one"), DataValidationError);
  const first = claimSeat("m1", "one");
  assert.equal(first.code, "X_2");
  assert.equal(typeof first.id, "string");
  assert.equal(first.stationName, "号台-one");
  assert.deepEqual(claimSeat("m1", "one"), first);
  assert.equal(getStocks().one.available, 1);
  assert.equal(claimSeat("m2", "one").code, "X_1");
  assert.deepEqual(claimSeat("m1", "one"), first);
  assert.throws(() => claimSeat("m3", "one"), DataValidationError);
  const second = claimSeat("m1", "two");
  assert.deepEqual(getAssignments("m1"), [second, first]);
  assert.deepEqual(getAssignments("m3"), []);
  assert.equal(inventoryCount(), before - 3);
});

test("deleting or renaming a station preserves issued snapshots and removes its free stock", () => {
  const input = station("removed");
  const before = inventoryCount();
  saveInventory({ ...input, codes: "REM-1\nREM-2" });
  const receipt = claimSeat("owner", "removed");
  db.prepare("UPDATE stations SET name = ?, publication_status = 'draft' WHERE id = ?").run("新名称", "removed");
  assert.equal(inventoryCount(), before);
  assert.throws(() => claimSeat("other", "removed"), DataValidationError);
  assert.deepEqual(getAssignments("owner"), [receipt]);
  deleteStations(["removed"], { removed: 1 }, "test");
  assert.deepEqual(getAssignments("owner"), [receipt]);
  assert.deepEqual(getAllocationHistory(1).records.find((row) => row.memberId === "owner"), { ...receipt, memberId: "owner" });
  assert.equal(db.prepare("SELECT id FROM inventory_seats WHERE code = 'REM-2'").get(), undefined);
  assert.throws(() => saveInventory({ ...station("replacement"), codes: "REM-1" }), DataValidationError);
  assert.deepEqual(db.pragma("foreign_key_check"), []);
});

test("SQLite rejects duplicate ownership, duplicate codes and invalid states without app checks", () => {
  saveInventory({ ...station("sql"), codes: "DB-1\nDB-2" });
  claimSeat("db-member", "sql");
  const insert = db.prepare("INSERT INTO inventory_seats (code, added_at, available_station_id) VALUES (?, 'now', 'sql')");
  assert.throws(() => insert.run("db-1"), { code: "SQLITE_CONSTRAINT_UNIQUE" });
  assert.throws(() => insert.run("bad!"), { code: "SQLITE_CONSTRAINT_CHECK" });
  assert.throws(() => db.exec("UPDATE inventory_seats SET member_id = 'half' WHERE code = 'DB-2'"), { code: "SQLITE_CONSTRAINT_CHECK" });
  assert.throws(() => db.exec(`
    UPDATE inventory_seats SET available_station_id = NULL, member_id = 'db-member',
      claimed_station_id = 'sql', claimed_station_name = 'name', claimed_at = 'now' WHERE code = 'DB-2'
  `), { code: "SQLITE_CONSTRAINT_UNIQUE" });
  assert.equal(getStocks().sql.available, 1);
});

test("admin history pages have a stable tie-breaker and expose no extra rows", () => {
  const codes = Array.from({ length: 51 }, (_, index) => `PAGE-${index}`);
  saveInventory({ ...station("pages"), codes: codes.join("\n") });
  for (const code of codes) claimSeat(`member-${code}`, "pages");
  const first = getAllocationHistory(1);
  const second = getAllocationHistory(2);
  assert.equal(first.hasMore, true);
  assert.equal(first.records.length, 50);
  assert.equal(first.records[0].code, "PAGE-50");
  assert.equal(second.records[0].code, "PAGE-0");
  assert.throws(() => getAllocationHistory(0), DataValidationError);
});

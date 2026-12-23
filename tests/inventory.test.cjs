const test = require("node:test");
const assert = require("node:assert/strict");
const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { DataValidationError, deleteStations } = require("../lib/db.ts");
const {
  claimSeat, deleteAvailableSeat, getAdminInventory, getAllocationHistory, getAssignments,
  getStocks, inventoryCount, listAvailableSeats, saveInventory, updateAvailableSeat,
} = require("../lib/inventory.ts");
const { registeredSeatCount } = require("../lib/partner-stats.ts");

test.beforeEach(async () => { await resetDatabase(); });

async function station(id, publication = "published", collection = "paused") {
  const now = new Date().toISOString();
  await db.prepare(`
    INSERT INTO stations (id, name, service_types, model_tags, platform_tags, model_description, account_tags, requirement_text, public_note, internal_note, source_text, website_url, publication_status, collection_status, created_at, updated_at)
    VALUES (?, ?, '[]', '[]', '[]', '', '[]', '', '', '', '', '', ?, ?, ?, ?)
  `).run(id, `号台-${id}`, publication, collection, now, now);
  return { stationId: id, revision: 0, mode: "open", message: "", codes: "" };
}

async function oneWinner(attempts) {
  const results = await Promise.allSettled(attempts);
  const winners = results.filter(r => r.status === "fulfilled");
  assert.equal(winners.length, 1);
  for (const result of results) {
    if (result.status === "rejected") assert.ok(result.reason instanceof DataValidationError, result.reason);
  }
  return results.indexOf(winners[0]);
}

test("published stock defaults to paused; drafts and archives stay private even with stock", async () => {
  const published = await station("live");
  const draft = await station("draft", "draft");
  const archived = await station("archive", "archived");
  assert.deepEqual((await getStocks()).live, { mode: "paused", available: 0, message: "", updatedAt: null });
  await assert.rejects(claimSeat("alice", "live"), DataValidationError);
  const before = await inventoryCount();
  await saveInventory({ ...published, mode: "paused", codes: "L-1", message: " 下期开放 " });
  await saveInventory({ ...draft, codes: "D-1" });
  await saveInventory({ ...archived, codes: "A-1" });
  const stocks = await getStocks();
  assert.equal(stocks.live.message, "下期开放");
  assert.equal(stocks.live.available, 1);
  assert.equal(stocks.draft, undefined);
  assert.equal(stocks.archive, undefined);
  assert.equal(await inventoryCount(), before + 1);
  assert.equal((await getAdminInventory()).find(row => row.id === "draft").available, 1);
  for (const id of ["live", "draft", "archive", "missing"]) {
    await assert.rejects(claimSeat("alice", id), DataValidationError);
  }
  await saveInventory({ ...published, revision: 1, mode: "legacy" });
  await assert.rejects(claimSeat("alice", "live"), DataValidationError);
  assert.equal((await getStocks()).live.available, 1);
});

test("batch, duplicate, revision and validation failures cannot partially change stock", async () => {
  const input = await station("batch");
  for (const codes of ["name@example.test", "a:b", "sk-test", "password123", "TOKEN-A", "A 1", "中文", "__", "x".repeat(33), "ok\nOK"]) {
    await assert.rejects(saveInventory({ ...input, codes }), DataValidationError);
  }
  const tooMany = Array.from({ length: 501 }, (_, i) => `NUM-${i}`).join("\n");
  await assert.rejects(saveInventory({ ...input, codes: tooMany }), DataValidationError);
  await assert.rejects(saveInventory({ ...input, mode: "unknown" }), DataValidationError);
  await assert.rejects(saveInventory({ ...input, message: "密码：示例" }), DataValidationError);
  await assert.rejects(saveInventory({ ...input, stationId: "absent" }), DataValidationError);
  assert.equal((await getStocks()).batch.updatedAt, null);
  assert.equal(await saveInventory({ ...input, codes: " Batch-A\r\n\nBatch_B " }), 2);
  const saved = (await getStocks()).batch;
  await assert.rejects(saveInventory({ ...input, mode: "paused" }), DataValidationError);
  await assert.rejects(saveInventory({ ...input, revision: 1, mode: "paused", codes: "Batch-C\nbatch-a" }), /第 2 个编号重复/);
  await assert.rejects(saveInventory({ ...await station("another"), codes: "batch_b" }), DataValidationError);
  assert.deepEqual((await getStocks()).batch, saved);
  assert.equal(await saveInventory({ ...input, revision: 1, codes: "Batch-C" }), 1);
});

test("FIFO claims are per member and station, idempotent and independent of collection", async () => {
  await saveInventory({ ...await station("one", "published", "full"), codes: "X_2\nX_1" });
  await saveInventory({ ...await station("two"), codes: "Y-1" });
  const before = await inventoryCount();
  await assert.rejects(claimSeat(" ", "one"), DataValidationError);
  const first = await claimSeat("m1", "one");
  assert.equal(first.code, "X_2");
  assert.equal(typeof first.id, "string");
  assert.equal(first.stationName, "号台-one");
  assert.deepEqual(await claimSeat("m1", "one"), first);
  assert.equal((await getStocks()).one.available, 1);
  assert.equal((await claimSeat("m2", "one")).code, "X_1");
  assert.deepEqual(await claimSeat("m1", "one"), first);
  await assert.rejects(claimSeat("m3", "one"), DataValidationError);
  const second = await claimSeat("m1", "two");
  assert.deepEqual(await getAssignments("m1"), [second, first]);
  assert.deepEqual(await getAssignments("m3"), []);
  assert.equal(await inventoryCount(), before - 3);
});

test("deleting or renaming a station preserves issued snapshots and removes its free stock", async () => {
  const input = await station("removed");
  const before = await inventoryCount();
  await saveInventory({ ...input, codes: "REM-1\nREM-2" });
  const receipt = await claimSeat("owner", "removed");
  assert.equal(await registeredSeatCount(), 2);
  await db.prepare("UPDATE stations SET name = ?, publication_status = 'draft' WHERE id = ?").run("新名称", "removed");
  assert.equal(await inventoryCount(), before);
  assert.equal(await registeredSeatCount(), 0);
  await assert.rejects(claimSeat("other", "removed"), DataValidationError);
  assert.deepEqual(await getAssignments("owner"), [receipt]);
  await deleteStations(["removed"], { removed: 1 }, "test");
  assert.deepEqual(await getAssignments("owner"), [receipt]);
  assert.deepEqual(await claimSeat("owner", "removed"), receipt);
  assert.deepEqual((await getAllocationHistory(1)).records, [{ ...receipt, memberId: "owner" }]);
  assert.equal(await db.prepare("SELECT id FROM inventory_seats WHERE code = 'REM-2'").get(), undefined);
  assert.equal(await db.prepare("SELECT 1 FROM station_inventory WHERE station_id = 'removed'").get(), undefined);
  await assert.rejects(saveInventory({ ...await station("replacement"), codes: "REM-1" }), DataValidationError);
});

test("MySQL rejects duplicate ownership, duplicate codes and invalid states without app checks", async () => {
  await saveInventory({ ...await station("sql"), codes: "DB-1\nDB-2" });
  await claimSeat("db-member", "sql");
  const insert = db.prepare("INSERT INTO inventory_seats (code, added_at, available_station_id) VALUES (?, 'now', 'sql')");
  await assert.rejects(insert.run("db-1"), { code: "ER_DUP_ENTRY" });
  const version = await db.prepare("SELECT VERSION() AS version").get();
  const checksEnforced = /^8\./.test(String(version?.version ?? ""));
  for (const code of ["bad!", "__", "bad\0", "bad\n", "汉字"]) {
    if (checksEnforced) await assert.rejects(insert.run(code), { code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    else {
      await insert.run(code);
      await db.prepare("DELETE FROM inventory_seats WHERE code = ?").run(code);
    }
  }
  if (checksEnforced) {
    await assert.rejects(db.exec("UPDATE inventory_seats SET member_id = 'half' WHERE code = 'DB-2'"), { code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  } else {
    await db.exec("UPDATE inventory_seats SET member_id = 'half' WHERE code = 'DB-2'");
    await db.exec("UPDATE inventory_seats SET member_id = NULL WHERE code = 'DB-2'");
  }
  await assert.rejects(db.exec("UPDATE inventory_seats SET available_station_id = 'absent' WHERE code = 'DB-2'"), { code: "ER_NO_REFERENCED_ROW_2" });
  await assert.rejects(db.exec(`
    UPDATE inventory_seats SET available_station_id = NULL, member_id = 'db-member',
      claimed_station_id = 'sql', claimed_station_name = 'name', claimed_at = 'now' WHERE code = 'DB-2'
  `), { code: "ER_DUP_ENTRY" });
  assert.equal((await getStocks()).sql.available, 1);
});

test("admin history pages have a stable tie-breaker and expose no extra rows", async () => {
  const codes = Array.from({ length: 51 }, (_, index) => `PAGE-${index}`);
  await saveInventory({ ...await station("pages"), codes: codes.join("\n") });
  for (const code of codes) await claimSeat(`member-${code}`, "pages");
  await db.exec("UPDATE inventory_seats SET claimed_at = '2026-01-01T00:00:00.000Z' WHERE claimed_station_id = 'pages'");
  const first = await getAllocationHistory(1);
  const second = await getAllocationHistory(2);
  assert.equal(first.hasMore, true);
  assert.equal(first.records.length, 50);
  assert.equal(first.records[0].code, "PAGE-50");
  assert.equal(second.records[0].code, "PAGE-0");
  assert.equal(second.hasMore, false);
  assert.deepEqual([...first.records, ...second.records].map(row => row.code), codes.reverse());
  await assert.rejects(getAllocationHistory(0), DataValidationError);
});

test("concurrent first saves and subsequent saves accept only one writer per revision", async () => {
  const input = await station("settings");
  const expected = [];
  for (const revision of [0, 1]) {
    const writes = ["left", "right"].map(message => ({ ...input, message, revision, codes: `${message}-${revision}` }));
    const winner = await oneWinner(writes.map(saveInventory));
    expected.push(writes[winner].codes);
    const [row] = await getAdminInventory();
    assert.equal(row.message, writes[winner].message);
    assert.equal(row.revision, revision + 1);
    assert.equal(row.available, revision + 1);
  }
  const rows = await db.prepare("SELECT code FROM inventory_seats ORDER BY id").all();
  assert.deepEqual(rows.map(row => row.code), expected);
});

test("two stations importing overlapping batches keep only the winning batch and its settings", async () => {
  const inputs = [
    { ...await station("left"), codes: "L-0\nAB-1\nAB-2" },
    { ...await station("right"), codes: "R-0\nab-2\nab-1" },
  ];
  const winner = await oneWinner(inputs.map(saveInventory));
  const stocks = await getStocks();
  assert.equal(stocks[inputs[winner].stationId].available, 3);
  assert.equal(stocks[inputs[1 - winner].stationId].updatedAt, null);
  const rows = await db.prepare("SELECT code FROM inventory_seats ORDER BY id").all();
  assert.deepEqual(rows.map(row => row.code), inputs[winner].codes.split("\n"));
});

test("competing MySQL claims allocate the last seat to exactly one member", async () => {
  await saveInventory({ ...await station("last"), codes: "FINAL" });
  const members = Array.from({ length: 8 }, (_, n) => `m-${n}`);
  const winner = await oneWinner(members.map(id => claimSeat(id, "last")));
  const [receipt] = await getAssignments(members[winner]);
  assert.equal(receipt.code, "FINAL");
  assert.deepEqual((await getAllocationHistory(1)).records, [{ ...receipt, memberId: members[winner] }]);
  assert.equal(await inventoryCount(), 0);
  assert.equal(await registeredSeatCount(), 1);
});

test("concurrent retries return the same receipt without consuming another seat", async () => {
  await saveInventory({ ...await station("retry"), codes: "FIRST\nSECOND" });
  const receipts = await Promise.all(Array.from({ length: 8 }, () => claimSeat("same", "retry")));
  for (const receipt of receipts) assert.deepEqual(receipt, receipts[0]);
  assert.equal(receipts[0].code, "FIRST");
  assert.equal(await inventoryCount(), 1);
  assert.equal((await claimSeat("other", "retry")).code, "SECOND");
});

test("admin available seats decrypt exactly the unassigned stock for one station", async () => {
  await db.exec(`INSERT INTO members (id, name, telegram_id, last_active_at) VALUES
    ('alice', 'Alice', 'alice', '2026-01-01T00:00:00.000Z'),
    ('bob', 'Bob', 'bob', '2026-01-01T00:00:00.000Z'),
    ('carol', 'Carol', 'carol', '2026-01-01T00:00:00.000Z')`);
  const input = await station("seats");
  await saveInventory({ ...input, codes: "LEGACY-1\nacct01|pass-01\nacct02|p a s s 02" });
  await claimSeat("alice", "seats");
  const stock = (await getAdminInventory()).find(row => row.id === "seats");
  const seats = await listAvailableSeats("seats");
  assert.equal(seats.length, stock.available);
  assert.equal(seats.length, 2);
  assert.deepEqual(seats.map(seat => [seat.username, seat.password]), [
    ["acct01", "pass-01"],
    ["acct02", "p a s s 02"],
  ]);
  assert.equal(seats.every(seat => seat.code && !seat.code.includes("|")), true);
  // Code-only legacy stock stays visible without invented credentials.
  await saveInventory({ ...input, revision: 1, codes: "CODE-ONLY" });
  assert.equal((await claimSeat("bob", "seats")).credentials.username, "acct01");
  assert.equal((await claimSeat("carol", "seats")).credentials.username, "acct02");
  const legacy = await listAvailableSeats("seats");
  assert.equal(legacy.length, 1);
  assert.deepEqual(legacy[0], { code: "CODE-ONLY" });
  await assert.rejects(listAvailableSeats("bad id"), DataValidationError);
});

test("admin can edit and delete unassigned seats without touching claimed stock", async () => {
  await db.exec(`INSERT INTO members (id, name, telegram_id, last_active_at) VALUES
    ('dave', 'Dave', 'dave', '2026-01-01T00:00:00.000Z')`);
  const input = await station("editable");
  await saveInventory({ ...input, codes: "LEGACY-9\nacct03|old-pass" });
  const before = await listAvailableSeats("editable");
  assert.equal(before.length, 2);
  const credential = before.find(seat => seat.username === "acct03");
  const legacy = before.find(seat => !seat.username);

  // Edit credentials; the new password survives re-encryption and a later claim.
  await updateAvailableSeat("editable", credential.code, { username: "acct04", password: "new pass 04" });
  const edited = await listAvailableSeats("editable");
  assert.deepEqual(edited.find(seat => seat.code === credential.code), {
    code: credential.code, username: "acct04", password: "new pass 04",
  });
  await assert.rejects(updateAvailableSeat("editable", credential.code, { username: "acct04", password: "" }), DataValidationError);
  await assert.rejects(updateAvailableSeat("editable", credential.code, { username: "bad name", password: "x" }), DataValidationError);

  // Legacy code-only seats support renaming the seat code.
  await updateAvailableSeat("editable", legacy.code, { newCode: "RENAMED-9" });
  assert.deepEqual((await listAvailableSeats("editable")).find(seat => !seat.username), { code: "RENAMED-9" });
  await assert.rejects(updateAvailableSeat("editable", "RENAMED-9", { newCode: "bad name" }), DataValidationError);

  // Delete one unassigned seat and its encrypted credentials.
  await deleteAvailableSeat("editable", legacy.code === "LEGACY-9" ? "RENAMED-9" : legacy.code);
  assert.equal((await listAvailableSeats("editable")).length, 1);
  const stock = (await getAdminInventory()).find(row => row.id === "editable");
  assert.equal(stock.available, 1);
  assert.equal(await inventoryCount(), 1);

  // Claiming the remaining edited credential proves it is still decryptable.
  const receipt = await claimSeat("dave", "editable");
  assert.equal(receipt.code, credential.code);
  assert.deepEqual(receipt.credentials, { username: "acct04", password: "new pass 04" });
  // Claimed seats are no longer in available stock and cannot be edited or deleted here.
  await assert.rejects(updateAvailableSeat("editable", credential.code, { username: "acct05", password: "x" }), DataValidationError);
  await assert.rejects(deleteAvailableSeat("editable", credential.code), DataValidationError);
  assert.equal(await inventoryCount(), 0);
});

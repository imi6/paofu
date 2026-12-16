const test = require("node:test");
const assert = require("node:assert/strict");

process.env.DATABASE_PATH = ":memory:";
const { DataValidationError, getDatabase } = require("../lib/db.ts");
const { claimSeat, getAssignments, getStocks, saveInventory } = require("../lib/inventory.ts");
const { listMembers } = require("../lib/members.ts");
const notifications = require("../lib/telegram-notifications.ts");
const { submitOpening, getOpenings, reviewOpening, getAdminOpenings } = require("../lib/opening.ts");

const db = getDatabase();
assert.equal(db.name, ":memory:");
test.after(() => db.close());
listMembers();
db.exec(`
  INSERT INTO members (id, name, telegram_id, last_active_at) VALUES
    ('a', 'Alice', '101', 'now'), ('b', 'Bob', '102', 'now');
  INSERT INTO members (id, name, local_login, password_hash, password_salt, last_active_at)
    VALUES ('local', 'Local', 'local', 'test', 'test', 'now');
`);

function station(stationId, codes = stationId, mode = "open", publication = "published") {
  db.prepare(`INSERT INTO stations (id, name, publication_status, created_at, updated_at)
    VALUES (?, ?, ?, 'now', 'now')`).run(stationId, `号台-${stationId}`, publication);
  saveInventory({ stationId, codes, mode, message: "", revision: 0 });
}

station("desk", "S1\nS2");
getOpenings("a");
test.beforeEach(() => db.exec("SAVEPOINT fixture"));
test.afterEach(() => db.exec("ROLLBACK TO fixture; RELEASE fixture"));

test("only Telegram members can request published, open platforms with available stock", () => {
  station("draft", "D1", "open", "draft");
  station("archive", "A1", "open", "archived");
  station("paused", "P1", "paused");
  station("legacy", "L1", "legacy");
  station("empty", "");
  for (const id of ["draft", "archive", "paused", "legacy", "empty", "missing", "", null]) {
    assert.throws(() => submitOpening("a", id), DataValidationError);
  }
  for (const member of ["local", "missing", "101", "", null]) {
    assert.throws(() => submitOpening(member, "desk"), DataValidationError);
  }
  assert.deepEqual(getAdminOpenings(1, "all").records, []);
});

test("one active request per member and platform; rejection allows a new request", (t) => {
  const queue = t.mock.method(notifications, "queueTelegramNotification", () => {});
  const first = submitOpening("a", "desk");
  assert.equal(first.stationName, "号台-desk");
  assert.equal(first.status, "pending");
  assert.throws(() => submitOpening("a", "desk"), DataValidationError);
  assert.deepEqual(getOpenings("b"), []);
  assert.throws(() => reviewOpening(first.id, "false"), DataValidationError);
  reviewOpening(first.id, false);
  assert.throws(() => reviewOpening(first.id, true), DataValidationError);
  const second = submitOpening("a", "desk");
  assert.notEqual(first.id, second.id);
  assert.deepEqual(getOpenings("a").map(r => r.status), ["pending", "rejected"]);
  assert.equal(getStocks().desk.available, 2);
  assert.deepEqual(queue.mock.calls.map(c => c.arguments), [["a", "opening-rejected", first.id]]);
});

test("only the stored applicant gets the last seat, exactly once", (t) => {
  const queue = t.mock.method(notifications, "queueTelegramNotification", () => {});
  station("last");
  const a = submitOpening("a", "last");
  const b = submitOpening("b", "last");
  assert.equal(getStocks().last.available, 1);
  reviewOpening(b.id, true);
  assert.throws(() => reviewOpening(b.id, true), DataValidationError);
  assert.throws(() => reviewOpening(a.id, true), DataValidationError);
  assert.deepEqual(getOpenings("a"), [a]);
  assert.deepEqual(getAssignments("a"), []);
  assert.equal(getAssignments("b")[0].code, "last");
  assert.equal(getOpenings("b")[0].status, "approved");
  assert.ok(getOpenings("b")[0].reviewedAt);
  assert.deepEqual(queue.mock.calls.map(c => c.arguments), [["b", "opening-approved", b.id]]);
});

test("approval rechecks member, availability and claims outside the queue", () => {
  const { id } = submitOpening("a", "desk");
  db.exec("UPDATE stations SET publication_status = 'draft' WHERE id = 'desk'");
  assert.throws(() => reviewOpening(id, true), DataValidationError);
  db.exec("UPDATE stations SET publication_status = 'published' WHERE id = 'desk'");
  const seat = claimSeat("a", "desk");
  assert.throws(() => reviewOpening(id, true), DataValidationError);
  assert.deepEqual(getAssignments("a"), [seat]);
  reviewOpening(id, false);
  assert.throws(() => submitOpening("a", "desk"), DataValidationError);
  const b = submitOpening("b", "desk");
  db.exec("DELETE FROM members WHERE id = 'b'");
  assert.throws(() => reviewOpening(b.id, true), DataValidationError);
  assert.equal(getStocks().desk.available, 1);
});

test("failed enqueue rolls back both decision and allocation", (t) => {
  const request = submitOpening("a", "desk");
  t.mock.method(notifications, "queueTelegramNotification", () => { throw new Error("enqueue failed"); });
  for (const approve of [true, false]) {
    assert.throws(() => reviewOpening(request.id, approve), /enqueue failed/);
    assert.deepEqual(getOpenings("a"), [request]);
    assert.deepEqual(getAssignments("a"), []);
    assert.equal(getStocks().desk.available, 2);
  }
});

test("admin status filters paginate in stable submission order", () => {
  const ids = [];
  for (let i = 0; i < 51; i++) {
    const { id } = submitOpening("a", "desk");
    ids.unshift(id);
    reviewOpening(id, false);
  }
  const pending = submitOpening("b", "desk");
  const first = getAdminOpenings(1, "rejected");
  const last = getAdminOpenings(2, "rejected");
  assert.equal(first.hasMore, true);
  assert.equal(first.records.length, 50);
  assert.equal(last.hasMore, false);
  assert.deepEqual([...first.records, ...last.records].map(r => r.id), ids);
  assert.deepEqual(getAdminOpenings(1, "pending").records, [pending]);
  assert.throws(() => getAdminOpenings(0, "all"), DataValidationError);
});

test("review action requires admin and ignores submitted member or platform overrides", async (t) => {
  // Node's react-server condition does not provide the browser router used by next/navigation.
  const navigation = require.resolve("next/navigation");
  const previous = require.cache[navigation];
  require.cache[navigation] = { loaded: true, exports: { redirect(url) { throw new Error(url); } } };
  t.after(() => {
    if (previous) require.cache[navigation] = previous;
    else delete require.cache[navigation];
  });
  const { reviewOpeningAction } = require("../app/admin/openings/actions.ts");
  let admin = false;
  t.mock.method(require("../lib/auth.ts"), "hasAdminSession", async () => admin);
  t.mock.method(require("../lib/request-admin-path.ts"), "getRequestAdminPath", async () => "/manage");
  t.mock.method(require("next/cache"), "revalidatePath", () => {});
  const request = submitOpening("a", "desk");
  const form = new FormData();
  form.set("id", request.id);
  form.set("memberId", "b");
  form.set("stationId", "missing");
  form.set("decision", "approve");
  await assert.rejects(reviewOpeningAction(form), { message: "/manage/login" });
  assert.deepEqual(getOpenings("a"), [request]);
  admin = true;
  await assert.rejects(reviewOpeningAction(form), { message: "/manage/openings?result=approved" });
  assert.equal(getAssignments("a")[0].code, "S1");
  assert.deepEqual(getAssignments("b"), []);
});

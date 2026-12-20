const test = require("node:test");
const assert = require("node:assert/strict");
const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { DataValidationError } = require("../lib/db.ts");
const { claimSeat, getAssignments, getStocks, saveInventory } = require("../lib/inventory.ts");
const notifications = require("../lib/telegram-notifications.ts");
const { submitOpening, getOpenings, reviewOpening, getAdminOpenings } = require("../lib/opening.ts");

async function station(stationId, codes = stationId, mode = "open", publication = "published") {
  await db.prepare(`INSERT INTO stations (id, name, service_types, model_tags, platform_tags, model_description, account_tags, requirement_text, public_note, internal_note, source_text, website_url, publication_status, created_at, updated_at)
    VALUES (?, ?, '[]', '[]', '[]', '', '[]', '', '', '', '', '', ?, 'now', 'now')`).run(stationId, `号台-${stationId}`, publication);
  await saveInventory({ stationId, codes, mode, message: "", revision: 0 });
}

test.beforeEach(async () => {
  await resetDatabase();
  await db.exec(`INSERT INTO members (id, name, telegram_id, last_active_at) VALUES
    ('a', 'Alice', '101', 'now'), ('b', 'Bob', '102', 'now')`);
  await db.exec(`INSERT INTO members (id, name, local_login, password_hash, password_salt, last_active_at)
    VALUES ('local', 'Local', 'local', 'test', 'test', 'now')`);
  await station("desk", "S1\nS2");
});

// Exercise the real MySQL outbox, never the delivery worker or a live bot.
async function subscribe(t) {
  Object.assign(process.env, {
    TELEGRAM_PUBLIC_URL: "https://portal.example.org/", TELEGRAM_BOT_USERNAME: "@OfflineTestBot",
    TELEGRAM_WEBHOOK_SECRET: "offline-secret-for-testing-only_".repeat(2),
    TELEGRAM_NOTIFY_TOKEN: "123456789:OFFLINE_ONLY_0123456789_abcdefghijk",
  });
  t.after(() => { delete process.env.TELEGRAM_NOTIFY_TOKEN; });
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected HTTP"); });
  await notifications.setNotifications("a", true);
  await notifications.setNotifications("b", true);
}

async function outbox() {
  return await db.prepare("SELECT member_id AS memberId, kind FROM telegram_notification_outbox").all();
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

test("only Telegram members can request published, open platforms with available stock", async () => {
  await station("draft", "D1", "open", "draft");
  await station("archive", "A1", "open", "archived");
  await station("paused", "P1", "paused");
  await station("legacy", "L1", "legacy");
  await station("empty", "");
  for (const id of ["draft", "archive", "paused", "legacy", "empty", "missing", "", null]) {
    await assert.rejects(submitOpening("a", id), DataValidationError);
  }
  for (const member of ["local", "missing", "101", "", null]) {
    await assert.rejects(submitOpening(member, "desk"), DataValidationError);
  }
  assert.deepEqual((await getAdminOpenings(1, "all")).records, []);
});

test("one active request per member and platform; rejection allows a new request", async (t) => {
  const queue = t.mock.method(notifications, "queueTelegramNotification", async () => {});
  const first = await submitOpening("a", "desk");
  assert.equal(first.stationName, "号台-desk");
  assert.equal(first.status, "pending");
  await assert.rejects(submitOpening("a", "desk"), DataValidationError);
  assert.deepEqual(await getOpenings("b"), []);
  await assert.rejects(reviewOpening(first.id, "false"), DataValidationError);
  await reviewOpening(first.id, false);
  await assert.rejects(reviewOpening(first.id, true), DataValidationError);
  const second = await submitOpening("a", "desk");
  assert.notEqual(first.id, second.id);
  assert.deepEqual((await getOpenings("a")).map(r => r.status), ["pending", "rejected"]);
  assert.equal((await getStocks()).desk.available, 2);
  assert.deepEqual(queue.mock.calls.map(c => c.arguments), [["a", "opening-rejected", first.id]]);
});

test("only the stored applicant gets the last seat, exactly once", async (t) => {
  const queue = t.mock.method(notifications, "queueTelegramNotification", async () => {});
  await station("last");
  const a = await submitOpening("a", "last");
  const b = await submitOpening("b", "last");
  assert.equal((await getStocks()).last.available, 1);
  await reviewOpening(b.id, true);
  await assert.rejects(reviewOpening(b.id, true), DataValidationError);
  await assert.rejects(reviewOpening(a.id, true), DataValidationError);
  assert.deepEqual(await getOpenings("a"), [a]);
  assert.deepEqual(await getAssignments("a"), []);
  assert.equal((await getAssignments("b"))[0].code, "last");
  const [reviewed] = await getOpenings("b");
  assert.equal(reviewed.status, "approved");
  assert.ok(reviewed.reviewedAt);
  assert.deepEqual(queue.mock.calls.map(c => c.arguments), [["b", "opening-approved", b.id]]);
});

test("approval rechecks member, availability and claims outside the queue", async () => {
  const { id } = await submitOpening("a", "desk");
  await db.exec("UPDATE stations SET publication_status = 'draft' WHERE id = 'desk'");
  await assert.rejects(reviewOpening(id, true), DataValidationError);
  await db.exec("UPDATE stations SET publication_status = 'published' WHERE id = 'desk'");
  const seat = await claimSeat("a", "desk");
  await assert.rejects(reviewOpening(id, true), DataValidationError);
  assert.deepEqual(await getAssignments("a"), [seat]);
  await reviewOpening(id, false);
  await assert.rejects(submitOpening("a", "desk"), DataValidationError);
  const b = await submitOpening("b", "desk");
  await db.exec("DELETE FROM members WHERE id = 'b'");
  await assert.rejects(reviewOpening(b.id, true), DataValidationError);
  assert.deepEqual(await getOpenings("b"), [b]);
  assert.equal((await getStocks()).desk.available, 1);
});

test("failed enqueue rolls back decision, allocation and even an already inserted outbox row", async (t) => {
  await subscribe(t);
  const request = await submitOpening("a", "desk");
  const enqueue = notifications.queueTelegramNotification;
  t.mock.method(notifications, "queueTelegramNotification", async (...args) => {
    assert.equal(db.inTransaction, true);
    await enqueue(...args);
    assert.equal((await outbox()).length, 1);
    throw new Error("enqueue failed");
  });
  for (const approve of [true, false]) {
    await assert.rejects(reviewOpening(request.id, approve), /enqueue failed/);
    assert.deepEqual(await getOpenings("a"), [request]);
    assert.deepEqual(await getAssignments("a"), []);
    assert.equal((await getStocks()).desk.available, 2);
    assert.deepEqual(await outbox(), []);
  }
});

test("admin status filters paginate in stable submission order", async () => {
  const ids = [];
  for (let i = 0; i < 51; i++) {
    const { id } = await submitOpening("a", "desk");
    ids.unshift(id);
    await reviewOpening(id, false);
  }
  await db.exec("UPDATE opening_requests SET created_at = '2026-01-01T00:00:00.000Z' WHERE status = 'rejected'");
  const pending = await submitOpening("b", "desk");
  const first = await getAdminOpenings(1, "rejected");
  const last = await getAdminOpenings(2, "rejected");
  assert.equal(first.hasMore, true);
  assert.equal(first.records.length, 50);
  assert.equal(last.hasMore, false);
  assert.deepEqual([...first.records, ...last.records].map(r => r.id), ids);
  assert.deepEqual((await getOpenings("a")).map(r => r.id), ids);
  assert.deepEqual((await getAdminOpenings(1, "pending")).records, [pending]);
  await assert.rejects(getAdminOpenings(0, "all"), DataValidationError);
});

test("concurrent duplicate submissions leave one active request; approved also blocks new requests in SQL", async () => {
  await oneWinner(Array.from({ length: 6 }, () => submitOpening("a", "desk")));
  const [request] = await getOpenings("a");
  assert.equal(request.status, "pending");
  assert.equal((await getStocks()).desk.available, 2);
  const insert = db.prepare(`INSERT INTO opening_requests (id, member_id, station_id, station_name, created_at)
    VALUES ('again', 'a', 'desk', 'snapshot', 'now')`);
  await assert.rejects(insert.run(), { code: "ER_DUP_ENTRY" });
  const version = await db.prepare("SELECT VERSION() AS version").get();
  if (/^8\./.test(String(version?.version ?? ""))) {
    await assert.rejects(db.exec("UPDATE opening_requests SET status = 'approved'"), { code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  } else {
    await db.exec("UPDATE opening_requests SET status = 'approved'");
    await db.exec("UPDATE opening_requests SET status = 'pending'");
  }
  await reviewOpening(request.id, true);
  await assert.rejects(insert.run(), { code: "ER_DUP_ENTRY" });
  assert.equal((await getOpenings("a")).length, 1);
});

test("concurrent approvals for the last seat leave one pending and enqueue only for the winner", async (t) => {
  await subscribe(t);
  await station("final");
  const requests = [await submitOpening("a", "final"), await submitOpening("b", "final")];
  const winner = await oneWinner(requests.map(request => reviewOpening(request.id, true)));
  const { memberId } = requests[winner];
  const loser = requests[1 - winner];
  assert.deepEqual(await getOpenings(loser.memberId), [loser]);
  assert.deepEqual(await getAssignments(loser.memberId), []);
  assert.equal((await getOpenings(memberId))[0].status, "approved");
  assert.equal((await getAssignments(memberId))[0].code, "final");
  assert.equal((await getStocks()).final.available, 0);
  assert.deepEqual(await outbox(), [{ memberId, kind: "opening-approved" }]);
});

test("racing approval and rejection commit just one decision and its notification", async (t) => {
  await subscribe(t);
  const request = await submitOpening("a", "desk");
  const winner = await oneWinner([reviewOpening(request.id, true), reviewOpening(request.id, false)]);
  const status = winner === 0 ? "approved" : "rejected";
  assert.equal((await getOpenings("a"))[0].status, status);
  assert.equal((await getAssignments("a")).length, winner === 0 ? 1 : 0);
  assert.equal((await getStocks()).desk.available, winner === 0 ? 1 : 2);
  assert.deepEqual(await outbox(), [{ memberId: "a", kind: `opening-${status}` }]);
});

test("a direct claim and an approval cannot both issue the final seat", async (t) => {
  await subscribe(t);
  await station("final");
  const request = await submitOpening("a", "final");
  const winner = await oneWinner([reviewOpening(request.id, true), claimSeat("b", "final")]);
  const [receipt] = await getAssignments(winner === 0 ? "a" : "b");
  assert.equal(receipt.code, "final");
  assert.deepEqual(await getAssignments(winner === 0 ? "b" : "a"), []);
  assert.equal((await getOpenings("a"))[0].status, winner === 0 ? "approved" : "pending");
  assert.deepEqual(await outbox(), winner === 0 ? [{ memberId: "a", kind: "opening-approved" }] : []);
});

test("approval on a second connection cannot treat the applicant's concurrent direct claim as its own", async (t) => {
  await subscribe(t);
  const request = await submitOpening("a", "desk");
  const staged = Promise.withResolvers();
  const release = Promise.withResolvers();
  const direct = db.transaction(async () => {
    const receipt = await claimSeat("a", "desk");
    staged.resolve();
    await release.promise;
    return receipt;
  });
  try {
    await Promise.race([staged.promise, direct]);
    await assert.rejects(db.transaction(async () => {
      // The claim is still uncommitted on the other connection.
      assert.deepEqual(await getAssignments("a"), []);
      release.resolve();
      await reviewOpening(request.id, true);
    }), /已领取此号台的席位/);
  } finally {
    release.resolve();
    await direct;
  }
  assert.deepEqual(await getOpenings("a"), [request]);
  assert.deepEqual(await getAssignments("a"), [await direct]);
  assert.equal((await getStocks()).desk.available, 1);
  assert.deepEqual(await outbox(), []);
});

test("linked local members are rechecked at approval; request and receipt survive deletion", async () => {
  const link = db.prepare("INSERT INTO member_telegram_links (member_id, telegram_id) VALUES ('local', '103')");
  await link.run();
  const request = await submitOpening("local", "desk");
  await db.exec("DELETE FROM member_telegram_links WHERE member_id = 'local'");
  await assert.rejects(reviewOpening(request.id, true), DataValidationError);
  await link.run();
  await db.exec("UPDATE stations SET name = 'renamed' WHERE id = 'desk'");
  await reviewOpening(request.id, true);
  await db.exec("DELETE FROM stations WHERE id = 'desk'");
  await db.exec("DELETE FROM members WHERE id = 'local'");
  const [record] = await getOpenings("local");
  assert.equal(record.stationName, request.stationName);
  assert.equal(record.status, "approved");
  assert.equal((await getAssignments("local"))[0].stationName, "renamed");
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
  const request = await submitOpening("a", "desk");
  const form = new FormData();
  form.set("id", request.id);
  form.set("memberId", "b");
  form.set("stationId", "missing");
  form.set("decision", "approve");
  await assert.rejects(reviewOpeningAction(form), { message: "/manage/login" });
  assert.deepEqual(await getOpenings("a"), [request]);
  admin = true;
  await assert.rejects(reviewOpeningAction(form), { message: "/manage/openings?result=approved" });
  assert.equal((await getAssignments("a"))[0].code, "S1");
  assert.deepEqual(await getAssignments("b"), []);
});

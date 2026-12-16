const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const nextHeaders = require("next/headers");
const { DataValidationError } = require("../lib/db.ts");
const {
  localAccess, logoutMember, currentMember, listMembers, memberByTelegram, getOrCreateTelegramMember,
  startMemberLink, pairMemberLink, respondMemberLink, memberLinkStatus, finishMemberLink, cancelMemberLink,
  startTelegram, pairTelegram, confirmTelegram, checkTelegram,
} = require("../lib/members.ts");

const secret = "t".repeat(40);
const tg = "1234567890123";
const other = "7000001";
const hash = (value) => createHash("sha256").update(value).digest("hex");

beforeEach(async (t) => {
  await resetDatabase();
  process.env.MEMBER_REGISTRATION = "true";
  process.env.TELEGRAM_BOT_USERNAME = "@example_member_bot";
  process.env.TELEGRAM_WEBHOOK_SECRET = secret;
  const jar = new Map();
  t.mock.method(nextHeaders, "cookies", async () => ({
    get: (key) => jar.get(key), has: (key) => jar.has(key),
    set: (key, value, options) => options.maxAge ? jar.set(key, { value }) : jar.delete(key),
  }));
});

async function seedLocal(id) {
  await db.prepare(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at)
              VALUES (?, ?, ?, 'salt', 'hash', ?)`).run(id, id, id, new Date().toISOString());
}

async function pair(memberId, telegramId = tg) {
  const { url, ref, expiresAt } = await startMemberLink(memberId);
  assert.match(url, /^https:\/\/t\.me\/example_member_bot\?start=link_[\w-]{43}$/);
  const start = new URL(url).searchParams.get("start").slice(5);
  assert.deepEqual(await memberLinkStatus(memberId), { ref, expiresAt, telegramId: null, confirmed: false });
  const result = await pairMemberLink(start, telegramId);
  assert.equal(result.ref, ref);
  assert.match(result.callback, /^[\w-]{43}$/);
  return { ref, expiresAt, start, callback: result.callback };
}

test("link tokens are hashed, single-use and bound to the sender; denial prevents completion", async () => {
  await seedLocal("alice");
  const { start, ref, callback } = await pair("alice");
  const state = await db.prepare("SELECT * FROM member_telegram_link_requests").get();
  assert.equal(state.start_hash, hash(start));
  assert.equal(state.callback_hash, hash(callback));
  assert.ok(!Object.values(state).includes(start) && !Object.values(state).includes(callback));
  assert.equal(await pairMemberLink(start, other), null);
  assert.equal(await respondMemberLink(callback, other, true), "expired");
  assert.equal(await respondMemberLink(callback, other, false), "expired");
  await assert.rejects(finishMemberLink("alice", ref), DataValidationError);
  assert.equal(await respondMemberLink(callback, tg, false), "denied");
  assert.equal(await respondMemberLink(callback, tg, true), "expired");
  assert.equal(await memberLinkStatus("alice"), null);
  await assert.rejects(finishMemberLink("alice", ref), DataValidationError);
  assert.equal(await memberByTelegram(tg), null);
});

test("replacement, cancellation, withdrawal and five-minute expiry invalidate pending links", async (t) => {
  await seedLocal("alice");
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const first = await pair("alice");
  const second = await pair("alice");
  assert.equal(await respondMemberLink(first.callback, tg, true), "expired");
  await assert.rejects(cancelMemberLink("alice", first.ref), DataValidationError);
  await cancelMemberLink("alice", second.ref);
  assert.equal(await respondMemberLink(second.callback, tg, true), "expired");
  const third = await pair("alice");
  assert.equal(await respondMemberLink(third.callback, tg, true), "confirmed");
  assert.equal(await respondMemberLink(third.callback, tg, false), "denied");
  await assert.rejects(finishMemberLink("alice", third.ref), DataValidationError);
  const last = await pair("alice");
  assert.equal(last.expiresAt, now + 300_000);
  assert.equal(await respondMemberLink(last.callback, tg, true), "confirmed");
  now = last.expiresAt;
  assert.equal(await memberLinkStatus("alice"), null);
  assert.equal(await respondMemberLink(last.callback, tg, false), "expired");
  await assert.rejects(finishMemberLink("alice", last.ref), DataValidationError);
  assert.equal(await memberByTelegram(tg), null);
});

test("native members cannot be claimed or merged, including creation between the two confirmations", async () => {
  await seedLocal("alice");
  await assert.rejects(getOrCreateTelegramMember("0123"), DataValidationError);
  const pending = await pair("alice");
  assert.equal(await respondMemberLink(pending.callback, tg, true), "confirmed");
  const native = await getOrCreateTelegramMember(tg);
  assert.deepEqual(await getOrCreateTelegramMember(tg), native);
  assert.equal(await currentMember(), null);
  await assert.rejects(startMemberLink(native.id), DataValidationError);
  await assert.rejects(finishMemberLink("alice", pending.ref), DataValidationError);
  const retry = await pair("alice");
  assert.equal(await respondMemberLink(retry.callback, tg, true), "conflict");
  assert.equal(await memberLinkStatus("alice"), null);
  assert.deepEqual(await memberByTelegram(tg), native);
  assert.equal((await listMembers()).length, 2);
});

test("competing local members cannot take an existing mapping or finish each other's request", async () => {
  await seedLocal("alice");
  await seedLocal("bob");
  const alice = await pair("alice");
  assert.equal(await respondMemberLink(alice.callback, tg, true), "confirmed");
  await assert.rejects(finishMemberLink("bob", alice.ref), DataValidationError);
  const bob = await pair("bob");
  assert.equal(await respondMemberLink(bob.callback, tg, true), "confirmed");
  await finishMemberLink("alice", alice.ref);
  await assert.rejects(finishMemberLink("bob", bob.ref), DataValidationError);
  await assert.rejects(startMemberLink("alice"), DataValidationError);
  assert.equal(await respondMemberLink((await pair("bob")).callback, tg, true), "conflict");
  assert.equal((await getOrCreateTelegramMember(tg)).id, "alice");
  assert.equal((await listMembers()).find((m) => m.id === "bob").telegramId, null);
  assert.equal((await listMembers()).length, 2);
});

test("both confirmations preserve the original local member for Telegram challenge and password login", async () => {
  const credentials = ["Alice", "only-this-site-password", "127.0.0.1"];
  assert.equal(await localAccess("register", ...credentials), null);
  const original = await currentMember();
  const snapshot = await db.prepare("SELECT * FROM members").get();
  const { ref, expiresAt, callback } = await pair(original.id);
  assert.equal(await respondMemberLink(callback, tg, true), "confirmed");
  assert.equal(await respondMemberLink(callback, tg, true), "expired");
  assert.deepEqual(await memberLinkStatus(original.id), { ref, expiresAt, telegramId: tg, confirmed: true });
  assert.equal(await memberByTelegram(tg), null);
  assert.deepEqual(await currentMember(), original);
  await assert.rejects(finishMemberLink(original.id, "wrong"), DataValidationError);
  await finishMemberLink(original.id, ref);
  await assert.rejects(finishMemberLink(original.id, ref), DataValidationError);
  assert.equal(await memberLinkStatus(original.id), null);
  assert.deepEqual(await db.prepare("SELECT * FROM members").get(), snapshot);
  const linked = { ...original, telegramId: tg };
  assert.deepEqual(await memberByTelegram(tg), linked);
  assert.deepEqual(await currentMember(), linked);
  assert.deepEqual(await listMembers(), [linked]);
  await logoutMember();
  const login = await startTelegram("127.0.0.1");
  const chat = await pairTelegram(new URL(login.url).searchParams.get("start"), tg, secret);
  assert.deepEqual(await checkTelegram(login.ref, chat.code, false), { state: "confirm", telegramId: tg });
  assert.equal(await currentMember(), null);
  assert.equal(await confirmTelegram(chat.callback, tg), true);
  assert.deepEqual(await checkTelegram(login.ref, "", false), { state: "done" });
  assert.equal((await currentMember()).id, original.id);
  await logoutMember();
  assert.equal(await localAccess("login", ...credentials), null);
  assert.equal((await currentMember()).id, original.id);
  assert.equal((await listMembers()).length, 1);
});

test("simultaneous local confirmations serialize ownership and consume both requests", async () => {
  await seedLocal("alice");
  await seedLocal("bob");
  const alice = await pair("alice");
  const bob = await pair("bob");
  assert.equal(await respondMemberLink(alice.callback, tg, true), "confirmed");
  assert.equal(await respondMemberLink(bob.callback, tg, true), "confirmed");
  const results = await Promise.allSettled([finishMemberLink("alice", alice.ref), finishMemberLink("bob", bob.ref)]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.ok(results.find((result) => result.status === "rejected").reason instanceof DataValidationError);
  const winner = results[0].status === "fulfilled" ? "alice" : "bob";
  assert.equal((await memberByTelegram(tg)).id, winner);
  assert.equal((await getOrCreateTelegramMember(tg)).id, winner);
  assert.equal(await memberLinkStatus("alice"), null);
  assert.equal(await memberLinkStatus("bob"), null);
});

test("native creation and local completion resolve the same identity across both tables", async () => {
  await seedLocal("alice");
  const { ref, callback } = await pair("alice");
  const answers = await Promise.all([respondMemberLink(callback, tg, true), respondMemberLink(callback, tg, true)]);
  assert.deepEqual(answers.sort(), ["confirmed", "expired"]);
  const [link, first, second] = await Promise.allSettled([
    finishMemberLink("alice", ref), getOrCreateTelegramMember(tg), getOrCreateTelegramMember(tg),
  ]);
  assert.equal(first.status, "fulfilled");
  assert.equal(second.status, "fulfilled");
  if (link.status === "rejected") assert.ok(link.reason instanceof DataValidationError);
  const owner = await memberByTelegram(tg);
  assert.equal(owner.id === "alice", link.status === "fulfilled");
  assert.equal(first.value.id, owner.id);
  assert.equal(second.value.id, owner.id);
  assert.equal(await memberLinkStatus("alice"), null);
  const rows = await db.prepare(`SELECT id FROM members WHERE telegram_id = ?
    UNION ALL SELECT member_id AS id FROM member_telegram_links WHERE telegram_id = ?`).all(tg, tg);
  assert.deepEqual(rows, [{ id: owner.id }]);
});

test("a withdrawal and a competing web confirmation cannot both succeed", async () => {
  await seedLocal("alice");
  const { ref, callback } = await pair("alice");
  assert.equal(await respondMemberLink(callback, tg, true), "confirmed");
  const [finish, withdraw] = await Promise.allSettled([
    finishMemberLink("alice", ref), respondMemberLink(callback, tg, false),
  ]);
  assert.equal(withdraw.status, "fulfilled");
  if (finish.status === "fulfilled") {
    assert.equal(withdraw.value, "expired");
    assert.equal((await memberByTelegram(tg)).id, "alice");
  } else {
    assert.ok(finish.reason instanceof DataValidationError);
    assert.equal(withdraw.value, "denied");
    assert.equal(await memberByTelegram(tg), null);
  }
  assert.equal(await memberLinkStatus("alice"), null);
});

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const nextHeaders = require("next/headers");
const { DataValidationError, getDatabase } = require("../lib/db.ts");
const {
  localAccess, logoutMember, currentMember, listMembers, memberByTelegram, getOrCreateTelegramMember,
  startMemberLink, pairMemberLink, respondMemberLink, memberLinkStatus, finishMemberLink, cancelMemberLink,
  startTelegram, pairTelegram, confirmTelegram, checkTelegram,
} = require("../lib/members.ts");

const db = getDatabase();
assert.ok(db.memory);
const secret = "t".repeat(40);
const tg = "1234567890123";
const other = "7000001";
const hash = (value) => createHash("sha256").update(value).digest("hex");

beforeEach((t) => {
  process.env.MEMBER_REGISTRATION = "true";
  process.env.TELEGRAM_BOT_USERNAME = "@example_member_bot";
  process.env.TELEGRAM_WEBHOOK_SECRET = secret;
  const jar = new Map();
  t.mock.method(nextHeaders, "cookies", async () => ({
    get: (key) => jar.get(key), has: (key) => jar.has(key),
    set: (key, value, options) => options.maxAge ? jar.set(key, { value }) : jar.delete(key),
  }));
  listMembers();
  db.exec("DELETE FROM members; DELETE FROM member_attempts; DELETE FROM member_telegram_challenges;");
});

function seedLocal(id) {
  db.prepare(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at)
              VALUES (?, ?, ?, 'salt', 'hash', ?)`).run(id, id, id, new Date().toISOString());
}

function pair(memberId, telegramId = tg) {
  const { url, ref, expiresAt } = startMemberLink(memberId);
  assert.match(url, /^https:\/\/t\.me\/example_member_bot\?start=link_[\w-]{43}$/);
  const start = new URL(url).searchParams.get("start").slice(5);
  assert.deepEqual(memberLinkStatus(memberId), { ref, expiresAt, telegramId: null, confirmed: false });
  const result = pairMemberLink(start, telegramId);
  assert.equal(result.ref, ref);
  assert.match(result.callback, /^[\w-]{43}$/);
  return { ref, expiresAt, start, callback: result.callback };
}

test("link tokens are hashed, single-use and bound to the sender; denial prevents completion", () => {
  seedLocal("alice");
  const { start, ref, callback } = pair("alice");
  const state = db.prepare("SELECT * FROM member_telegram_link_requests").get();
  assert.equal(state.start_hash, hash(start));
  assert.equal(state.callback_hash, hash(callback));
  assert.ok(!Object.values(state).includes(start) && !Object.values(state).includes(callback));
  assert.equal(pairMemberLink(start, other), null);
  assert.equal(respondMemberLink(callback, other, true), "expired");
  assert.equal(respondMemberLink(callback, other, false), "expired");
  assert.throws(() => finishMemberLink("alice", ref), DataValidationError);
  assert.equal(respondMemberLink(callback, tg, false), "denied");
  assert.equal(respondMemberLink(callback, tg, true), "expired");
  assert.equal(memberLinkStatus("alice"), null);
  assert.throws(() => finishMemberLink("alice", ref), DataValidationError);
  assert.equal(memberByTelegram(tg), null);
});

test("replacement, cancellation, withdrawal and five-minute expiry invalidate pending links", (t) => {
  seedLocal("alice");
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const first = pair("alice");
  const second = pair("alice");
  assert.equal(respondMemberLink(first.callback, tg, true), "expired");
  assert.throws(() => cancelMemberLink("alice", first.ref), DataValidationError);
  cancelMemberLink("alice", second.ref);
  assert.equal(respondMemberLink(second.callback, tg, true), "expired");
  const third = pair("alice");
  assert.equal(respondMemberLink(third.callback, tg, true), "confirmed");
  assert.equal(respondMemberLink(third.callback, tg, false), "denied");
  assert.throws(() => finishMemberLink("alice", third.ref), DataValidationError);
  const last = pair("alice");
  assert.equal(last.expiresAt, now + 300_000);
  assert.equal(respondMemberLink(last.callback, tg, true), "confirmed");
  now = last.expiresAt;
  assert.equal(memberLinkStatus("alice"), null);
  assert.equal(respondMemberLink(last.callback, tg, false), "expired");
  assert.throws(() => finishMemberLink("alice", last.ref), DataValidationError);
  assert.equal(memberByTelegram(tg), null);
});

test("native members cannot be claimed or merged, including creation between the two confirmations", async () => {
  seedLocal("alice");
  assert.throws(() => getOrCreateTelegramMember("0123"), DataValidationError);
  const pending = pair("alice");
  assert.equal(respondMemberLink(pending.callback, tg, true), "confirmed");
  const native = getOrCreateTelegramMember(tg);
  assert.deepEqual(getOrCreateTelegramMember(tg), native);
  assert.equal(await currentMember(), null);
  assert.throws(() => startMemberLink(native.id), DataValidationError);
  assert.throws(() => finishMemberLink("alice", pending.ref), DataValidationError);
  const retry = pair("alice");
  assert.equal(respondMemberLink(retry.callback, tg, true), "conflict");
  assert.equal(memberLinkStatus("alice"), null);
  assert.deepEqual(memberByTelegram(tg), native);
  assert.equal(listMembers().length, 2);
});

test("competing local members cannot take an existing mapping or finish each other's request", () => {
  seedLocal("alice");
  seedLocal("bob");
  const alice = pair("alice");
  assert.equal(respondMemberLink(alice.callback, tg, true), "confirmed");
  assert.throws(() => finishMemberLink("bob", alice.ref), DataValidationError);
  const bob = pair("bob");
  assert.equal(respondMemberLink(bob.callback, tg, true), "confirmed");
  finishMemberLink("alice", alice.ref);
  assert.throws(() => finishMemberLink("bob", bob.ref), DataValidationError);
  assert.throws(() => startMemberLink("alice"), DataValidationError);
  assert.equal(respondMemberLink(pair("bob").callback, tg, true), "conflict");
  assert.equal(getOrCreateTelegramMember(tg).id, "alice");
  assert.equal(listMembers().find((m) => m.id === "bob").telegramId, null);
  assert.equal(listMembers().length, 2);
});

test("both confirmations preserve the original local member for Telegram challenge and password login", async () => {
  const credentials = ["Alice", "only-this-site", "127.0.0.1"];
  assert.equal(await localAccess("register", ...credentials), null);
  const original = await currentMember();
  const snapshot = db.prepare("SELECT * FROM members").get();
  const { ref, expiresAt, callback } = pair(original.id);
  assert.equal(respondMemberLink(callback, tg, true), "confirmed");
  assert.equal(respondMemberLink(callback, tg, true), "expired");
  assert.deepEqual(memberLinkStatus(original.id), { ref, expiresAt, telegramId: tg, confirmed: true });
  assert.equal(memberByTelegram(tg), null);
  assert.deepEqual(await currentMember(), original);
  assert.throws(() => finishMemberLink(original.id, "wrong"), DataValidationError);
  finishMemberLink(original.id, ref);
  assert.throws(() => finishMemberLink(original.id, ref), DataValidationError);
  assert.equal(memberLinkStatus(original.id), null);
  assert.deepEqual(db.prepare("SELECT * FROM members").get(), snapshot);
  const linked = { ...original, telegramId: tg };
  assert.deepEqual(memberByTelegram(tg), linked);
  assert.deepEqual(await currentMember(), linked);
  assert.deepEqual(listMembers(), [linked]);
  await logoutMember();
  const login = await startTelegram("127.0.0.1");
  const chat = pairTelegram(new URL(login.url).searchParams.get("start"), tg, secret);
  assert.deepEqual(await checkTelegram(login.ref, chat.code, false), { state: "confirm", telegramId: tg });
  assert.equal(await currentMember(), null);
  assert.equal(confirmTelegram(chat.callback, tg), true);
  assert.deepEqual(await checkTelegram(login.ref, "", false), { state: "done" });
  assert.equal((await currentMember()).id, original.id);
  await logoutMember();
  assert.equal(await localAccess("login", ...credentials), null);
  assert.equal((await currentMember()).id, original.id);
  assert.equal(listMembers().length, 1);
});

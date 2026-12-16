const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const site = "https://portal.example.com";
const bot = "@example_member_bot";
const secret = "offline_webhook_secret_".repeat(2);
const user = { id: 4123456789012, is_bot: false, first_name: "OfflineVisitor", username: "private_test_visitor" };
assert.equal(process.env.DATABASE_PATH, ":memory:", "Preload tests/register.cjs");
process.env.TELEGRAM_PUBLIC_URL = site;
process.env.TELEGRAM_BOT_USERNAME = bot;
process.env.TELEGRAM_WEBHOOK_SECRET = secret;
delete process.env.TELEGRAM_BOT_TOKEN;

const nextHeaders = require("next/headers");
const { getDatabase } = require("../lib/db.ts");
const { currentMember, listMembers } = require("../lib/members.ts");
const { getTelegramStatus } = require("../lib/telegram-ops.ts");
const { POST: auth } = require("../app/member-auth/route.ts");
const { POST: webhook } = require("../app/api/telegram/webhook/route.ts");
const db = getDatabase();
assert.ok(db.memory);
let updateId = 700000;

beforeEach((t) => {
  t.mock.method(globalThis, "fetch", () => assert.fail("Webhook must reply without outbound requests"));
  const jar = new Map();
  t.mock.method(nextHeaders, "cookies", async () => ({
    get: (name) => jar.get(name), has: (name) => jar.has(name),
    set: (name, value, options) => options.maxAge ? jar.set(name, { value, ...options }) : jar.delete(name),
  }));
  listMembers();
  db.exec("DELETE FROM members; DELETE FROM member_attempts; DELETE FROM member_telegram_challenges;");
});

async function post(handler, url, headers, body) {
  const response = await handler(new Request(url, {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
  }));
  assert.equal(response.status, 200);
  return response.json();
}
const browser = (action, fields = {}) => post(auth, `${site}/member-auth`, { origin: site }, { action, ...fields });
// A different request host ensures the button points to the configured public site.
const deliver = (body) => post(webhook, "https://webhook.test/api/telegram/webhook", {
  "X-Telegram-Bot-Api-Secret-Token": secret,
}, body);
function command(text, overrides = {}) {
  return { update_id: ++updateId, message: { chat: { type: "private", id: user.id }, from: user, text, ...overrides } };
}
function click(data, id = user.id) {
  return { update_id: ++updateId, callback_query: {
    id: `callback-${updateId}`, data, from: { ...user, id }, message: { chat: { type: "private", id } },
  } };
}

function status(privateValues = []) {
  const snapshot = { ...getTelegramStatus() };
  const serialized = JSON.stringify(snapshot);
  for (const value of [secret, user.id, user.id + 1, user.first_name, user.username, ...privateValues]) {
    assert.ok(!serialized.includes(String(value)), "Telegram status exposed private data");
  }
  return snapshot;
}

async function pair() {
  const { ref, url } = await browser("start");
  const start = new URL(url).searchParams.get("start");
  assert.ok(start);
  const reply = await deliver(command(`/start ${start}`));
  assert.equal(reply.method, "sendMessage");
  const rows = reply.reply_markup.inline_keyboard;
  const login = rows[0][0].callback_data;
  const deny = rows.flat().find((button) => button.callback_data?.startsWith("deny:"))?.callback_data;
  assert.match(login, /^login:.+$/);
  assert.match(deny, /^deny:.+$/);
  const code = reply.text.match(/本站验证码 (\d{8})/)[1];
  const privateValues = [start, login.slice(6), deny.slice(5)];
  status(privateValues);
  return { ref, code, login, deny, privateValues };
}

test("private start and addressed help offer the configured HTTPS site", async () => {
  for (const text of ["/start", `/help${bot}`]) {
    const reply = await deliver(command(text));
    assert.equal(reply.method, "sendMessage", text);
    assert.equal(reply.chat_id, user.id);
    assert.ok(reply.reply_markup.inline_keyboard.flat().some(({ url }) => url && new URL(url).origin === site), text);
  }
});

test("group, bot, forwarded and differently addressed commands are acknowledged without a reply", async () => {
  for (const update of [
    command("/start", { chat: { type: "group", id: user.id } }),
    command("/start", { from: { ...user, is_bot: true } }),
    command("/start", { forward_origin: { type: "user", sender_user: user } }),
    command("/start@another_bot"), command("/help@another_bot"),
  ]) assert.deepEqual(await deliver(update), { ok: true });
});

test("update_id deduplicates deliveries, not command text", async () => {
  const before = status();
  const first = command("/start");
  assert.equal((await deliver(first)).method, "sendMessage");
  assert.deepEqual(await deliver(first), { ok: true });
  assert.equal((await deliver(command("/start"))).method, "sendMessage");
  const after = status();
  assert.equal(after.processed - before.processed, 2);
  assert.equal(after.duplicates - before.duplicates, 1);
  assert.ok(after.lastUpdateAt);
});

test("the paired user can revoke a code-verified challenge and a later login click cannot revive it", async () => {
  const { ref, code, login, deny, privateValues } = await pair();
  assert.equal((await browser("status", { ref, code })).state, "confirm");
  const before = status(privateValues);
  await deliver(click(deny));
  assert.ok((await browser("status", { ref })).error);
  await deliver(click(login));
  assert.ok((await browser("status", { ref, code })).error);
  assert.equal(await currentMember(), null);
  const after = status(privateValues);
  assert.equal(after.confirmed, before.confirmed);
  assert.equal(after.logins, before.logins);
});

test("another user cannot deny; confirmation and browser login are counted separately and only once", async () => {
  const { ref, code, login, deny, privateValues } = await pair();
  const before = status(privateValues);
  await deliver(click(deny, user.id + 1));
  assert.equal((await browser("status", { ref, code })).state, "confirm");
  const confirmation = click(login);
  assert.equal((await deliver(confirmation)).method, "answerCallbackQuery");
  const confirmed = status(privateValues);
  assert.equal(confirmed.confirmed - before.confirmed, 1);
  assert.equal(confirmed.logins, before.logins);
  assert.equal(confirmed.lastLoginAt, before.lastLoginAt);
  assert.deepEqual(await deliver(confirmation), { ok: true });
  assert.equal((await browser("status", { ref })).state, "done");
  assert.equal((await currentMember()).telegramId, String(user.id));
  const after = status(privateValues);
  assert.equal(after.confirmed, confirmed.confirmed);
  assert.equal(after.duplicates - confirmed.duplicates, 1);
  assert.equal(after.processed, confirmed.processed);
  assert.equal(after.logins - before.logins, 1);
  assert.ok(after.lastUpdateAt);
  assert.ok(after.lastLoginAt);
});

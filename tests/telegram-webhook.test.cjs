const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { db, resetDatabase } = require("./mysql-fixture.cjs");

const site = "https://portal.example.com";
const bot = "@example_member_bot";
const secret = "offline_webhook_secret_".repeat(2);
const user = { id: 4123456789012, is_bot: false, first_name: "OfflineVisitor", username: "private_test_visitor" };
process.env.TELEGRAM_PUBLIC_URL = site;
process.env.TELEGRAM_BOT_USERNAME = bot;
process.env.TELEGRAM_WEBHOOK_SECRET = secret;
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.TELEGRAM_NOTIFY_TOKEN;

const nextHeaders = require("next/headers");
const { currentMember } = require("../lib/members.ts");
const { getTelegramStatus } = require("../lib/telegram-ops.ts");
const { POST: auth } = require("../app/member-auth/route.ts");
const { POST: webhook } = require("../app/api/telegram/webhook/route.ts");
let updateId = 700000;

beforeEach(async (t) => {
  await resetDatabase();
  t.mock.method(globalThis, "fetch", () => assert.fail("Webhook must reply without outbound requests"));
  const jar = new Map();
  t.mock.method(nextHeaders, "cookies", async () => ({
    get: (name) => jar.get(name), has: (name) => jar.has(name),
    set: (name, value, options) => options.maxAge ? jar.set(name, { value, ...options }) : jar.delete(name),
  }));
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

async function status(privateValues = []) {
  const snapshot = await getTelegramStatus();
  const receipts = await db.prepare("SELECT * FROM telegram_receipts").all();
  const activity = await db.prepare("SELECT * FROM telegram_activity").all();
  const serialized = JSON.stringify({ snapshot, receipts, activity });
  for (const value of [secret, user.id, user.id + 1, user.first_name, user.username, ...privateValues]) {
    assert.ok(!serialized.includes(String(value)), "Telegram status or operational logs exposed private data");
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
  await status(privateValues);
  return { ref, code, login, deny, privateValues };
}

test("webhook limits actual streamed bytes and rejects malformed UTF-8 before recording an update", async () => {
  const body = Buffer.from(JSON.stringify(command("/start")).padEnd(1_048_576));
  const send = (chunks, headers = {}) => webhook(new Request(`${site}/api/telegram/webhook`, {
    method: "POST", duplex: "half",
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret, ...headers },
    body: new ReadableStream({ start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    } }),
  }));
  const before = await status();
  for (const [chunks, headers, expected] of [
    [[body, Buffer.from(" ")], {}, 413],
    [[body.subarray(0, 524288), body.subarray(524288), Buffer.from(" ")], { "content-length": "64" }, 413],
    [[Buffer.from('{"update_id":1,"text":"'), Buffer.from([0xff]), Buffer.from('"}')], {}, 400],
  ]) {
    const response = await send(chunks, headers);
    assert.equal(response.status, expected);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(await response.text(), "");
  }
  assert.deepEqual(await status(), before);
  const accepted = await send([body.subarray(0, 40), body.subarray(40)]);
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).method, "sendMessage");
  assert.equal((await status()).processed, 1);
});

test("database failures return no details and the update can be delivered again", async t => {
  const update = command("/start");
  const fail = t.mock.method(db, "transaction", async () => { throw new Error("private database details"); });
  const response = await webhook(new Request(`${site}/api/telegram/webhook`, {
    method: "POST", body: JSON.stringify(update),
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret },
  }));
  fail.mock.restore();
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(await response.text(), "");
  assert.equal((await deliver(update)).method, "sendMessage");
});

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
  const before = await status();
  const first = command("/start");
  assert.equal((await deliver(first)).method, "sendMessage");
  assert.deepEqual(await deliver(first), { ok: true });
  assert.equal((await deliver(command("/start"))).method, "sendMessage");
  const after = await status();
  assert.equal(after.processed - before.processed, 2);
  assert.equal(after.duplicates - before.duplicates, 1);
  assert.ok(after.lastUpdateAt);
});

test("the paired user can revoke a code-verified challenge and a later login click cannot revive it", async () => {
  const { ref, code, login, deny, privateValues } = await pair();
  assert.equal((await browser("status", { ref, code })).state, "confirm");
  const before = await status(privateValues);
  await deliver(click(deny));
  assert.ok((await browser("status", { ref })).error);
  await deliver(click(login));
  assert.ok((await browser("status", { ref, code })).error);
  assert.equal(await currentMember(), null);
  const after = await status(privateValues);
  assert.equal(after.denied - before.denied, 1);
  assert.equal(after.confirmed, before.confirmed);
  assert.equal(after.logins, before.logins);
});

test("another user cannot deny; confirmation and browser login are counted separately and only once", async () => {
  const { ref, code, login, deny, privateValues } = await pair();
  const before = await status(privateValues);
  await deliver(click(deny, user.id + 1));
  assert.equal((await browser("status", { ref, code })).state, "confirm");
  const confirmation = click(login);
  assert.equal((await deliver(confirmation)).method, "answerCallbackQuery");
  const confirmed = await status(privateValues);
  assert.equal(confirmed.confirmed - before.confirmed, 1);
  assert.equal(confirmed.logins, before.logins);
  assert.equal(confirmed.lastLoginAt, before.lastLoginAt);
  assert.deepEqual(await deliver(confirmation), { ok: true });
  assert.equal((await browser("status", { ref })).state, "done");
  assert.equal((await currentMember()).telegramId, String(user.id));
  const after = await status(privateValues);
  assert.equal(after.confirmed, confirmed.confirmed);
  assert.equal(after.duplicates - confirmed.duplicates, 1);
  assert.equal(after.processed, confirmed.processed);
  assert.equal(after.logins - before.logins, 1);
  assert.ok(after.lastUpdateAt);
  assert.ok(after.lastLoginAt);
});

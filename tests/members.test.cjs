const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { scryptSync } = require("node:crypto");
const nextHeaders = require("next/headers");
const { getDatabase } = require("../lib/db.ts");
const { currentMember, listMembers, memberDestination } = require("../lib/members.ts");
const { POST: auth } = require("../app/member-auth/route.ts");
const { POST: webhook } = require("../app/api/telegram/webhook/route.ts");

const db = getDatabase();
assert.ok(db.memory);
const origin = "https://members.test";
const secret = "s".repeat(40);
const id = 1234567890123;
let jar;

beforeEach((t) => {
  process.env.MEMBER_REGISTRATION = "false";
  process.env.TELEGRAM_BOT_USERNAME = "@example_member_bot";
  process.env.TELEGRAM_WEBHOOK_SECRET = secret;
  jar = new Map();
  t.mock.method(nextHeaders, "cookies", async () => ({
    get: (name) => jar.get(name), has: (name) => jar.has(name),
    set: (name, value, options) => options.maxAge ? jar.set(name, { value, ...options }) : jar.delete(name),
  }));
  listMembers();
  db.exec("DELETE FROM members; DELETE FROM member_attempts; DELETE FROM member_telegram_challenges;");
});

function post(body, from = origin) {
  const form = typeof body === "string";
  return auth(new Request(`${origin}/member-auth`, {
    method: "POST", headers: { origin: from, "content-type": form ? "application/x-www-form-urlencoded" : "application/json" },
    body: form ? body : JSON.stringify(body),
  }));
}
const call = (action, fields = {}) => post({ action, ...fields }).then((r) => r.json());
let updateId = 0;
function update(body, key = secret) {
  return webhook(new Request(`${origin}/api/telegram/webhook`, {
    method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": key, "Content-Type": "application/json" },
    body: JSON.stringify({ update_id: ++updateId, ...body }),
  }));
}
function message(url, type = "private") {
  return { message: { chat: { type, id }, from: { id, is_bot: false }, text: `/start ${new URL(url).searchParams.get("start")}` } };
}
function callback(data, user = id) {
  return update({ callback_query: { data, id: "callback", from: { id: user, is_bot: false },
    message: { chat: { id: user, type: "private" } } } }).then((r) => r.json());
}
async function pair(url) {
  const reply = await (await update(message(url))).json();
  assert.equal(reply.method, "sendMessage");
  return { text: reply.text, code: reply.text.match(/本站验证码 (\d{8})/)[1], button: reply.reply_markup.inline_keyboard[0][0].callback_data };
}

test("member login is opt-in, same-origin, and limited to internal destinations", async () => {
  delete process.env.TELEGRAM_WEBHOOK_SECRET;
  assert.equal((await update({})).status, 503);
  assert.match((await call("start")).error, /未配置/);
  const fields = { name: "demo", password: "only-this-site" };
  for (const action of ["register", "login"]) assert.match((await call(action, fields)).error, /未开放/);
  assert.equal((await post("action=logout", "https://other.test")).status, 403);
  assert.equal((await post({ action: "register", ...fields }, "null")).status, 403);
  for (const path of ["/me", "/bills", "/claim?station=st-2_3"]) assert.equal(memberDestination(path), path);
  for (const path of ["//other.test", "/admin", "/claim?station=a&next=/", "/claim?station=%2F", "/bills#x"]) {
    assert.equal(memberDestination(path), "/me");
  }
});

test("local scrypt login uses a distinct revocable expiring member session", async () => {
  process.env.MEMBER_REGISTRATION = "true";
  const fields = { name: "LocalDemo", password: "only-this-site" };
  jar.set("ccmax_admin_session", { value: "unrelated" });
  assert.equal(await currentMember(), null);
  assert.equal((await call("register", fields)).state, "done");
  const member = await currentMember();
  assert.equal(member.name, fields.name);
  assert.equal(member.telegramId, null);
  assert.deepEqual(Object.keys(member).sort(), ["id", "lastActiveAt", "name", "telegramId"]);
  assert.deepEqual(listMembers(), [member]);
  const row = db.prepare("SELECT * FROM members").get();
  assert.equal(row.password_hash, scryptSync(fields.password, row.password_salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 }).toString("hex"));
  const [key, cookie] = [...jar].find(([name]) => name.endsWith("ccmax_member"));
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.sameSite, "lax");
  assert.notEqual(db.prepare("SELECT session_hash FROM member_sessions").get().session_hash, cookie.value);
  const logout = await post("action=logout");
  assert.equal(logout.status, 303);
  assert.equal(logout.headers.get("location"), "/me");
  assert.equal(jar.size, 1);
  assert.ok(jar.has("ccmax_admin_session"));
  jar.set(key, cookie);
  assert.equal(await currentMember(), null);
  assert.match((await call("register", { ...fields, name: "localdemo" })).error, /已被使用/);
  assert.match((await call("login", { ...fields, password: "incorrect-password" })).error, /不正确/);
  assert.equal((await call("login", fields)).state, "done");
  assert.equal((await currentMember()).id, member.id);
  assert.notEqual(jar.get(key).value, cookie.value);
  db.exec("UPDATE member_sessions SET expires_at = 0");
  assert.equal(await currentMember(), null);
});

test("login attempts are limited per normalized member name", async () => {
  process.env.MEMBER_REGISTRATION = "true";
  const fields = { name: "UserLimit", password: "incorrect-password" };
  for (let i = 0; i < 8; i++) assert.match((await call("login", fields)).error, /不正确/);
  assert.match((await call("login", { ...fields, name: "userlimit" })).error, /频繁/);
  assert.equal(await currentMember(), null);
});

test("Telegram requires private /start, original browser, chat code and same-user confirmation", async () => {
  const { ref, url } = await call("start");
  assert.match(url, /^https:\/\/t\.me\/example_member_bot\?start=[\w-]{43}$/);
  assert.equal((await update(message(url), "x".repeat(secret.length))).status, 403);
  assert.deepEqual(await (await update(message(url, "group"))).json(), { ok: true });
  assert.equal((await call("status", { ref })).state, "waiting");
  const { text, code, button } = await pair(url);
  assert.ok(text.includes(ref));
  assert.equal((await (await update(message(url))).json()).reply_markup, undefined);
  assert.match((await callback(button, id + 1)).text, /失效/);
  const original = jar;
  jar = new Map();
  assert.match((await call("status", { ref, code })).error, /失效/);
  jar = original;
  assert.deepEqual(await call("status", { ref, code }), { state: "confirm", telegramId: String(id) });
  assert.equal(await currentMember(), null);
  assert.match((await callback(button)).text, /^已确认/);
  assert.match((await callback(button)).text, /失效/);
  const previous = new Map(jar);
  assert.equal((await call("status", { ref })).state, "done");
  const member = await currentMember();
  assert.equal(member.telegramId, String(id));
  jar = previous;
  assert.match((await call("status", { ref, code })).error, /失效/);
  assert.equal(await currentMember(), null);

  const second = await call("start");
  const chat = await pair(second.url);
  await callback(chat.button);
  assert.deepEqual(await call("status", { ref: second.ref }), { state: "code" });
  assert.equal(await currentMember(), null);
  assert.equal((await call("status", { ref: second.ref, code: chat.code })).state, "done");
  assert.equal((await currentMember()).id, member.id);
  assert.equal(listMembers().length, 1);
});

test("Telegram challenges expire, can be cancelled and fail closed after five invalid codes", async () => {
  const first = await call("start");
  db.exec("UPDATE member_telegram_challenges SET expires_at = 0");
  assert.match((await call("status", { ref: first.ref })).error, /失效/);
  const second = await call("start");
  assert.equal((await call("cancel", { ref: second.ref })).state, "cancelled");
  assert.equal((await (await update(message(second.url))).json()).reply_markup, undefined);
  const { ref, url } = await call("start");
  const { code, button } = await pair(url);
  const wrong = { ref, code: code === "00000000" ? "11111111" : "00000000" };
  for (let i = 0; i < 4; i++) assert.match((await call("status", wrong)).hint, /不正确/);
  assert.match((await call("status", wrong)).error, /次数过多/);
  assert.match((await callback(button)).text, /失效/);
  assert.equal(await currentMember(), null);
  assert.deepEqual(listMembers(), []);
});

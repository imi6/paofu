const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { createHash, scryptSync } = require("node:crypto");
const nextHeaders = require("next/headers");
const { fingerprint } = require("../lib/field-vault.cjs");
const { currentMember, listMembers, localAccess, logoutMember, memberDestination, checkTelegram, resetMemberPassword } = require("../lib/members.ts");
const telegramOps = require("../lib/telegram-ops.ts");
const { POST: auth } = require("../app/member-auth/route.ts");
const { POST: webhook } = require("../app/api/telegram/webhook/route.ts");

const origin = "https://members.test";
const secret = "s".repeat(40);
const id = 1234567890123;
let jar;

beforeEach(async (t) => {
  await resetDatabase();
  process.env.MEMBER_REGISTRATION = "false";
  process.env.TELEGRAM_PUBLIC_URL = origin;
  process.env.TELEGRAM_BOT_USERNAME = "@example_member_bot";
  process.env.TELEGRAM_WEBHOOK_SECRET = secret;
  jar = new Map();
  t.mock.method(nextHeaders, "cookies", async () => ({
    get: (name) => jar.get(name), has: (name) => jar.has(name),
    set: (name, value, options) => options.maxAge ? jar.set(name, { value, ...options }) : jar.delete(name),
  }));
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
  const fields = { name: "demo", password: "only-this-site-password" };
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
  const fields = { name: "LocalDemo", password: "only-this-site-password" };
  jar.set("ccmax_admin_session", { value: "unrelated" });
  assert.equal(await currentMember(), null);
  assert.equal((await call("register", fields)).state, "done");
  const member = await currentMember();
  assert.equal(member.name, fields.name);
  assert.equal(member.telegramId, null);
  assert.deepEqual(Object.keys(member).sort(), ["id", "lastActiveAt", "name", "telegramId"]);
  assert.deepEqual(await listMembers(), [member]);
  const row = await db.prepare("SELECT * FROM members").get();
  const derived = scryptSync(fields.password, row.password_salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 }).toString("hex");
  assert.equal(row.password_hash, "p1:" + fingerprint("password", JSON.stringify([member.id, row.password_salt, derived])));
  const [key, cookie] = [...jar].find(([name]) => name.endsWith("ccmax_member"));
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.sameSite, "lax");
  assert.notEqual((await db.prepare("SELECT session_hash FROM member_sessions").get()).session_hash, cookie.value);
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
  await db.exec("UPDATE member_sessions SET expires_at = 0");
  assert.equal(await currentMember(), null);
});

test("admin password reset updates the hash, revokes sessions and invalidates the old password", async () => {
  process.env.MEMBER_REGISTRATION = "true";
  const fields = { name: "ResetDemo", password: "only-this-site-password" };
  assert.equal((await call("register", fields)).state, "done");
  const member = await currentMember();
  assert.ok(member);
  const newPassword = "brand-new-site-password-123";
  await assert.rejects(resetMemberPassword(member.id, "short"), /15–128/);
  await resetMemberPassword(member.id, newPassword);
  assert.equal(await currentMember(), null);
  const row = await db.prepare("SELECT * FROM members WHERE id=?").get(member.id);
  const derived = scryptSync(newPassword, row.password_salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 }).toString("hex");
  assert.equal(row.password_hash, "p1:" + fingerprint("password", JSON.stringify([member.id, row.password_salt, derived])));
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM member_sessions WHERE member_id=?").get(member.id)).count, 0);
  assert.equal(await localAccess("login", "ResetDemo", fields.password, "127.0.0.10"), "会员名、邮箱或密码不正确。");
  assert.deepEqual(await localAccess("login", "ResetDemo", newPassword, "127.0.0.11"), { state: "done" });
  assert.equal((await currentMember()).id, member.id);
});

test("registration requires 15–128 characters, migrated shorter passwords work only with p1 protection", async () => {
  process.env.MEMBER_REGISTRATION = "true";
  const name = "LegacyUser";
  for (const password of ["only-this-site", "x".repeat(129), "🙂".repeat(14), " ".repeat(15)]) {
    assert.match((await call("register", { name, password })).error, /15–128/);
  }
  assert.equal((await call("register", { name, password: "a".repeat(15) })).state, "done");
  await logoutMember();
  const { id, password_salt: salt } = await db.prepare("SELECT * FROM members").get();
  const password = "only-this-site";
  const derived = scryptSync(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 }).toString("hex");
  const save = db.prepare("UPDATE members SET password_hash = ? WHERE id = ?");
  await save.run(derived, id);
  assert.match((await call("login", { name, password })).error, /不正确/);
  assert.equal(await currentMember(), null);
  await save.run("p1:" + fingerprint("password", JSON.stringify([id, salt, derived])), id);
  assert.deepEqual(await call("login", { name, password }), { state: "done" });
  assert.equal((await currentMember()).id, id);
  assert.equal((await call("register", { name: "MaxPass", password: "x".repeat(128) })).state, "done");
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
  assert.equal((await listMembers()).length, 1);
});

test("Telegram challenges expire, can be cancelled and fail closed after five invalid codes", async () => {
  const first = await call("start");
  await db.exec("UPDATE member_telegram_challenges SET expires_at = 0");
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
  assert.deepEqual(await listMembers(), []);
});

test("parallel requests reserve the final name and IP slots only once and windows expire", async () => {
  process.env.MEMBER_REGISTRATION = "true";
  const bucket = (key) => createHash("sha256").update(key).digest("hex");
  const now = Date.now();
  const ip = "127.0.0.1";
  const password = "only-this-site-password";
  await db.prepare("INSERT INTO member_attempts (bucket, attempts, expires_at) VALUES (?, 7, ?), (?, 4, ?)")
    .run(bucket("login:name:alice"), now + 900_000, bucket(`register:ip:${ip}`), now + 900_000);
  const logins = await Promise.all(["ALICE", "Alice", "alice"].map((name, i) =>
    localAccess("login", name, password, `127.0.0.${i + 1}`)));
  assert.equal(logins.filter((error) => /频繁/.test(error)).length, 2);
  assert.equal(logins.filter((error) => /不正确/.test(error)).length, 1);
  const registrations = await Promise.all(["Bob", "Carol", "Dave"].map((name) =>
    localAccess("register", name, password, ip)));
  assert.equal(registrations.filter((error) => /频繁/.test(error)).length, 2);
  assert.equal(registrations.filter((error) => error === null).length, 1);
  await db.exec("UPDATE member_attempts SET expires_at = 0");
  assert.match(await localAccess("login", "Alice", password, ip), /不正确/);
});

test("concurrent normalized registrations issue one session and a fresh login replaces it", async () => {
  process.env.MEMBER_REGISTRATION = "true";
  const password = "only-this-site-password";
  const results = await Promise.all(["Alice", "ALICE"].map((name) => localAccess("register", name, password, "127.0.0.1")));
  assert.equal(results.filter((error) => error === null).length, 1);
  assert.equal(results.filter((error) => /已被使用/.test(error)).length, 1);
  assert.equal((await listMembers()).length, 1);
  const previous = new Map(jar);
  const member = await currentMember();
  assert.equal(await localAccess("login", "alice", password, "127.0.0.1"), null);
  assert.equal((await currentMember()).id, member.id);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM member_sessions").get()).n, 1);
  jar = previous;
  assert.equal(await currentMember(), null);
});

test("logout while a password is being checked prevents an in-flight session rotation", async (t) => {
  process.env.MEMBER_REGISTRATION = "true";
  const credentials = ["Alice", "only-this-site-password", "127.0.0.1"];
  assert.equal(await localAccess("register", ...credentials), null);
  await call("start");
  const crypto = require("node:crypto");
  const derive = crypto.scrypt;
  // Keep real scrypt, but commit the competing logout before its callback can issue a new session.
  t.mock.method(crypto, "scrypt", (password, salt, length, options, done) => {
    derive(password, salt, length, options, (err, key) => {
      if (err) return done(err);
      logoutMember().then(() => done(null, key), done);
    });
  });
  assert.match(await localAccess("login", ...credentials), /失效/);
  assert.equal(await currentMember(), null);
  assert.equal(jar.size, 0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM member_sessions").get()).n, 0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM member_telegram_challenges").get()).n, 0);
});

test("Telegram completion rolls back with the login receipt and concurrent polls can only issue once", async (t) => {
  const { ref, url } = await call("start");
  const { code, button } = await pair(url);
  assert.match((await callback(button)).text, /^已确认/);
  const original = new Map(jar);
  const record = telegramOps.recordTelegramLogin;
  const fail = t.mock.method(telegramOps, "recordTelegramLogin", async (username) => {
    await record(username);
    throw new Error("receipt rollback");
  });
  await assert.rejects(checkTelegram(ref, code, false), /receipt rollback/);
  fail.mock.restore();
  assert.deepEqual(jar, original);
  assert.deepEqual(await listMembers(), []);
  assert.equal((await telegramOps.getTelegramStatus()).logins, 0);
  const results = await Promise.all([1, 2, 3].map(() => checkTelegram(ref, code, false)));
  assert.equal(results.filter((result) => result.state === "done").length, 1);
  assert.equal(results.filter((result) => /失效/.test(result.error)).length, 2);
  assert.equal((await currentMember()).telegramId, String(id));
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM member_sessions").get()).n, 1);
  assert.equal((await telegramOps.getTelegramStatus()).logins, 1);
});

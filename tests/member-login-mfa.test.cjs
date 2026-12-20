const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const headers = require("next/headers");
const { POST } = require("../app/member-auth/route.ts");
const { beginEnrollment, confirmEnrollment, disableMfa } = require("../lib/member-mfa.ts");
const { currentMember, logoutMember, pairTelegram, confirmTelegram } = require("../lib/members.ts");
const { totpCode } = require("../lib/totp.ts");
const telegram = require("../lib/telegram-ops.ts");
const turnstile = require("../lib/turnstile.ts");
const events = require("../lib/security-events.ts");

const credentials = { name: "LoginMember", password: "a long test password" };
const tg = "1234567890123";
const secret = "t".repeat(40);
const origin = "https://members.test";
let jar, now;

test.beforeEach(async (t) => {
  await resetDatabase();
  process.env.MEMBER_REGISTRATION = "true";
  process.env.TELEGRAM_PUBLIC_URL = origin;
  process.env.TELEGRAM_BOT_USERNAME = "@example_member_bot";
  process.env.TELEGRAM_WEBHOOK_SECRET = secret;
  now = Date.now();
  t.mock.method(Date, "now", () => now);
  jar = new Map();
  t.mock.method(headers, "cookies", async () => ({
    get: (key) => jar.get(key), has: (key) => jar.has(key),
    set: (key, value, options) => options.maxAge ? jar.set(key, { value, ...options }) : jar.delete(key),
  }));
});

async function call(action, fields = {}) {
  const response = await POST(new Request(`${origin}/member-auth`, {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ action, ...fields }),
  }));
  assert.equal(response.headers.get("cache-control"), "no-store");
  return response.json();
}

async function enroll() {
  assert.deepEqual(await call("register", credentials), { state: "done" });
  const { id } = await currentMember();
  const { secret } = await beginEnrollment(id);
  const recovery = await confirmEnrollment(id, totpCode(secret, now));
  assert.equal(await currentMember(), null);
  now += 60_000;
  return { id, recovery, code: totpCode(secret, now) };
}

async function challenge() {
  assert.deepEqual(await call("login", credentials), { state: "mfa" });
  assert.equal(await currentMember(), null);
  assert.equal(jar.size, 1);
  const [cookie] = jar.values();
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.sameSite, "lax");
  assert.equal(cookie.maxAge, 300);
  const row = await db.prepare("SELECT * FROM member_mfa_challenges").get();
  assert.equal(row.challenge_hash, createHash("sha256").update(cookie.value).digest("hex"));
  assert.equal(row.expires_at, now + 300_000);
  return new Map(jar);
}

async function noLogin() {
  assert.equal(await currentMember(), null);
  assert.equal(await db.prepare("SELECT 1 FROM member_sessions").get(), undefined);
  assert.equal(await db.prepare("SELECT 1 FROM member_mfa_challenges").get(), undefined);
}

test("Turnstile gates all three entry actions before any work and never gates polling, MFA or cancellation", async (t) => {
  const audit = t.mock.method(events, "securityEvent", async () => {});
  const cf = t.mock.method(turnstile, "verifyTurnstile", async () => false);
  for (const action of ["register", "login", "start"]) {
    assert.match((await call(action, { ...credentials, turnstileToken: "sample" })).error, /人机验证/);
  }
  await call("status", { ref: "abcd" });
  await call("mfa", { code: "123456" });
  await call("cancelMfa");
  assert.equal(cf.mock.callCount(), 3);
  for (const { arguments: args } of cf.mock.calls) assert.deepEqual(args.slice(0, 2), ["sample", "member_auth"]);
  assert.equal(audit.mock.calls.filter((c) => c.arguments[0] === "cf.reject").length, 3);
  assert.equal(await db.prepare("SELECT 1 FROM member_attempts").get(), undefined);
  assert.equal(jar.size, 0);
});

test("password login is browser-bound; parallel OTP submissions issue one session and steps cannot be replayed", async (t) => {
  const { id, code, recovery } = await enroll();
  const audit = t.mock.method(events, "securityEvent", async () => {});
  const original = await challenge();
  jar = new Map();
  assert.match((await call("mfa", { code })).error, /失效/);
  assert.equal(await db.prepare("SELECT 1 FROM member_sessions").get(), undefined);
  jar = new Map(original);
  const results = await Promise.all([1, 2, 3].map(() => call("mfa", { code })));
  assert.equal(results.filter((result) => result.state === "done").length, 1);
  assert.equal(results.filter((result) => /失效/.test(result.error)).length, 2);
  assert.equal((await currentMember()).id, id);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM member_sessions").get()).n, 1);
  assert.equal(audit.mock.calls.filter((c) => c.arguments[0] === "member.ok").length, 1);
  await logoutMember();
  jar = original;
  assert.match((await call("mfa", { code: recovery[0] })).error, /失效/);
  await challenge();
  assert.match((await call("mfa", { code })).hint, /不正确/);
  assert.deepEqual(await call("mfa", { code: recovery[0] }), { state: "done" });
  await challenge();
  assert.match((await call("mfa", { code: recovery[0] })).hint, /不正确/);
  assert.equal(await currentMember(), null);
});

test("cancel, logout, expiry, replacement and disabling a factor revoke outstanding proofs", async () => {
  const { id, recovery } = await enroll();
  for (const revoke of [
    async () => assert.deepEqual(await call("cancelMfa"), { state: "cancelled" }),
    () => logoutMember(),
    async () => { now += 300_000; },
    () => call("start"),
    () => call("login", { ...credentials, password: "different password" }),
    () => disableMfa(id, recovery[1]),
  ]) {
    const saved = await challenge();
    await revoke();
    jar = saved;
    assert.match((await call("mfa", { code: recovery[0] })).error, /失效/);
    await noLogin();
  }
});

test("five failed attempts persist both counters, exhaust the challenge and enforce account cooldown on a fresh one", async () => {
  const { recovery } = await enroll();
  const stale = await challenge();
  for (let failures = 1; failures <= 4; failures++) {
    assert.match((await call("mfa", { code: "incorrect" })).hint, /不正确/);
    assert.equal((await db.prepare("SELECT failures FROM member_mfa_challenges").get()).failures, failures);
  }
  assert.match((await call("mfa", { code: "incorrect" })).error, /次数过多/);
  assert.equal(jar.size, 0);
  jar = stale;
  assert.match((await call("mfa", { code: recovery[0] })).error, /失效/);
  await noLogin();
  await challenge();
  assert.match((await call("mfa", { code: recovery[0] })).hint, /不正确/);
  assert.equal(await currentMember(), null);
});

test("linked Telegram login defers receipt until recovery, rolling back consumption and session together", async (t) => {
  const { id, recovery } = await enroll();
  await db.prepare("INSERT INTO member_telegram_links (member_id, telegram_id) VALUES (?, ?)").run(id, tg);
  const old = await challenge();
  const { ref, url } = await call("start");
  const chat = await pairTelegram(new URL(url).searchParams.get("start"), tg, secret);
  assert.equal(await confirmTelegram(chat.callback, tg), true);
  assert.deepEqual(await call("status", { ref, code: chat.code }), { state: "mfa" });
  assert.match((await call("status", { ref, code: chat.code })).error, /失效/);
  const pending = new Map(jar);
  jar = old;
  assert.match((await call("mfa", { code: recovery[0] })).error, /失效/);
  jar = pending;
  assert.equal(await currentMember(), null);
  assert.equal((await telegram.getTelegramStatus()).logins, 0);
  const fail = t.mock.method(telegram, "recordTelegramLogin", async () => { throw new Error("receipt rollback"); });
  await assert.rejects(call("mfa", { code: recovery[0] }), /receipt rollback/);
  fail.mock.restore();
  assert.equal(await db.prepare("SELECT 1 FROM member_sessions").get(), undefined);
  assert.deepEqual(await call("mfa", { code: recovery[0] }), { state: "done" });
  assert.equal((await currentMember()).id, id);
  assert.equal((await telegram.getTelegramStatus()).logins, 1);
  assert.equal(await db.prepare("SELECT 1 FROM member_mfa_challenges").get(), undefined);
});

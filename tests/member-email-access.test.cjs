const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const headers = require("next/headers");
const { currentMember, localAccess, logoutMember } = require("../lib/members.ts");
const { beginEnrollment, confirmEnrollment } = require("../lib/member-mfa.ts");
const { totpCode } = require("../lib/totp.ts");
const { getRegistrationPolicy, saveRegistrationPolicy } = require("../lib/registration-settings.ts");
const { parseEmail } = require("../lib/email-policy.ts");
const { issueRegistrationCode } = require("../lib/registration-codes.ts");
const mail = require("../lib/registration-mail.ts");

const password = "member test password";
const ip = "127.0.0.1";
const email = "alice@example.test";
const register = (name, proof) => localAccess("register", name, password, ip, proof);
const login = (name, pass = password) => localAccess("login", name, pass, ip);
async function setPolicy(changes) {
  await saveRegistrationPolicy({ ...await getRegistrationPolicy(), ...changes }, "test");
}

beforeEach(async (t) => {
  await resetDatabase();
  process.env.MEMBER_REGISTRATION = "true";
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  t.mock.method(mail, "sendRegistrationCode", async () => {});
  const jar = new Map();
  t.mock.method(headers, "cookies", async () => ({
    get: (key) => jar.get(key), has: (key) => jar.has(key),
    set: (key, value, options) => options.maxAge ? jar.set(key, { value, ...options }) : jar.delete(key),
  }));
});

test("closing registration preserves password login by member name and email", async () => {
  assert.equal(await register("Alice", { email }), null);
  const { id } = await currentMember();
  await logoutMember();
  await setPolicy({ registrationOpen: false });
  assert.match(await register("Bob"), /未开放/);
  for (const key of ["alice", "ALICE+tag@example.test"]) {
    assert.match(await login(key, "incorrect password"), /不正确/);
    assert.equal(await currentMember(), null);
    assert.equal(await login(key), null);
    assert.equal((await currentMember()).id, id);
    await logoutMember();
  }
});

test("email login requires the member's second factor before issuing a session", async () => {
  assert.equal(await register("Alice", { email }), null);
  const { id } = await currentMember();
  const { secret } = await beginEnrollment(id);
  await confirmEnrollment(id, totpCode(secret, Date.now()));
  assert.deepEqual(await login(email), { state: "mfa" });
  assert.equal(await currentMember(), null);
  assert.equal(await db.prepare("SELECT 1 FROM member_sessions").get(), undefined);
  assert.equal((await db.prepare("SELECT member_id FROM member_mfa_challenges").get()).member_id, id);
});

test("concurrent mailbox aliases commit only the winning member, email and session", async () => {
  const results = await Promise.all([
    register("Alice", { email: "A.lice+tag@googlemail.com" }),
    register("Bob", { email: "alice@gmail.com" }),
  ]);
  const winner = results.indexOf(null);
  assert.notEqual(winner, -1);
  assert.match(results[1 - winner], /邮箱已被使用/);
  const { id, name } = await currentMember();
  assert.equal(name, ["Alice", "Bob"][winner]);
  assert.deepEqual(await db.prepare("SELECT id FROM members").all(), [{ id }]);
  assert.deepEqual(await db.prepare("SELECT member_id, verified_at FROM member_emails").all(), [{ member_id: id, verified_at: null }]);
  assert.deepEqual(await db.prepare("SELECT member_id FROM member_sessions").all(), [{ member_id: id }]);
});

test("only unrestricted optional registration accepts a missing email", async () => {
  assert.equal(await register("NoEmail"), null);
  await logoutMember();
  await setPolicy({ emailMode: "required" });
  assert.match(await register("Alice"), /填写邮箱/);
  await setPolicy({ emailMode: "optional", denyDomains: ["blocked.test"] });
  assert.match(await register("Alice", { email: "  " }), /填写邮箱/);
  assert.match(await register("Alice", { email: "a@sub.blocked.test" }), /后缀/);
  await setPolicy({ emailMode: "optional", denyDomains: [], allowDomains: ["example.test"] });
  assert.match(await register("Alice"), /填写邮箱/);
  assert.match(await register("Alice", { email: "a@notexample.test" }), /后缀/);
  assert.equal(await register("Alice", { email }), null);
});

test("verified registration requires the mailed code and consumes it on success", async () => {
  await setPolicy({ emailMode: "verified" });
  const emailRef = await issueRegistrationCode(parseEmail(email));
  const { calls } = mail.sendRegistrationCode.mock;
  assert.equal(calls.length, 1);
  const [address, emailCode] = calls[0].arguments;
  assert.equal(address, email);
  assert.match(emailCode, /^\d{6}$/);
  assert.match(await register("Alice", { email, emailRef }), /验证码/);
  assert.equal(await currentMember(), null);
  assert.equal(await db.prepare("SELECT 1 FROM members").get(), undefined);
  assert.equal(await register("Alice", { email, emailRef, emailCode }), null);
  const { id } = await currentMember();
  assert.ok(await db.prepare("SELECT 1 FROM member_emails WHERE member_id = ? AND verified_at IS NOT NULL").get(id));
  assert.equal(await db.prepare("SELECT 1 FROM member_email_codes").get(), undefined);
});

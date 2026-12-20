const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const headers = require("next/headers");
const { DataValidationError } = require("../lib/db.ts");
const bindings = require("@/lib/station-bindings");
const { checkMemberMfa, currentMember, localAccess, logoutMember } = require("../lib/members.ts");
const { beginEnrollment, confirmEnrollment } = require("../lib/member-mfa.ts");
const { totpCode } = require("../lib/totp.ts");
const { getRegistrationPolicy, saveRegistrationPolicy } = require("../lib/registration-settings.ts");

const password = "only for this site";
const ip = "127.0.0.1";
const email = "alice@example.test";
const accountId = "Desk-42";
const alias = `#${accountId}`;
const login = (name, pass = password) => localAccess("login", name, pass, ip);

async function setPolicy(changes) {
  await saveRegistrationPolicy({ ...await getRegistrationPolicy(), ...changes }, "admin");
}

beforeEach(async (t) => {
  await resetDatabase();
  await setPolicy({ localEnabled: true, registrationOpen: true, emailMode: "required" });
  const jar = new Map();
  t.mock.method(headers, "cookies", async () => ({
    get: (key) => jar.get(key), has: (key) => jar.has(key),
    set: (key, value, options) => options.maxAge ? jar.set(key, { value, ...options }) : jar.delete(key),
  }));
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected HTTP request"); });
  t.mock.method(bindings, "lookupBindingLogin", async (id) => {
    if (id === "bad id") throw new DataValidationError("Invalid station account ID");
    return id === accountId ? "alice" : null;
  });
  assert.equal(await localAccess("register", "Alice", password, ip, { email }), null);
});

test("only explicit # sign-in resolves the approved alias, using the site password and existing member", async () => {
  const { id } = await currentMember();
  await logoutMember();
  assert.match(await localAccess("register", alias, password, ip, { email: "other@example.test" }), /会员名须/);
  await setPolicy({ registrationOpen: false });
  assert.match(await login(accountId), /不正确/);
  assert.equal(await login(alias), null);
  assert.equal((await currentMember()).id, id);
  assert.deepEqual(await db.prepare("SELECT member_id FROM member_sessions").all(), [{ member_id: id }]);
  await logoutMember();
  await setPolicy({ localEnabled: false });
  assert.match(await login(alias), /未开放/);
  assert.deepEqual(bindings.lookupBindingLogin.mock.calls.map((call) => call.arguments), [[accountId]]);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
});

test("missing and invalid bindings never fall back to a local name or expose a different error", async () => {
  await logoutMember();
  const invalid = await login("Alice", "incorrect password");
  assert.match(invalid, /不正确/);
  assert.equal(await login(alias, "incorrect password"), invalid);
  for (const name of ["#Alice", "#", "#bad id", "##Desk-42", `#${email}`]) {
    assert.equal(await login(name), invalid);
  }
  assert.ok(bindings.lookupBindingLogin.mock.calls.some((call) => call.arguments[0] === email));
  assert.equal(await currentMember(), null);
});

test("binding failures consume the same attempt budget as username and email", async () => {
  await logoutMember();
  const bucket = createHash("sha256").update("login:name:alice").digest("hex");
  await db.prepare("INSERT INTO member_attempts (bucket, attempts, expires_at) VALUES (?, 7, ?)")
    .run(bucket, Date.now() + 900_000);
  assert.match(await login(alias, "incorrect password"), /不正确/);
  for (const name of ["ALICE", email, alias]) assert.match(await login(name), /频繁/);
  assert.equal(await currentMember(), null);
});

test("an approved alias cannot issue a session before the member completes MFA", async (t) => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { id } = await currentMember();
  const { secret } = await beginEnrollment(id);
  const recovery = await confirmEnrollment(id, totpCode(secret, now));
  assert.deepEqual(await login(alias), { state: "mfa" });
  assert.equal(await currentMember(), null);
  assert.equal(await db.prepare("SELECT 1 FROM member_sessions").get(), undefined);
  assert.deepEqual(await checkMemberMfa(recovery[0]), { state: "done" });
  assert.equal((await currentMember()).id, id);
});

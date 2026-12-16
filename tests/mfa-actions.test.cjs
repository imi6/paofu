const { test } = require("node:test");
const assert = require("node:assert/strict");
const headers = require("next/headers");
const members = require("../lib/members.ts");
const mfa = require("../lib/member-mfa.ts");
const fresh = require("../lib/session-fresh.ts");
const { mfaAction } = require("../app/me/mfa-actions.ts");

const id = "member-a";
const status = () => mfaAction(id, { action: "status" });
const begin = (ref) => mfaAction(id, { action: "begin", ref });
const confirm = ({ ref, expiresAt }, code = "123456") => mfaAction(id, { action: "confirm", ref, expiresAt, code });

function fixture(t, enabled = false) {
  const state = { member: { id }, session: "first-session", recent: true };
  const cookie = process.env.NODE_ENV === "production" ? "__Host-ccmax_member" : "ccmax_member";
  t.mock.method(headers, "cookies", async () => ({ get: name => name === cookie ? { value: state.session } : undefined }));
  t.mock.method(members, "currentMember", async () => state.member);
  t.mock.method(fresh, "requireRecentMember", async memberId => memberId === id && state.recent);
  t.mock.method(mfa, "isMfaEnabled", async () => enabled);
  t.mock.method(mfa, "beginEnrollment", async () => ({
    secret: "A".repeat(32), uri: `otpauth://totp/test?secret=${"A".repeat(32)}`, expiresAt: Date.now() + 300000,
  }));
  t.mock.method(mfa, "confirmEnrollment", async (memberId, code) => {
    if (memberId !== id || code !== "123456") throw new Error("private verification error");
    state.member = null; // The MFA service revokes all sessions on success.
    return ["test-recovery"];
  });
  t.mock.method(mfa, "disableMfa", async (memberId, code) => {
    if (memberId !== id || !["123456", "test-recovery"].includes(code)) throw new Error("private verification error");
    state.member = null;
  });
  return state;
}

test("MFA panel binds changes to the current member, login session and operation", async t => {
  const state = fixture(t);
  const { ref } = await status();
  assert.deepEqual(await mfaAction("other", { action: "begin", ref }), { kind: "session" });
  assert.deepEqual(await mfaAction(id, { action: "disable", ref, code: "123456" }), { kind: "session" });
  state.session = "second-session";
  assert.deepEqual(await begin(ref), { kind: "session" });
  assert.equal(mfa.beginEnrollment.mock.callCount(), 0);
  assert.equal(mfa.disableMfa.mock.callCount(), 0);
  const setup = await begin((await status()).ref);
  state.session = "third-session";
  assert.deepEqual(await confirm(setup), { kind: "session" });
  assert.equal(mfa.confirmEnrollment.mock.callCount(), 0);
});

test("both enrollment steps require a recent login and confirmation expires", async t => {
  const state = fixture(t);
  const { ref } = await status();
  state.recent = false;
  assert.deepEqual(await begin(ref), { kind: "reauth" });
  assert.equal(mfa.beginEnrollment.mock.callCount(), 0);
  state.recent = true;
  const setup = await begin(ref);
  state.recent = false;
  assert.deepEqual(await confirm(setup), { kind: "reauth" });
  state.recent = true;
  assert.deepEqual(await confirm({ ...setup, expiresAt: setup.expiresAt + 1 }), { kind: "session" });
  t.mock.method(Date, "now", () => setup.expiresAt);
  assert.deepEqual(await confirm(setup), { kind: "expired" });
  assert.equal(mfa.confirmEnrollment.mock.callCount(), 0);
});

test("setup returns a local PNG, not a URI; only successful confirmation returns recovery codes", async t => {
  fixture(t);
  const ready = await status();
  assert.deepEqual(Object.keys(ready).sort(), ["enabled", "kind", "ref"]);
  const setup = await begin(ready.ref);
  assert.equal(setup.kind, "setup");
  assert.ok(setup.qr.startsWith("data:image/png;base64,"));
  assert.equal("uri" in setup, false);
  assert.deepEqual(await confirm(setup, "test-recovery"), { kind: "failed" });
  assert.equal(mfa.confirmEnrollment.mock.callCount(), 0);
  assert.deepEqual(await confirm(setup, "000000"), { kind: "failed" });
  assert.deepEqual(await confirm(setup), { kind: "enabled", codes: ["test-recovery"] });
  assert.deepEqual(await confirm(setup), { kind: "session" });
});

for (const factor of ["authenticator", "recovery"]) {
  test(`disabling 2FA requires the service to accept the ${factor} code`, async t => {
    const state = fixture(t, true);
    state.recent = false;
    const { ref } = await status();
    const disable = code => mfaAction(id, { action: "disable", ref, code });
    assert.deepEqual(await disable(""), { kind: "failed" });
    assert.equal(mfa.disableMfa.mock.callCount(), 0);
    assert.deepEqual(await disable("invalid"), { kind: "failed" });
    assert.deepEqual(await disable(factor === "authenticator" ? "123456" : "test-recovery"), { kind: "disabled" });
    assert.deepEqual(await status(), { kind: "session" });
  });
}

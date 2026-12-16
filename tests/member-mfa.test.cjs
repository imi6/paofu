const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fingerprint, open } = require("../lib/field-vault.cjs");
const { totpCode } = require("../lib/totp.ts");
const events = require("../lib/security-events.ts");
const { isMfaEnabled, beginEnrollment, confirmEnrollment, disableMfa, verifyMemberFactor } = require("../lib/member-mfa.ts");

test.beforeEach(() => resetDatabase());

const id = "member-mfa-test";
const other = "other-member";
async function setup(t) {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  await db.prepare(`INSERT INTO members (id, name, telegram_id, last_active_at)
    VALUES (?, 'First', '101', ?), (?, 'Other', '102', ?)`)
    .run(id, new Date(now).toISOString(), other, new Date(now).toISOString());
  return (ms) => { now += ms; };
}

async function seedAccess(memberId, telegramId, key) {
  const expiry = Date.now() + 120_000;
  const hash = key.repeat(64);
  await db.prepare("INSERT INTO member_sessions (session_hash, member_id, expires_at) VALUES (?, ?, ?)")
    .run(hash, memberId, expiry);
  await db.prepare("INSERT INTO member_mfa_challenges (challenge_hash, member_id, expires_at) VALUES (?, ?, ?)")
    .run(hash, memberId, expiry);
  await db.prepare(`INSERT INTO member_telegram_challenges (browser_hash, start_hash, expires_at, telegram_id, confirmed)
    VALUES (?, ?, ?, ?, 1)`).run(hash, hash, expiry, telegramId);
}

async function assertRevoked() {
  for (const table of ["member_sessions", "member_mfa_challenges"]) {
    assert.deepEqual(await db.prepare(`SELECT member_id FROM ${table}`).all(), [{ member_id: other }]);
  }
  assert.deepEqual(await db.prepare("SELECT telegram_id FROM member_telegram_challenges").all(), [{ telegram_id: "102" }]);
}

test("MFA lifecycle protects stored factors, revokes only the member's access and audits no secrets", async (t) => {
  await setup(t);
  const audit = t.mock.method(events, "securityEvent", async () => {});
  await seedAccess(id, "101", "a");
  await seedAccess(other, "102", "b");
  assert.equal(await isMfaEnabled(id), false);
  const { secret, uri, expiresAt } = await beginEnrollment(id);
  assert.ok(new URL(uri).searchParams.get("secret") === secret);
  assert.ok(expiresAt > Date.now());
  const { secret_box: box } = await db.prepare("SELECT secret_box FROM member_mfa WHERE member_id = ?").get(id);
  assert.ok(Buffer.isBuffer(box) && !box.includes(secret));
  assert.ok(open(box, JSON.stringify(["member-mfa", id])).toString() === secret);
  assert.throws(() => open(box, JSON.stringify(["member-mfa", other])));
  const code = totpCode(secret);
  assert.equal(await verifyMemberFactor(id, code), false);
  const codes = await confirmEnrollment(id, code);
  assert.equal(await isMfaEnabled(id), true);
  await assertRevoked();
  await assert.rejects(beginEnrollment(id), /MFA_REJECTED/);
  await assert.rejects(confirmEnrollment(id, code), /MFA_REJECTED/);
  assert.equal(await verifyMemberFactor(id, code), false);
  assert.equal(new Set(codes).size, 10);
  const saved = await db.prepare("SELECT code_hash FROM member_mfa_recovery WHERE member_id = ?").all(id);
  assert.equal(saved.length, codes.length);
  for (const value of codes) {
    const hash = fingerprint("member-mfa-recovery", JSON.stringify([id, value.replaceAll("-", "")]));
    assert.ok(saved.some((row) => row.code_hash === hash));
  }
  await seedAccess(id, "101", "c");
  assert.equal(await verifyMemberFactor(id, codes[0]), true);
  await assert.rejects(disableMfa(id, codes[0]), /MFA_REJECTED/);
  assert.equal(await isMfaEnabled(id), true);
  await disableMfa(id, codes[1]);
  await assertRevoked();
  assert.equal(await isMfaEnabled(id), false);
  assert.equal(await verifyMemberFactor(id, codes[2]), false);
  assert.equal(await db.prepare("SELECT 1 FROM member_mfa_recovery").get(), undefined);
  const logged = audit.mock.calls.map(({ arguments: args }) => args);
  assert.ok(logged.every((args) => args.length === 2 && args[1] === id));
  assert.deepEqual(logged.map(([name]) => name), ["mfa.reject", "mfa.enabled", "mfa.reject", "mfa.reject", "mfa.reject",
    "mfa.recovery", "mfa.ok", "mfa.reject", "mfa.recovery", "mfa.disabled", "mfa.reject"]);
});

test("expiry and replacement cannot erase a pending member's verification cooldown", async (t) => {
  const advance = await setup(t);
  const pending = await beginEnrollment(id);
  advance(pending.expiresAt - Date.now());
  await assert.rejects(confirmEnrollment(id, totpCode(pending.secret)), /MFA_REJECTED/);
  assert.equal(await isMfaEnabled(id), false);
  await beginEnrollment(id);
  for (let i = 0; i < 4; i++) await assert.rejects(confirmEnrollment(id, "invalid"), /MFA_REJECTED/);
  const fresh = await beginEnrollment(id);
  advance(1000);
  await assert.rejects(confirmEnrollment(id, "invalid"), /MFA_REJECTED/);
  await assert.rejects(confirmEnrollment(id, totpCode(fresh.secret)), /MFA_REJECTED/);
  advance(fresh.expiresAt - Date.now());
  await assert.rejects(beginEnrollment(id), /MFA_REJECTED/);
  advance(1000);
  const retry = await beginEnrollment(id);
  await confirmEnrollment(id, totpCode(retry.secret));
  assert.equal(await isMfaEnabled(id), true);
});

test("concurrent requests issue one recovery set and consume each TOTP step and recovery code once", async (t) => {
  const advance = await setup(t);
  const { secret } = await beginEnrollment(id);
  const attempts = await Promise.allSettled([confirmEnrollment(id, totpCode(secret)), confirmEnrollment(id, totpCode(secret))]);
  assert.equal(attempts.filter((result) => result.status === "fulfilled").length, 1);
  assert.match(attempts.find((result) => result.status === "rejected").reason.message, /MFA_REJECTED/);
  const [recovery] = attempts.find((result) => result.status === "fulfilled").value;
  advance(90_000);
  const code = totpCode(secret);
  const byCode = await Promise.all([verifyMemberFactor(id, code), verifyMemberFactor(id, code)]);
  assert.equal(byCode.filter(Boolean).length, 1);
  const byBackup = await Promise.all([verifyMemberFactor(id, recovery),
    verifyMemberFactor(id, recovery.toLowerCase().replaceAll("-", ""))]);
  assert.equal(byBackup.filter(Boolean).length, 1);
  assert.equal(await verifyMemberFactor(id, code), false);
  await assert.rejects(disableMfa(id, code), /MFA_REJECTED/);
  advance(90_000);
  await disableMfa(id, totpCode(secret));
  assert.equal(await isMfaEnabled(id), false);
});

test("concurrent login rejections commit and share a limit with disabling, not with other members", async (t) => {
  const advance = await setup(t);
  const { secret } = await beginEnrollment(id);
  const [recovery] = await confirmEnrollment(id, totpCode(secret));
  const rejected = await Promise.all(Array.from({ length: 4 }, () => db.transaction(() => verifyMemberFactor(id, "invalid"))));
  assert.ok(rejected.every((result) => result === false));
  await assert.rejects(disableMfa(id, "invalid"), /MFA_REJECTED/);
  assert.equal(await verifyMemberFactor(id, recovery), false);
  await assert.rejects(disableMfa(id, recovery), /MFA_REJECTED/);
  const second = await beginEnrollment(other);
  const [backup] = await confirmEnrollment(other, totpCode(second.secret));
  assert.equal(await verifyMemberFactor(other, recovery), false);
  assert.equal(await verifyMemberFactor(other, backup), true);
  advance(600_000);
  assert.equal(await verifyMemberFactor(id, recovery), true);
  await db.prepare("DELETE FROM members WHERE id = ?").run(id);
  assert.equal(await isMfaEnabled(id), false);
  assert.equal(await db.prepare("SELECT 1 FROM member_mfa_recovery WHERE member_id = ?").get(id), undefined);
  assert.equal(await isMfaEnabled(other), true);
});

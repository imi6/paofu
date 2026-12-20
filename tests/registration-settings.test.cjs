const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { DataValidationError, VersionConflictError } = require("../lib/db.ts");
const { getRegistrationPolicy, saveRegistrationPolicy } = require("../lib/registration-settings.ts");
const { parseEmail } = require("../lib/email-policy.ts");
const { attachMemberEmail, memberEmailViews } = require("../lib/member-email.ts");

const defaults = {
  localEnabled: false, registrationOpen: false, emailMode: "optional",
  allowDomains: [], denyDomains: [], blockDisposable: true, revision: 0,
};

beforeEach(resetDatabase);

test("unsaved registration flags follow MEMBER_REGISTRATION without persisting defaults", async t => {
  const original = process.env.MEMBER_REGISTRATION;
  t.after(() => {
    if (original === undefined) delete process.env.MEMBER_REGISTRATION;
    else process.env.MEMBER_REGISTRATION = original;
  });
  delete process.env.MEMBER_REGISTRATION;
  assert.deepEqual(await getRegistrationPolicy(), defaults);
  process.env.MEMBER_REGISTRATION = "false";
  assert.deepEqual(await getRegistrationPolicy(), defaults);
  process.env.MEMBER_REGISTRATION = "true";
  assert.deepEqual(await getRegistrationPolicy(), { ...defaults, localEnabled: true, registrationOpen: true });
  // Reading under the registration lock must not freeze environment defaults.
  await db.transaction(() => getRegistrationPolicy(true));
  process.env.MEMBER_REGISTRATION = "false";
  assert.deepEqual(await getRegistrationPolicy(), defaults);
  const saved = await saveRegistrationPolicy(defaults, "admin");
  assert.equal(saved.revision, 1);
  process.env.MEMBER_REGISTRATION = "true";
  assert.deepEqual(await getRegistrationPolicy(), saved);
});

test("either domain list requires email; saves return the new policy and reject stale revisions", async () => {
  const allow = { ...defaults, localEnabled: true, allowDomains: ["example.test"] };
  const first = await saveRegistrationPolicy(allow, "admin");
  assert.deepEqual(first, { ...allow, emailMode: "required", revision: 1 });
  assert.deepEqual(await getRegistrationPolicy(), first);

  const deny = { ...defaults, revision: first.revision, denyDomains: ["blocked.test"] };
  const second = await saveRegistrationPolicy(deny, "admin");
  assert.deepEqual(second, { ...deny, emailMode: "required", revision: 2 });
  await assert.rejects(saveRegistrationPolicy(first, "admin"), VersionConflictError);
  assert.deepEqual(await getRegistrationPolicy(), second);
});

test("member email is transactional, masked, unique per mailbox and member, and cascades on deletion", async () => {
  await db.exec(`INSERT INTO members (id, name, local_login, password_hash, password_salt, last_active_at) VALUES
    ('a', 'Alice', 'alice', 'test', 'test', 'now'), ('b', 'Bob', 'bob', 'test', 'test', 'now')`);
  const email = parseEmail("private+tag@example.test");
  const alias = parseEmail("private@example.test");
  const attach = (id, address, verified) => db.transaction(() => attachMemberEmail(id, address, verified));
  await assert.rejects(attachMemberEmail("a", email, true), /requires a transaction/);
  await attach("a", email, true);
  const row = await db.prepare("SELECT * FROM member_emails WHERE member_id = 'a'").get();
  assert.match(row.email_hash, /^[a-f0-9]{64}$/);
  assert.ok(Buffer.isBuffer(row.email_cipher));
  for (const field of Object.values(row)) assert.doesNotMatch(String(field), /@example\.test/i);

  await assert.rejects(attach("b", alias, false), DataValidationError);
  await assert.rejects(attach("a", parseEmail("other@example.test"), false), DataValidationError);
  assert.deepEqual((await memberEmailViews(["a"])).get("a"), { masked: "p***@example.test", verified: true });
  await db.exec("DELETE FROM members WHERE id = 'a'");
  assert.equal(await db.prepare("SELECT 1 FROM member_emails").get(), undefined);
  await attach("b", alias, false);
  assert.deepEqual((await memberEmailViews(["b"])).get("b"), { masked: "p***@example.test", verified: false });
});

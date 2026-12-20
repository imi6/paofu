const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { parseEmail } = require("../lib/email-policy.ts");
const { issueRegistrationCode, consumeRegistrationCode } = require("../lib/registration-codes.ts");
const mail = require("../lib/registration-mail.ts");

const email = parseEmail("alice+signup@example.test");
const rows = () => db.prepare("SELECT * FROM member_email_codes").all();
const consume = ({ ref, code }, recipient = email) =>
  db.transaction(() => consumeRegistrationCode(recipient, ref, code));

beforeEach(async (t) => {
  await resetDatabase();
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1) });
  t.mock.method(mail, "sendRegistrationCode", async () => {});
});

async function issue() {
  const ref = await issueRegistrationCode(email);
  const [address, code] = mail.sendRegistrationCode.mock.calls.at(-1).arguments;
  assert.equal(address, email.address);
  assert.match(code, /^\d{6}$/);
  assert.match(ref, /^[A-Za-z0-9_-]{43}$/);
  return { ref, code };
}

test("only hashes are stored; a resend binds the new ref to the exact delivery address", async () => {
  const first = await issue();
  const current = await issue();
  assert.notEqual(first.ref, current.ref);
  assert.equal(mail.sendRegistrationCode.mock.callCount(), 2);
  const stored = await rows();
  assert.equal(stored.length, 1);
  const { email_hash, ref_hash, code_hash, ...metadata } = stored[0];
  for (const hash of [email_hash, ref_hash, code_hash]) assert.match(hash, /^[a-f0-9]{64}$/);
  assert.deepEqual(metadata, { attempts: 0, expires_at: Date.now() + 600_000 });
  assert.equal(await consume(first), false);
  assert.equal(await consume({ ...current, ref: first.ref }), false);
  assert.equal(await consume(current, parseEmail(email.canonical)), false);
  assert.equal(await consume(current), true);
});

test("codes work until the last millisecond before ten minutes", async (t) => {
  const valid = await issue();
  t.mock.timers.tick(599_999);
  assert.equal(await consume(valid), true);
  const expired = await issue();
  t.mock.timers.tick(600_000);
  assert.equal(await consume(expired), false);
});

test("four wrong codes allow a retry; the fifth invalidates even the correct code", async () => {
  for (const failures of [4, 5]) {
    const proof = await issue();
    const wrong = { ...proof, code: proof.code === "000000" ? "000001" : "000000" };
    for (let i = 0; i < failures; i++) assert.equal(await consume(wrong), false);
    assert.equal(await consume(proof), failures === 4);
  }
});

test("rollback preserves the code; only one concurrent retry can commit", async () => {
  const proof = await issue();
  await assert.rejects(db.transaction(async () => {
    assert.equal(await consumeRegistrationCode(email, proof.ref, proof.code), true);
    throw new Error("registration aborted");
  }), /registration aborted/);
  const results = await Promise.all([consume(proof), consume(proof)]);
  assert.deepEqual(results.sort(), [false, true]);
  assert.equal(await consume(proof), false);
});

test("delivery failure revokes its own code but not a successful resend", async () => {
  const sender = mail.sendRegistrationCode.mock;
  sender.mockImplementationOnce(async () => { throw new Error("delivery failed"); });
  await assert.rejects(issueRegistrationCode(email), /delivery failed/);
  assert.deepEqual(await rows(), []);

  let resent;
  sender.mockImplementationOnce(async () => {
    resent = await issue();
    throw new Error("late failure");
  });
  await assert.rejects(issueRegistrationCode(email), /late failure/);
  assert.equal(await consume(resent), true);
});

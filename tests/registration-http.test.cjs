const { resetDatabase } = require("./mysql-fixture.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { POST } = require("../app/member-auth/route.ts");
const { getRegistrationPolicy, saveRegistrationPolicy } = require("../lib/registration-settings.ts");
const mail = require("../lib/registration-mail.ts");
const turnstile = require("../lib/turnstile.ts");

const origin = "https://members.test";
const email = "member@example.com";

async function configure(overrides = {}) {
  const policy = await getRegistrationPolicy();
  await saveRegistrationPolicy({
    ...policy, localEnabled: true, registrationOpen: true, emailMode: "verified",
    allowDomains: ["example.com"], ...overrides,
  }, "admin");
}

async function fixture(t) {
  await resetDatabase();
  t.mock.method(mail, "registrationMailReady", () => true);
  const send = t.mock.method(mail, "sendRegistrationCode", async (address, code) => {});
  const verify = t.mock.method(turnstile, "verifyTurnstile", async () => true);
  await configure();
  return { send, verify };
}

function post(fields = {}, from = origin) {
  return POST(new Request(`${origin}/member-auth`, {
    method: "POST", headers: { origin: from, "content-type": "application/json" },
    body: JSON.stringify({ action: "emailCode", email, turnstileToken: "sample", ...fields }),
  }));
}

test("emailCode returns only a reference and retry delay, and permits resending after 60 seconds", async (t) => {
  const { send, verify } = await fixture(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1) });
  const response = await post();
  assert.equal(response.status, 200);
  assert.deepEqual(verify.mock.calls[0].arguments.slice(0, 2), ["sample", "member_auth"]);
  assert.equal(send.mock.callCount(), 1);
  const [address, code] = send.mock.calls[0].arguments;
  assert.equal(address, email);
  assert.match(code, /^\d{6}$/);
  const body = await response.json();
  assert.ok(typeof body.emailRef === "string" && body.emailRef.length > 0);
  assert.deepEqual(body, { state: "emailSent", emailRef: body.emailRef, retryAfter: 60 });
  assert.ok(!JSON.stringify(body).includes(code));

  t.mock.timers.tick(59_999);
  const blocked = await post({ turnstileToken: "retry" });
  assert.ok(blocked.status >= 400);
  assert.ok(!(await blocked.text()).includes(code));
  assert.equal(send.mock.callCount(), 1);
  t.mock.timers.tick(1);
  assert.equal((await post({ turnstileToken: "resend" })).status, 200);
  assert.equal(send.mock.callCount(), 2);
});

test("emailCode rejects cross-origin requests, malformed fields and failed Turnstile without sending", async (t) => {
  const { send, verify } = await fixture(t);
  assert.ok((await post({}, "https://other.test")).status >= 400);
  assert.equal(verify.mock.callCount(), 0);
  for (const fields of [{ email: undefined }, { email: [email] }, { email: "bad..name@example.com" }, { emailRef: 1 }, { emailCode: [] }]) {
    assert.ok((await post(fields)).status >= 400, JSON.stringify(fields));
  }
  verify.mock.mockImplementationOnce(async () => false);
  assert.ok((await post({ turnstileToken: "rejected" })).status >= 400);
  assert.equal(verify.mock.calls.at(-1).arguments[0], "rejected");
  assert.equal(send.mock.callCount(), 0);
});

test("emailCode rejects unlisted domains and disabled registration or verification without sending", async (t) => {
  const { send } = await fixture(t);
  assert.ok((await post({ email: "member@other.test" })).status >= 400);
  for (const change of [{ localEnabled: false }, { registrationOpen: false }, { emailMode: "required" }]) {
    await configure(change);
    assert.ok((await post()).status >= 400, JSON.stringify(change));
  }
  assert.equal(send.mock.callCount(), 0);
});

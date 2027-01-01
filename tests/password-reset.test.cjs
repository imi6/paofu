const { resetDatabase } = require("./mysql-fixture.cjs");
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const headers = require("next/headers");
const { currentMember, localAccess, logoutMember } = require("../lib/members.ts");
const { requestPasswordResetCode, resetPasswordWithCode } = require("../lib/password-reset.ts");
const { getRegistrationPolicy, saveRegistrationPolicy } = require("../lib/registration-settings.ts");
const mail = require("../lib/registration-mail.ts");
const turnstile = require("../lib/turnstile.ts");
const { POST } = require("../app/member-auth/route.ts");

const password = "member test password";
const newPassword = "brand new member password";
const ip = "127.0.0.1";
const email = "alice@example.test";

beforeEach(async (t) => {
  await resetDatabase();
  process.env.MEMBER_REGISTRATION = "true";
  t.mock.method(Date, "now", () => Date.now());
  t.mock.method(mail, "registrationMailReady", () => true);
  t.mock.method(turnstile, "verifyTurnstile", async () => true);
  const jar = new Map();
  t.mock.method(headers, "cookies", async () => ({
    get: (key) => jar.get(key), has: (key) => jar.has(key),
    set: (key, value, options) => options.maxAge ? jar.set(key, { value, ...options }) : jar.delete(key),
  }));
  const policy = await getRegistrationPolicy();
  await saveRegistrationPolicy({ ...policy, localEnabled: true, registrationOpen: true, emailMode: "optional" }, "test");
});

async function registerAlice(t) {
  assert.equal(await localAccess("register", "Alice", password, ip, { email }), null);
  const member = await currentMember();
  await logoutMember();
  return member;
}

test("找回密码：邮箱验证码重置密码并退出所有会话", async (t) => {
  const member = await registerAlice(t);
  const send = t.mock.method(mail, "sendPasswordResetCode", async () => {});
  const result = await requestPasswordResetCode(email, ip);
  assert.equal(result.state, "emailSent");
  assert.equal(send.mock.callCount(), 1);
  const [, code] = send.mock.calls[0].arguments;
  assert.match(code, /^\d{6}$/);
  assert.ok(!JSON.stringify(result).includes(code));
  await assert.rejects(resetPasswordWithCode(email, result.emailRef, "000000", newPassword), /验证码/);
  await resetPasswordWithCode(email, result.emailRef, code, newPassword);
  assert.equal(await localAccess("login", "alice", password, ip), "会员名、邮箱或密码不正确。");
  assert.equal(await localAccess("login", email, newPassword, ip), null);
  assert.equal((await currentMember()).id, member.id);
});

test("找回密码：未注册邮箱不发信也不暴露，弱密码与无效输入被拒绝", async (t) => {
  const send = t.mock.method(mail, "sendPasswordResetCode", async () => {});
  const result = await requestPasswordResetCode("nobody@example.test", ip);
  assert.equal(result.state, "emailSent");
  assert.equal(send.mock.callCount(), 0);
  await assert.rejects(requestPasswordResetCode("bad", ip), /邮箱/);
  await registerAlice(t);
  const sent = await requestPasswordResetCode(email, ip);
  const [, code] = send.mock.calls[0].arguments;
  await assert.rejects(resetPasswordWithCode(email, sent.emailRef, code, "short"), /15–128/);
  await assert.rejects(resetPasswordWithCode("other@example.test", sent.emailRef, code, newPassword), /验证码/);
});

test("找回密码：HTTP 接口校验人机验证与参数", async () => {
  const origin = "https://members.test";
  const post = (body) => POST(new Request(`${origin}/member-auth`, {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ turnstileToken: "sample", ...body }),
  }));
  assert.ok((await post({ action: "passwordResetCode", email: 1 })).status === 400);
  assert.ok((await post({ action: "passwordReset", email, emailRef: 1, emailCode: "123456", password: newPassword })).status === 400);
  const ok = await post({ action: "passwordResetCode", email: "nobody@example.test" });
  assert.equal(ok.status, 200);
});

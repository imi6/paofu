"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { queryMemberBykeyAction } = require("../app/claim/bykey-actions.ts");
const core = require("../lib/bykey.ts");
const store = require("../lib/external-snapshots.ts");
const members = require("../lib/members.ts");
const i18nServer = require("../lib/i18n-server.ts");
const settings = require("../lib/yescaptcha-settings.ts");
const { i18n } = require("../lib/i18n.ts");

const config = { clientKey: "fixture-client-key", proxy: "http://fixture:fixture@proxy.example.test:8080", node: "intl" };
const summary = {
  username: "fixture_supplier", totalUsd: "13.1236", settledUsd: "2.5000", unsettledUsd: "10.6236",
  entryCount: 3, products: ["antigravity"], fetchedAt: "2026-12-21T03:04:05.000Z",
};
const publicSummary = {
  provider: "bykey", masked: "fi***er", totalUsd: summary.totalUsd, settledUsd: summary.settledUsd,
  unsettledUsd: summary.unsettledUsd, entryCount: summary.entryCount, fetchedAt: summary.fetchedAt,
};

function form(username = "fixture_supplier", password = "fixture pass word") {
  const data = new FormData();
  data.set("username", username);
  data.set("password", password);
  return data;
}

function mockContext(t, locale = "zh-CN") {
  t.mock.method(require("next/cache"), "revalidatePath", () => {});
  return {
    i18n: t.mock.method(i18nServer, "getI18n", async () => i18n(locale)),
    config: t.mock.method(settings, "getYesCaptchaConfig", async () => config),
    read: t.mock.method(core, "readBykeyBills", async () => summary),
    save: t.mock.method(store, "saveSnapshot", async () => {}),
  };
}

test("member Liangxu query requires the signed-in member before loading settings or reading", async t => {
  const ctx = mockContext(t);
  t.mock.method(members, "currentMember", async () => null);
  const result = await queryMemberBykeyAction("member-a", form());
  assert.deepEqual(result, { ok: false, sessionChanged: true, message: "登录信息有变化，请刷新页面并确认当前会员。" });
  assert.equal(ctx.i18n.mock.callCount(), 1);
  assert.equal(ctx.config.mock.callCount(), 0);
  assert.equal(ctx.read.mock.callCount(), 0);
  assert.equal(ctx.save.mock.callCount(), 0);
});

test("member query saves only a masked result, not credentials, and cools down", async t => {
  const ctx = mockContext(t);
  const user = { id: "member-success" };
  t.mock.method(members, "currentMember", async () => user);
  const result = await queryMemberBykeyAction(user.id, form());
  assert.deepEqual(result, { ok: true, result: publicSummary });
  assert.equal(JSON.stringify(result).includes("fixture pass word"), false);
  assert.equal(JSON.stringify(result).includes("products"), false);
  assert.deepEqual(ctx.read.mock.calls[0].arguments, ["fixture_supplier", "fixture pass word", config]);
  assert.deepEqual(ctx.save.mock.calls[0].arguments, [user.id, publicSummary]);
  assert.equal(JSON.stringify(result).includes(summary.username), false);

  const repeated = await queryMemberBykeyAction(user.id, form());
  assert.deepEqual(repeated, { ok: false, message: "查询过于频繁，请稍后再试。" });
  assert.equal(ctx.read.mock.callCount(), 1);
  assert.equal(ctx.save.mock.callCount(), 1);
});

test("member Liangxu query validates form fields before any upstream request and allows direct queries without YesCaptcha", async t => {
  const ctx = mockContext(t);
  const user = { id: "member-invalid" };
  t.mock.method(members, "currentMember", async () => user);
  for (const data of [
    form("   ", "secret"),
    form("fixture_supplier", ""),
    (() => { const data = form(); data.set("extra", "1"); return data; })(),
  ]) {
    const result = await queryMemberBykeyAction(user.id, data);
    assert.equal(result.ok, false);
    assert.ok(result.message);
  }
  assert.equal(ctx.config.mock.callCount(), 0);
  assert.equal(ctx.read.mock.callCount(), 0);

  ctx.config.mock.mockImplementationOnce(async () => null);
  const direct = await queryMemberBykeyAction(user.id, form());
  assert.deepEqual(direct, { ok: true, result: publicSummary });
  assert.equal(ctx.read.mock.callCount(), 1);
  assert.deepEqual(ctx.read.mock.calls[0].arguments, ["fixture_supplier", "fixture pass word", null]);
  assert.equal(ctx.save.mock.callCount(), 1);
});

test("member Liangxu query maps upstream failures safely and never stores credentials on failure", async t => {
  const ctx = mockContext(t);
  let user = { id: "member-errors" };
  t.mock.method(members, "currentMember", async () => user);
  const cases = [
    ["auth", "量序账号或密码不正确。"],
    ["captcha_balance", "量序查询服务暂不可用，请联系管理员。"],
    ["captcha_challenge", "量序验证未通过或服务暂时不可用，请稍后重试。"],
    ["invalidBillShape", "量序账单格式暂时无法识别，请联系管理员。"],
    ["unavailable", "暂时无法从量序获取数据，请稍后重试。"],
  ];
  for (const [code, message] of cases) {
    user = { id: `member-error-${code}` };
    ctx.read.mock.mockImplementationOnce(async () => { throw new core.BykeyError(code); });
    const result = await queryMemberBykeyAction(user.id, form());
    assert.deepEqual(result, { ok: false, message });
    assert.equal(result.message.includes("fixture pass word"), false);
  }
  assert.equal(ctx.save.mock.callCount(), 0);
  user = { id: "member-unknown" };
  ctx.read.mock.mockImplementationOnce(async () => { throw Error("upstream leaked fixture pass word"); });
  assert.deepEqual(await queryMemberBykeyAction(user.id, form()), { ok: false, message: "量序查询失败，请稍后重试。" });
  assert.equal(ctx.save.mock.callCount(), 0);
});

test("a snapshot failure does not discard an already retrieved amount or expose credentials", async t => {
  const ctx = mockContext(t);
  const user = { id: "member-store-fail" };
  t.mock.method(members, "currentMember", async () => user);
  ctx.save.mock.mockImplementationOnce(async () => { throw Error("database leaked fixture pass word"); });
  const response = await queryMemberBykeyAction(user.id, form());
  assert.equal(response.ok, true);
  assert.deepEqual(response.result, publicSummary);
  assert.ok(response.warning);
  assert.doesNotMatch(JSON.stringify(response), /database|fixture/);
});

test("member Liangxu query messages localize to English without leaking Chinese", async t => {
  const ctx = mockContext(t, "en");
  let user = { id: "member-english-challenge" };
  t.mock.method(members, "currentMember", async () => user);
  ctx.read.mock.mockImplementationOnce(async () => { throw new core.BykeyError("challenge"); });
  const challenge = await queryMemberBykeyAction(user.id, form());
  assert.doesNotMatch(challenge.message, /[\p{Script=Han}]/u);
  user = { id: "member-english-auth" };
  ctx.read.mock.mockImplementationOnce(async () => { throw new core.BykeyError("auth"); });
  const auth = await queryMemberBykeyAction(user.id, form());
  assert.equal(auth.message, "The Liangxu username or password is incorrect.");
});

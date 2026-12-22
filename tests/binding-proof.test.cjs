require("./register.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { bindingProof, verifiedBinding, one19BindingProof, verifiedOne19Binding } = require("../lib/binding-proof.ts");
const { bindingAction } = require("../app/claim/binding-actions.ts");
const { seal } = require("../lib/field-vault.cjs");

const owner = "fixture-member-a";
const other = "fixture-member-b";
const account = "fixture-account";
const password = "fixture-pass word";
const issued = Date.parse("2025-01-01T12:00:00.000Z");

function clock(t) {
  let now = issued;
  t.mock.method(Date, "now", () => now);
  return (offset) => { now = issued + offset; };
}

test("同一账号的绑定凭证按会员隔离，凭证携带已验证的账号和密码", (t) => {
  clock(t);
  for (const [member, stranger] of [[owner, other], [other, owner]]) {
    const proof = bindingProof(member, account, password);
    assert.equal(verifiedBinding(stranger, proof), null);
    assert.deepEqual(verifiedBinding(member, proof), { accountId: account, password });
  }
});

test("凭证不泄露明文账号或密码", (t) => {
  clock(t);
  const proof = bindingProof(owner, account, password);
  assert.doesNotMatch(proof, /fixture/);
  const raw = Buffer.from(proof, "base64url").toString("latin1");
  assert.equal(raw.includes(account), false);
  assert.equal(raw.includes(password), false);
});

test("凭证在十分钟之前有效，恰满十分钟、刚过期和未来签发均无效", (t) => {
  const advanceTo = clock(t);
  const proof = bindingProof(owner, account, password);
  const valid = { accountId: account, password };
  for (const [offset, expected] of [[-1, null], [0, valid], [599999, valid], [600000, null], [600001, null]]) {
    advanceTo(offset);
    assert.deepEqual(verifiedBinding(owner, proof), expected, `签发后 ${offset} ms`);
  }
});

test("最长的有效账号和密码也能封装并解出", (t) => {
  clock(t);
  for (const [longAccount, longPassword] of [
    ["a".repeat(128), "b".repeat(256)],
    ["中".repeat(128), "密".repeat(256)],
    ["a".repeat(128), "\"\\".repeat(128)],
  ]) {
    const proof = bindingProof(owner, longAccount, longPassword);
    assert.ok(proof.length <= 2048);
    assert.deepEqual(verifiedBinding(owner, proof), { accountId: longAccount, password: longPassword });
  }
});

test("无效的密码输入、超长凭证和旧格式凭证均被拒绝", (t) => {
  clock(t);
  for (const bad of ["", "a".repeat(257), "pass\nword", "pass\u0000word", "pass\ud800word", null, 42]) {
    assert.throws(() => bindingProof(owner, account, bad), TypeError);
  }
  for (const bad of ["", null, 42, "a\ud800b"]) {
    assert.throws(() => bindingProof(owner, bad, password), TypeError);
  }
  assert.throws(() => bindingProof(owner, "a".repeat(1600), password), RangeError);
  const proof = bindingProof(owner, account, password);
  // 旧版凭证只有账号，没有可保存的密码，必须当作失效处理。
  const legacy = seal(JSON.stringify({ accountId: account, issued: Date.now() }), JSON.stringify(["apihub-binding-proof", owner]))
    .toString("base64url");
  const badPassword = seal(JSON.stringify({ accountId: account, password: "", issued: Date.now() }),
    JSON.stringify(["apihub-binding-proof", owner])).toString("base64url");
  for (const input of [
    "", "!", `${proof}=`, `${proof}\n`, proof.slice(0, -8), "a".repeat(2049), legacy, badPassword,
  ]) {
    assert.equal(verifiedBinding(owner, input), null);
  }
});

function mockAction(t, member = owner) {
  const advanceTo = clock(t);
  t.mock.method(require("../lib/i18n-server.ts"), "getI18n", async () => ({ locale: "zh-CN", t: zh => zh }));
  t.mock.method(require("../lib/members.ts"), "currentMember", async () => ({ id: member }));
  const profiles = require("../lib/settlement-profile.ts");
  const profile = t.mock.method(profiles, "getSettlementProfile", async () => ({}));
  t.mock.method(profiles, "hasPayoutAddress", () => true);
  t.mock.method(require("../lib/request-admin-path.ts"), "getRequestAdminPath", async () => "/admin");
  t.mock.method(require("next/cache"), "revalidatePath", () => {});
  const bindings = require("../lib/station-bindings.ts");
  const submit = t.mock.method(bindings, "bindVerifiedAccount", async () => "fixture-id");
  const cancel = t.mock.method(bindings, "cancelBinding", async () => {});
  const read = t.mock.method(require("../lib/apihub-knife.ts"), "readApiHubKnife", async () => {
    throw new Error("offline");
  });
  function assertNoEffects() {
    assert.equal(read.mock.callCount(), 0);
    assert.equal(submit.mock.callCount(), 0);
    assert.equal(cancel.mock.callCount(), 0);
  }
  return { advanceTo, profile, submit, assertNoEffects };
}

function form(fields) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

test("提交和取消只允许各自的唯一非空字符串字段，校验先于资料读取", async (t) => {
  const { profile, assertNoEffects } = mockAction(t);
  const submit = { action: "submit", stationId: "fixture-desk", proof: bindingProof(owner, account, password) };
  const cancel = { action: "cancel", id: "fixture-id" };
  const duplicate = form(submit);
  duplicate.append("proof", submit.proof);
  const duplicateAction = form(cancel);
  duplicateAction.append("action", "submit");
  for (const input of [
    submit, form({ ...submit, action: "unknown" }), form({ ...submit, accountId: account }),
    form({ ...submit, password }), form({ ...submit, id: cancel.id }), form({ ...submit, stationId: "" }),
    form({ ...submit, stationId: new Blob(["fixture"]) }), form({ ...cancel, proof: submit.proof }),
    form({ action: "cancel" }), duplicate, duplicateAction,
  ]) {
    assert.deepEqual(await bindingAction(owner, input), { error: "绑定信息无效，请检查后重试。" });
    assert.equal(profile.mock.callCount(), 0);
    assertNoEffects();
  }
});

test("会员未切换时，其他会员的凭证及过期凭证仍不能提交", async (t) => {
  const { advanceTo, profile, assertNoEffects } = mockAction(t);
  const own = bindingProof(owner, account, password);
  const foreign = bindingProof(other, account, password);
  for (const [proof, offset] of [[foreign, 0], [own, 600001]]) {
    advanceTo(offset);
    const result = await bindingAction(owner, form({ action: "submit", stationId: "fixture-desk", proof }));
    assert.deepEqual(result, { error: "绑定验证已失效，请重新查询后再绑定。" });
    assertNoEffects();
  }
  assert.equal(profile.mock.callCount(), 2);
});

test("切号后即使凭证属于当前会员，也必须拒绝旧页面提交", async (t) => {
  const { profile, assertNoEffects } = mockAction(t, other);
  const input = form({ action: "submit", stationId: "fixture-desk", proof: bindingProof(other, account, password) });
  const result = await bindingAction(owner, input);
  assert.equal(result.sessionChanged, true);
  assert.ok(result.error);
  assert.equal(profile.mock.callCount(), 0);
  assertNoEffects();
});

test("有效凭证提交时把已验证的账号和密码交给绑定存储", async (t) => {
  const { submit } = mockAction(t);
  const proof = bindingProof(owner, account, password);
  assert.deepEqual(await bindingAction(owner, form({ action: "submit", stationId: "fixture-desk", proof })), { ok: true });
  assert.deepEqual(submit.mock.calls[0].arguments, [owner, "fixture-desk", account, password]);
});

test("存储层拒绝时返回通用错误且不泄露密码", async (t) => {
  const { submit } = mockAction(t);
  const { DataValidationError } = require("../lib/db.ts");
  submit.mock.mockImplementationOnce(async () => { throw new DataValidationError("duplicate"); });
  const proof = bindingProof(owner, account, password);
  const result = await bindingAction(owner, form({ action: "submit", stationId: "fixture-desk", proof }));
  assert.deepEqual(result, {
    error: "绑定未完成。请检查号台是否仍已发布，以及该账号是否已绑定到其他会员。",
  });
  assert.doesNotMatch(JSON.stringify(result), /fixture-pass|fixture-account/);
});


test("119 平台凭证按会员与平台隔离，并携带脱敏摘要", (t) => {
  clock(t);
  const summary = {
    provider: "119", masked: "fi***01", totalUsd: "12.5000", settledUsd: "3.0000",
    unsettledUsd: "9.5000", entryCount: 2, fetchedAt: "2026-12-22T05:00:00.000Z",
  };
  const proof = one19BindingProof(owner, account, password, summary);
  assert.deepEqual(verifiedOne19Binding(owner, proof), { accountId: account, password, summary });
  assert.equal(verifiedOne19Binding(other, proof), null);
  assert.equal(verifiedBinding(owner, proof), null);
  assert.throws(() => one19BindingProof(owner, account, password, { ...summary, provider: "apihub" }), TypeError);
  assert.equal(verifiedOne19Binding(owner, bindingProof(owner, account, password)), null);
});

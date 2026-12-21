require("./register.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { bindingProof, verifiedAccount } = require("../lib/binding-proof.ts");
const { bindingAction } = require("../app/claim/binding-actions.ts");

const owner = "fixture-member-a";
const other = "fixture-member-b";
const account = "fixture-account";
const issued = Date.parse("2025-01-01T12:00:00.000Z");

function clock(t) {
  let now = issued;
  t.mock.method(Date, "now", () => now);
  return (offset) => { now = issued + offset; };
}

test("同一账号的绑定凭证按会员隔离", (t) => {
  clock(t);
  for (const [member, stranger] of [[owner, other], [other, owner]]) {
    const proof = bindingProof(member, account);
    assert.equal(verifiedAccount(stranger, proof), null);
    assert.equal(verifiedAccount(member, proof), account);
  }
});

test("凭证在十分钟之前有效，恰满十分钟、刚过期和未来签发均无效", (t) => {
  const advanceTo = clock(t);
  const proof = bindingProof(owner, account);
  for (const [offset, expected] of [[-1, null], [0, account], [599999, account], [600000, null], [600001, null]]) {
    advanceTo(offset);
    assert.equal(verifiedAccount(owner, proof), expected, `签发后 ${offset} ms`);
  }
});

test("空值、非法字符、截断和超长凭证均返回 null", (t) => {
  clock(t);
  const proof = bindingProof(owner, account);
  const oversized = bindingProof(owner, "a".repeat(1600));
  assert.ok(oversized.length > 2048);
  for (const input of ["", "!", `${proof}=`, `${proof}\n`, proof.slice(0, -8), "a".repeat(2049), oversized]) {
    assert.equal(verifiedAccount(owner, input), null);
  }
});

function mockAction(t, member = owner) {
  const advanceTo = clock(t);
  t.mock.method(require("../lib/i18n-server.ts"), "getI18n", async () => ({ locale: "zh-CN", t: zh => zh }));
  t.mock.method(require("../lib/members.ts"), "currentMember", async () => ({ id: member }));
  const profiles = require("../lib/settlement-profile.ts");
  const profile = t.mock.method(profiles, "getSettlementProfile", async () => ({}));
  t.mock.method(profiles, "hasPayoutAddress", () => true);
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
  return { advanceTo, profile, assertNoEffects };
}

function form(fields) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

test("提交和取消只允许各自的唯一非空字符串字段，校验先于资料读取", async (t) => {
  const { profile, assertNoEffects } = mockAction(t);
  const submit = { action: "submit", stationId: "fixture-desk", proof: bindingProof(owner, account) };
  const cancel = { action: "cancel", id: "fixture-id" };
  const duplicate = form(submit);
  duplicate.append("proof", submit.proof);
  const duplicateAction = form(cancel);
  duplicateAction.append("action", "submit");
  for (const input of [
    submit, form({ ...submit, action: "unknown" }), form({ ...submit, accountId: account }),
    form({ ...submit, id: cancel.id }), form({ ...submit, stationId: "" }),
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
  const own = bindingProof(owner, account);
  const foreign = bindingProof(other, account);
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
  const input = form({ action: "submit", stationId: "fixture-desk", proof: bindingProof(other, account) });
  const result = await bindingAction(owner, input);
  assert.equal(result.sessionChanged, true);
  assert.ok(result.error);
  assert.equal(profile.mock.callCount(), 0);
  assertNoEffects();
});

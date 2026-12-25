"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

class DataValidationError extends Error {}

function fixture(t, { redirect = null, review = async () => ({}) } = {}) {
  const reviewed = t.mock.fn(review);
  const revalidate = t.mock.fn();
  const imports = {
    "next/cache": { revalidatePath: revalidate },
    "@/lib/admin-access": { adminAccessRedirect: async () => redirect },
    "@/lib/db": { DataValidationError },
    "@/lib/request-admin-path": { getRequestAdminPath: async () => "/ops" },
    "@/lib/withdrawal-requests": { reviewWithdrawalRequest: reviewed },
  };
  const filename = require.resolve("../app/admin/withdrawals/actions.ts");
  const mod = new Module(filename);
  mod.require = name => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected import: ${name}`);
    return imports[name];
  };
  require.extensions[".ts"](mod, filename);
  return { submit: mod.exports.reviewWithdrawalAction, reviewed, revalidate };
}

function form(fields = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ id: "w-1", decision: "approve", filter: "pending", ...fields })) {
    if (value === null) continue;
    for (const item of [].concat(value)) data.append(key, item);
  }
  return data;
}

test("管理员批准或拒绝提现申请并返回列表筛选", async t => {
  const approved = fixture(t);
  const result = await approved.submit(form());
  assert.equal(result.redirectTo, "/ops/withdrawals?status=pending&result=approved");
  assert.equal(approved.reviewed.mock.callCount(), 1);
  assert.equal(approved.reviewed.mock.calls[0].arguments[0], "w-1");
  assert.equal(approved.reviewed.mock.calls[0].arguments[1], "approve");
  assert.ok(approved.reviewed.mock.calls[0].arguments[2]);
  assert.deepEqual(approved.revalidate.mock.calls.map(call => call.arguments[0]).sort(),
    ["/admin/members", "/admin/withdrawals", "/bills", "/me", "/ops/members", "/ops/withdrawals"]);

  const rejected = fixture(t);
  const second = await rejected.submit(form({ decision: "reject", filter: "all", reason: "  信息不符  " }));
  assert.equal(second.redirectTo, "/ops/withdrawals?status=all&result=rejected");
  assert.equal(rejected.reviewed.mock.calls[0].arguments[1], "reject");
  assert.equal(rejected.reviewed.mock.calls[0].arguments[3], "信息不符");

  for (const reason of [null, "", "   ", "x".repeat(501), "bad\nreason"]) {
    const missing = fixture(t);
    assert.equal((await missing.submit(form({ decision: "reject", reason }))).redirectTo,
      "/ops/withdrawals?status=pending&result=reason");
    assert.equal(missing.reviewed.mock.callCount(), 0);
  }
});

test("非法请求、未登录和数据库异常返回对应结果", async t => {
  assert.deepEqual(await fixture(t, { redirect: "/ops/login" }).submit(form()), { redirectTo: "/ops/login", scroll: true });
  for (const fields of [
    { id: "" }, { id: ["w-1", "w-2"] }, { decision: "other" }, { decision: ["approve", "reject"] }, { id: null },
  ]) {
    const { submit, reviewed } = fixture(t);
    assert.equal((await submit(form(fields))).redirectTo, "/ops/withdrawals?status=pending&result=invalid");
    assert.equal(reviewed.mock.callCount(), 0);
  }
  const invalid = fixture(t, { review: async () => { throw new DataValidationError("bad"); } });
  assert.equal((await invalid.submit(form())).redirectTo, "/ops/withdrawals?status=pending&result=invalid");
  const failed = fixture(t, { review: async () => { throw new Error("database secret"); } });
  assert.equal((await failed.submit(form({ filter: "approved" }))).redirectTo, "/ops/withdrawals?status=approved&result=failed");
});

test("审批动作的 redirect 保留号台筛选，非法号台安全忽略", async t => {
  const kept = fixture(t);
  const result = await kept.submit(form({ station: "desk-1", filter: "approved" }));
  assert.equal(result.redirectTo, "/ops/withdrawals?status=approved&station=desk-1&result=approved");

  const rejected = fixture(t);
  const rejectResult = await rejected.submit(form({ station: "desk-1", decision: "reject", reason: "资料有误" }));
  assert.equal(rejectResult.redirectTo, "/ops/withdrawals?status=pending&station=desk-1&result=rejected");

  const failed = fixture(t, { review: async () => { throw new Error("database secret"); } });
  assert.equal((await failed.submit(form({ station: "desk-1" }))).redirectTo,
    "/ops/withdrawals?status=pending&station=desk-1&result=failed");

  for (const station of ["bad id", "x".repeat(129), ["desk-1", "desk-2"]]) {
    const plain = fixture(t);
    const invalidStation = await plain.submit(form({ station }));
    assert.equal(invalidStation.redirectTo, "/ops/withdrawals?status=pending&result=approved");
  }
  const invalid = fixture(t, { review: async () => { throw new DataValidationError("bad"); } });
  assert.equal((await invalid.submit(form({ station: "desk-1" }))).redirectTo,
    "/ops/withdrawals?status=pending&station=desk-1&result=invalid");
});

test("审批动作的 redirect 保留会员筛选", async t => {
  const kept = fixture(t);
  const result = await kept.submit(form({ station: "desk-1", member: "member-1", filter: "all" }));
  assert.equal(result.redirectTo, "/ops/withdrawals?status=all&station=desk-1&member=member-1&result=approved");
  const plain = fixture(t);
  assert.equal((await plain.submit(form({ member: ["m-1", "m-2"] }))).redirectTo,
    "/ops/withdrawals?status=pending&result=approved");
});

test("提现页不再提供手动设置结算单价动作", async t => {
  const { submitPrice } = fixture(t);
  assert.equal(submitPrice, undefined);
});

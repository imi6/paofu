"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

class DataValidationError extends Error {}

function fixture(t, { redirect = null, save = async () => {}, adminPath = "/ops" } = {}) {
  const saved = t.mock.fn(save);
  const revalidate = t.mock.fn();
  const imports = {
    "next/cache": { revalidatePath: revalidate },
    "@/lib/admin-access": { adminAccessRedirect: async () => redirect },
    "@/lib/db": { DataValidationError },
    "@/lib/request-admin-path": { getRequestAdminPath: async () => adminPath },
    "@/lib/seat-settlements": { saveSeatSettlement: saved },
  };
  const filename = require.resolve("../app/admin/members/settlement-actions.ts");
  const action = new Module(filename);
  action.require = name => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected import: ${name}`);
    return imports[name];
  };
  require.extensions[".ts"](action, filename);
  return { submit: action.exports.saveSeatSettlementAction, saved, revalidate };
}

function form(fields = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    memberId: "m-1", stationId: "desk", settledUsd: "12.5",
    returnTo: "/ops/members?q=alice&page=1&seats=m-1#seats", ...fields,
  })) {
    for (const item of [].concat(value)) data.append(key, item);
  }
  return data;
}

test("未登录后台时不保存已结算刀数", async t => {
  const { submit, saved } = fixture(t, { redirect: "/ops/login" });
  assert.deepEqual(await submit(form()), { redirectTo: "/ops/login", scroll: true });
  assert.equal(saved.mock.callCount(), 0);
});

test("保存成功后返回原账号面板并刷新账单页", async t => {
  const { submit, saved, revalidate } = fixture(t);
  const result = await submit(form());
  assert.equal(saved.mock.callCount(), 1);
  assert.deepEqual(saved.mock.calls[0].arguments, ["m-1", "desk", "12.5"]);
  assert.equal(result.redirectTo, "/ops/members?q=alice&page=1&seats=m-1&settlement=saved#seats");
  assert.deepEqual(revalidate.mock.calls.map(call => call.arguments[0]).sort(),
    ["/admin/members", "/bills", "/me", "/ops/members"]);
});

test("非法金额或缺失字段返回 invalid 且不保存", async t => {
  const { submit, saved } = fixture(t, { save: async () => { throw new DataValidationError("bad"); } });
  const invalid = await submit(form());
  assert.equal(invalid.redirectTo, "/ops/members?q=alice&page=1&seats=m-1&settlement=invalid#seats");
  assert.equal(saved.mock.callCount(), 1);

  for (const fields of [
    { memberId: "", stationId: "" }, { settledUsd: "" },
    { memberId: ["m-1", "m-2"] }, { stationId: ["desk", "desk"] }, { settledUsd: ["1", "2"] },
  ]) {
    const before = saved.mock.callCount();
    const result = await submit(form(fields));
    assert.equal(result.redirectTo, "/ops/members?q=alice&page=1&seats=m-1&settlement=invalid#seats");
    assert.equal(saved.mock.callCount(), before);
  }
});

test("数据库异常返回 failed，外部跳转地址被拒绝", async t => {
  const { submit } = fixture(t, { save: async () => { throw new Error("database detail"); } });
  assert.equal((await submit(form({ returnTo: "https://evil.example/ops/members" }))).redirectTo,
    "/ops/members?settlement=failed");
  assert.equal((await submit(form({ returnTo: "//evil.example/ops/members" }))).redirectTo,
    "/ops/members?settlement=failed");
});

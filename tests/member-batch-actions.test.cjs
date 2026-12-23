"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

function parseMemberIds(values) {
  if (!Array.isArray(values)) return [];
  const ids = new Set();
  for (const value of values) {
    if (typeof value !== "string") continue;
    const id = value.trim();
    if (!id) continue;
    ids.add(id);
    if (ids.size >= 200) break;
  }
  return [...ids];
}

function fixture(t, options = {}) {
  const verify = t.mock.fn(options.verify ?? (async () => true));
  const ban = t.mock.fn(options.ban ?? (async (ids) => ids.length));
  const unban = t.mock.fn(options.unban ?? (async (ids) => ids.length));
  const release = t.mock.fn(options.release ?? (async (ids) => ({ released: ids.length, failed: 0 })));
  const del = t.mock.fn(options.del ?? (async (ids) => ids.length));
  const revalidate = t.mock.fn();
  const imports = {
    "next/cache": { revalidatePath: revalidate },
    "@/lib/admin-access": { adminAccessRedirect: async () => options.redirect ?? null },
    "@/lib/admin-totp-action": { verifyAdminActionTotp: verify },
    "@/lib/honeypot": { banMembers: ban, parseMemberIds, unbanMembers: unban, deleteMembers: del },
    "@/lib/inventory": { releaseSeatsForMembers: release },
    "@/lib/request-admin-path": { getRequestAdminPath: async () => "/ops" },
  };
  const filename = require.resolve("../app/admin/members/batch-actions.ts");
  const mod = new Module(filename);
  mod.require = (name) => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected import: ${name}`);
    return imports[name];
  };
  require.extensions[".ts"](mod, filename);
  return { ...mod.exports, verify, ban, unban, release, del, revalidate };
}

function form(fields = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    ids: ["m-1", "m-2"], code: "123456", days: "7", returnTo: "/ops/members?q=alice&page=2", ...fields,
  })) {
    for (const item of [].concat(value)) data.append(key, item);
  }
  return data;
}

test("未登录后台时不执行任何批量操作", async (t) => {
  const { batchBanMembersAction, verify, ban } = fixture(t, { redirect: "/ops/login" });
  assert.deepEqual(await batchBanMembersAction(form()), { redirectTo: "/ops/login", scroll: true });
  assert.equal(verify.mock.callCount(), 0);
  assert.equal(ban.mock.callCount(), 0);
});

test("没有勾选会员时直接返回提示且不消耗 2FA 动态码", async (t) => {
  const { batchBanMembersAction, verify, ban } = fixture(t);
  const result = await batchBanMembersAction(form({ ids: [] }));
  assert.equal(result.redirectTo, "/ops/members?q=alice&page=2&batchError=no-selection");
  assert.equal(verify.mock.callCount(), 0);
  assert.equal(ban.mock.callCount(), 0);
});

test("批量操作必须验证 2FA 动态码，校验失败不执行操作", async (t) => {
  const { batchBanMembersAction, batchUnbanMembersAction, batchReleaseMembersAction, batchDeleteMembersAction, verify, ban, unban, release, del } =
    fixture(t, { verify: async () => false });
  const result = await batchBanMembersAction(form());
  assert.equal(result.redirectTo, "/ops/members?q=alice&page=2&batchError=code");
  assert.equal(verify.mock.callCount(), 1);
  assert.deepEqual(verify.mock.calls[0].arguments, ["123456"]);
  await batchUnbanMembersAction(form());
  await batchReleaseMembersAction(form());
  await batchDeleteMembersAction(form());
  assert.equal(ban.mock.callCount(), 0);
  assert.equal(unban.mock.callCount(), 0);
  assert.equal(release.mock.callCount(), 0);
  assert.equal(del.mock.callCount(), 0);
});

test("批量封禁、解封与释放席位在 2FA 通过后执行并返回结果", async (t) => {
  const { batchBanMembersAction, batchUnbanMembersAction, batchReleaseMembersAction, ban, unban, release } = fixture(t);
  const banned = await batchBanMembersAction(form());
  assert.deepEqual(ban.mock.calls[0].arguments, [["m-1", "m-2"], "管理员", 7]);
  assert.equal(banned.redirectTo, "/ops/members?q=alice&page=2&batch=ban&count=2");

  const unbanned = await batchUnbanMembersAction(form());
  assert.deepEqual(unban.mock.calls[0].arguments, [["m-1", "m-2"]]);
  assert.equal(unbanned.redirectTo, "/ops/members?q=alice&page=2&batch=unban&count=2");

  const released = await batchReleaseMembersAction(form());
  assert.deepEqual(release.mock.calls[0].arguments, [["m-1", "m-2"], "管理员"]);
  assert.equal(released.redirectTo, "/ops/members?q=alice&page=2&batch=release&count=2");
});

test("批量释放部分失败时返回失败数量，外部返回地址被拒绝", async (t) => {
  const { batchReleaseMembersAction } = fixture(t, {
    release: async () => ({ released: 1, failed: 2 }),
  });
  const result = await batchReleaseMembersAction(form({ returnTo: "https://evil.example/ops/members" }));
  assert.equal(result.redirectTo, "/ops/members?batch=release&count=1&failed=2");
});

test("批量删除先释放每个会员的席位，释放失败的不删除", async (t) => {
  const { batchDeleteMembersAction, release, del } = fixture(t, {
    release: async (ids) => ids[0] === "m-2" ? { released: 0, failed: 1 } : { released: 1, failed: 0 },
  });
  const result = await batchDeleteMembersAction(form());
  assert.deepEqual(release.mock.calls.map((call) => call.arguments), [[["m-1"], "管理员"], [["m-2"], "管理员"]]);
  assert.deepEqual(del.mock.calls.map((call) => call.arguments), [[["m-1"]]]);
  assert.equal(result.redirectTo, "/ops/members?q=alice&page=2&batch=delete&count=1&failed=1");
});

test("数据库异常返回失败提示且不泄露原始错误", async (t) => {
  const { batchBanMembersAction } = fixture(t, {
    ban: async () => { throw new Error("database detail"); },
  });
  assert.equal((await batchBanMembersAction(form())).redirectTo, "/ops/members?q=alice&page=2&batchError=failed");
});

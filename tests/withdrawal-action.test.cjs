"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

class DataValidationError extends Error {}

function fixture(t, overrides = {}) {
  const create = t.mock.fn(overrides.create ?? (async (memberId, stationId, input) => ({
    id: "w-1", memberId, memberName: "Alice", stationId, stationName: input.stationName,
    accountMasked: input.accountMasked, amountUsd: "7.5000", totalUsd: "10.0000", settledUsd: "2.5000",
    status: "pending", createdAt: "2026-12-22T06:00:00.000Z", reviewedAt: null, reviewedBy: null,
  })));
  const revalidate = t.mock.fn();
  const imports = {
    "next/cache": { revalidatePath: revalidate },
    "@/lib/db": { DataValidationError },
    "@/lib/external-snapshots": { getBindingSnapshots: async () => overrides.snapshots ?? [] },
    "@/lib/i18n-server": { getI18n: async () => ({ locale: "zh-CN", t: (zh, en) => zh ?? en }) },
    "@/lib/knife-usd": require("../lib/knife-usd.ts"),
    "@/lib/members": { currentMember: async () => "member" in overrides ? overrides.member : { id: "m-1" } },
    "@/lib/request-admin-path": { getRequestAdminPath: async () => "/ops" },
    "@/lib/seat-settlements": { getSeatSettlement: async () => overrides.settlement ?? null },
    "@/lib/settlement-profile": {
      getSettlementProfile: async () => ({}),
      hasPayoutAddress: () => "payout" in overrides ? overrides.payout : true,
    },
    "@/lib/station-bindings": { memberBindings: async () => overrides.bindings ?? [{
      id: "b-1", stationId: "desk", stationName: "Gemini-Never", accountId: "alice", masked: "xx***26", status: "approved",
    }] },
    "@/lib/withdrawal-requests": {
      createWithdrawalRequest: create,
      getMemberWithdrawalRequests: async () => overrides.requests ?? [],
    },
    "./statement": {
      linkedAccountSummary: () => "linked" in overrides ? overrides.linked : {
        masked: "xx***26",
        summary: { provider: "apihub", masked: "xx***26", totalUsd: "10.0000", settledUsd: "0.0000", unsettledUsd: "10.0000", entryCount: 1, fetchedAt: "2026-12-22T05:00:00.000Z" },
      },
    },
  };
  const filename = require.resolve("../app/bills/withdrawal-actions.ts");
  const mod = new Module(filename);
  mod.require = name => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected import: ${name}`);
    return imports[name];
  };
  require.extensions[".ts"](mod, filename);
  return { submit: mod.exports.requestWithdrawalAction, create, revalidate };
}

test("会员按可申请结算刀数提交提现申请并刷新相关页面", async (t) => {
  const { submit, create, revalidate } = fixture(t, { settlement: { settledUsd: "2.5000", updatedAt: "2026-12-01T00:00:00.000Z" } });
  const result = await submit("m-1", "desk");
  assert.equal(result.ok, true);
  assert.match(result.message, /7\.5000/);
  assert.equal(create.mock.callCount(), 1);
  assert.deepEqual(create.mock.calls[0].arguments, ["m-1", "desk", {
    stationName: "Gemini-Never", accountMasked: "xx***26", totalUsd: "10.0000", settledUsd: "2.5000",
  }]);
  assert.deepEqual(revalidate.mock.calls.map(call => call.arguments[0]).sort(),
    ["/admin/withdrawals", "/bills", "/me", "/ops/withdrawals"]);
});

test("登录变化、缺少收款方式、已有待处理申请或无可用金额时不创建申请", async (t) => {
  const mismatch = fixture(t, { member: { id: "other" } });
  assert.equal((await mismatch.submit("m-1", "desk")).sessionChanged, true);
  assert.equal(mismatch.create.mock.callCount(), 0);

  const noPayout = fixture(t, { payout: false });
  assert.equal((await noPayout.submit("m-1", "desk")).ok, false);
  assert.equal(noPayout.create.mock.callCount(), 0);

  const pending = fixture(t, { requests: [{ id: "w-0", stationId: "desk", status: "pending" }] });
  assert.match((await pending.submit("m-1", "desk")).error, /待处理/);
  assert.equal(pending.create.mock.callCount(), 0);

  const zero = fixture(t, { settlement: { settledUsd: "10.0000", updatedAt: "2026-12-01T00:00:00.000Z" }, requests: [{ id: "old", stationId: "desk", status: "rejected" }] });
  assert.match((await zero.submit("m-1", "desk")).error, /暂无可申请/);
  assert.equal(zero.create.mock.callCount(), 0);

  const missingSummary = fixture(t, { linked: null });
  assert.match((await missingSummary.submit("m-1", "desk")).error, /摘要/);
  assert.equal(missingSummary.create.mock.callCount(), 0);

  const missingBinding = fixture(t, { bindings: [] });
  assert.equal((await missingBinding.submit("m-1", "desk")).ok, false);
  assert.equal(missingBinding.create.mock.callCount(), 0);
});

test("提现申请参数和数据库异常返回安全错误信息", async (t) => {
  const invalid = fixture(t, { create: async () => { throw new DataValidationError("detail"); } });
  assert.match((await invalid.submit("m-1", "desk")).error, /无法提交|刷新/);
  const failed = fixture(t, { create: async () => { throw new Error("database secret"); } });
  const result = await failed.submit("m-1", "desk");
  assert.match(result.error, /失败/);
  assert.doesNotMatch(result.error, /database secret/);
  for (const station of ["", "bad id", "a".repeat(129), null]) {
    const { submit, create } = fixture(t);
    assert.equal((await submit("m-1", station)).ok, false);
    assert.equal(create.mock.callCount(), 0);
  }
});

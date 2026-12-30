"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

class DataValidationError extends Error {}
class WithdrawalDailyLimitError extends Error {
  constructor(limit) { super("withdrawal daily limit reached"); this.limit = limit; }
}

function fixture(t, overrides = {}) {
  const imageCalls = [];
  const create = t.mock.fn(overrides.create ?? (async (memberId, stationId, input) => ({
    id: "w-1", memberId, memberName: "Alice", stationId, stationName: input.stationName,
    accountMasked: input.accountMasked, amountUsd: "7.0000", totalUsd: "10.0000", settledUsd: "2.5000",
    status: "pending", createdAt: "2026-12-22T06:00:00.000Z", reviewedAt: null, reviewedBy: null, rejectionReason: null, payout: input.payout,
  })));
  const revalidate = t.mock.fn();
  const imports = {
    "next/cache": { revalidatePath: revalidate },
    "@/lib/db": { DataValidationError },
    "@/lib/external-snapshots": { getBindingSnapshots: async () => overrides.snapshots ?? [] },
    "@/lib/i18n-server": { getI18n: async () => ({ locale: "zh-CN", t: (zh, en) => zh ?? en }) },
    "@/lib/inventory": { isStationWithdrawalEnabled: async () => overrides.withdrawalEnabled ?? true },
    "@/lib/knife-usd": require("../lib/knife-usd.ts"),
    "@/lib/members": { currentMember: async () => "member" in overrides ? overrides.member : { id: "m-1" } },
    "@/lib/request-admin-path": { getRequestAdminPath: async () => "/ops" },
    "@/lib/seat-settlements": { getSeatSettlement: async () => overrides.settlement ?? null },
    "@/lib/settlement-profile": {
      getSettlementProfile: async () => overrides.profile ?? {
        payoutMethod: "binance", binanceUid: "12345678", binanceUsername: "alice",
        bscAddress: "", tronAddress: "", okxId: "", okxUsername: "", alipay: false, wechat: false, revision: "rev-1",
      },
      getSettlementImage: async (memberId, channel, revision) => {
        imageCalls.push([memberId, channel, revision]);
        return overrides.image === undefined ? { bytes: Buffer.from([1, 2, 3]), type: "image/png" } : overrides.image;
      },
    },
    "@/lib/payout-method": require("../lib/payout-method.ts"),
    "@/lib/payout-method-settings": {
      getPayoutMethodSettings: async () => overrides.payoutMethods ?? { alipayEnabled: true, wechatEnabled: true },
    },
    "@/lib/station-bindings": { memberBindings: async () => overrides.bindings ?? [{
      id: "b-1", stationId: "desk", stationName: "Gemini-Never", accountId: "alice", masked: "xx***26", status: "approved",
    }] },
    "@/lib/withdrawal-daily-limit": { WithdrawalDailyLimitError },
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
  return { submit: mod.exports.requestWithdrawalAction, create, revalidate, imageCalls };
}

test("会员按整数可申请结算刀数提交提现申请并刷新相关页面", async (t) => {
  const { submit, create, revalidate } = fixture(t, { settlement: { settledUsd: "2.5000", updatedAt: "2026-12-01T00:00:00.000Z" } });
  const result = await submit("m-1", "desk", "binance");
  assert.equal(result.ok, true);
  assert.match(result.message, /7\.0000/);
  assert.equal(create.mock.callCount(), 1);
  assert.deepEqual(create.mock.calls[0].arguments, ["m-1", "desk", {
    stationName: "Gemini-Never", accountMasked: "xx***26", accountId: "alice", totalUsd: "10.0000", settledUsd: "2.5000",
    payout: { method: "binance", binanceUid: "12345678", binanceUsername: "alice" }, payoutQr: null,
  }]);
  assert.deepEqual(revalidate.mock.calls.map(call => call.arguments[0]).sort(),
    ["/admin/withdrawals", "/bills", "/me", "/ops/withdrawals"]);
});

test("登录变化、缺少收款方式、已有待处理申请或无可用金额时不创建申请", async (t) => {
  const mismatch = fixture(t, { member: { id: "other" } });
  assert.equal((await mismatch.submit("m-1", "desk", "binance")).sessionChanged, true);
  assert.equal(mismatch.create.mock.callCount(), 0);

  const noPayout = fixture(t, { profile: {
    payoutMethod: "", binanceUid: "", binanceUsername: "", bscAddress: "", tronAddress: "", okxId: "", okxUsername: "",
    alipay: false, wechat: false, revision: "",
  } });
  assert.match((await noPayout.submit("m-1", "desk", "binance")).error, /绑定收款方式/);
  assert.equal(noPayout.create.mock.callCount(), 0);

  for (const method of [undefined, "", "alipay", "wallet", "other", null]) {
    const unbound = fixture(t);
    assert.match((await unbound.submit("m-1", "desk", method)).error, /已绑定/);
    assert.equal(unbound.create.mock.callCount(), 0);
  }

  const pending = fixture(t, { requests: [{ id: "w-0", stationId: "desk", status: "pending" }] });
  assert.match((await pending.submit("m-1", "desk", "binance")).error, /待处理/);
  assert.equal(pending.create.mock.callCount(), 0);

  const zero = fixture(t, { settlement: { settledUsd: "10.0000", updatedAt: "2026-12-01T00:00:00.000Z" }, requests: [{ id: "old", stationId: "desk", status: "rejected" }] });
  assert.match((await zero.submit("m-1", "desk", "binance")).error, /暂无可申请/);
  assert.equal(zero.create.mock.callCount(), 0);

  const subDollar = fixture(t, { settlement: { settledUsd: "9.5000", updatedAt: "2026-12-01T00:00:00.000Z" }, requests: [{ id: "old", stationId: "desk", status: "rejected" }] });
  assert.match((await subDollar.submit("m-1", "desk", "binance")).error, /整数/);
  assert.equal(subDollar.create.mock.callCount(), 0);

  const missingSummary = fixture(t, { linked: null });
  assert.match((await missingSummary.submit("m-1", "desk", "binance")).error, /摘要/);
  assert.equal(missingSummary.create.mock.callCount(), 0);

  const missingBinding = fixture(t, { bindings: [] });
  assert.equal((await missingBinding.submit("m-1", "desk", "binance")).ok, false);
  assert.equal(missingBinding.create.mock.callCount(), 0);
});

test("选择支付宝或微信收款码时读取已上传图片并随申请提交", async (t) => {
  const profile = {
    payoutMethod: "okx", binanceUid: "", binanceUsername: "", bscAddress: "", tronAddress: "",
    okxId: "87654321", okxUsername: "bob", alipay: true, wechat: true, revision: "rev-9",
  };
  const alipay = fixture(t, { profile });
  const result = await alipay.submit("m-1", "desk", "alipay");
  assert.equal(result.ok, true);
  assert.deepEqual(alipay.imageCalls, [["m-1", "alipay", "rev-9"]]);
  assert.deepEqual(alipay.create.mock.calls[0].arguments[2].payout, { method: "alipay" });
  assert.deepEqual(alipay.create.mock.calls[0].arguments[2].payoutQr, { bytes: Buffer.from([1, 2, 3]), type: "image/png" });

  const okx = fixture(t, { profile });
  assert.equal((await okx.submit("m-1", "desk", "okx")).ok, true);
  assert.equal(okx.imageCalls.length, 0);
  assert.deepEqual(okx.create.mock.calls[0].arguments[2].payout, { method: "okx", okxId: "87654321", okxUsername: "bob" });

  const missingImage = fixture(t, { profile, image: null });
  assert.match((await missingImage.submit("m-1", "desk", "wechat")).error, /收款码/);
  assert.equal(missingImage.create.mock.callCount(), 0);
});

test("提现申请参数和数据库异常返回安全错误信息", async (t) => {
  const invalid = fixture(t, { create: async () => { throw new DataValidationError("detail"); } });
  assert.match((await invalid.submit("m-1", "desk", "binance")).error, /无法提交|刷新/);
  const failed = fixture(t, { create: async () => { throw new Error("database secret"); } });
  const result = await failed.submit("m-1", "desk", "binance");
  assert.match(result.error, /失败/);
  assert.doesNotMatch(result.error, /database secret/);
  for (const station of ["", "bad id", "a".repeat(129), null]) {
    const { submit, create } = fixture(t);
    assert.equal((await submit("m-1", station, "binance")).ok, false);
    assert.equal(create.mock.callCount(), 0);
  }
});

test("号台关闭站内提现时拒绝提交申请", async (t) => {
  const { submit, create } = fixture(t, { withdrawalEnabled: false });
  const result = await submit("m-1", "desk", "binance");
  assert.equal(result.ok, false);
  assert.match(result.error, /站内提现/);
  assert.equal(create.mock.callCount(), 0);
});

test("达到每日提现次数上限时返回明确提示", async (t) => {
  const { submit } = fixture(t, {
    create: async () => { throw new WithdrawalDailyLimitError(2); },
  });
  const result = await submit("m-1", "desk", "binance");
  assert.equal(result.ok, false);
  assert.match(result.error, /今日提现申请次数已用完/);
  assert.match(result.error, /2 次/);
});

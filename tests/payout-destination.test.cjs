"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  boundPayoutDestinations, isPayoutDestination, payoutDestinationText,
} = require("../lib/payout-method.ts");

const empty = {
  payoutMethod: "", binanceUid: "", binanceUsername: "", bscAddress: "", tronAddress: "",
  okxId: "", okxUsername: "", alipay: false, wechat: false,
};

test("只列出已在收款设置中绑定的收款方式", () => {
  assert.deepEqual(boundPayoutDestinations(empty), []);
  assert.deepEqual(boundPayoutDestinations({ ...empty, payoutMethod: "binance", binanceUid: "0", binanceUsername: "a" }), []);
  assert.deepEqual(boundPayoutDestinations({ ...empty, payoutMethod: "binance", binanceUid: "12345678", binanceUsername: "alice" }), [
    { method: "binance", binanceUid: "12345678", binanceUsername: "alice" },
  ]);
  assert.deepEqual(boundPayoutDestinations({ ...empty, payoutMethod: "okx", okxId: "87654321", okxUsername: "" }), [
    { method: "okx", okxId: "87654321", okxUsername: "" },
  ]);
  assert.deepEqual(boundPayoutDestinations({
    ...empty, payoutMethod: "wallet", bscAddress: "0x" + "a".repeat(40), alipay: true, wechat: true,
  }), [
    { method: "wallet", bscAddress: "0x" + "a".repeat(40), tronAddress: "" },
    { method: "alipay" },
    { method: "wechat" },
  ]);
  assert.deepEqual(boundPayoutDestinations({ ...empty, payoutMethod: "wallet", alipay: true }), [{ method: "alipay" }]);
});

test("后台关闭支付宝或微信后不再提供对应提现方式", () => {
  const profile = { ...empty, payoutMethod: "wallet", bscAddress: "0x" + "a".repeat(40), alipay: true, wechat: true };
  assert.deepEqual(boundPayoutDestinations(profile, { alipayEnabled: false, wechatEnabled: true }), [
    { method: "wallet", bscAddress: "0x" + "a".repeat(40), tronAddress: "" },
    { method: "wechat" },
  ]);
  assert.deepEqual(boundPayoutDestinations(profile, { alipayEnabled: true, wechatEnabled: false }), [
    { method: "wallet", bscAddress: "0x" + "a".repeat(40), tronAddress: "" },
    { method: "alipay" },
  ]);
  assert.deepEqual(boundPayoutDestinations(profile, { alipayEnabled: false, wechatEnabled: false }), [
    { method: "wallet", bscAddress: "0x" + "a".repeat(40), tronAddress: "" },
  ]);
});

test("收款方式快照校验与展示", () => {
  for (const valid of [
    { method: "binance", binanceUid: "1", binanceUsername: "alice" },
    { method: "okx", okxId: "123", okxUsername: "" },
    { method: "okx", okxId: "123", okxUsername: "bob" },
    { method: "wallet", bscAddress: "0x" + "A".repeat(40), tronAddress: "" },
    { method: "wallet", bscAddress: "", tronAddress: "T" + "1".repeat(33) },
    { method: "alipay" }, { method: "wechat" },
  ]) assert.equal(isPayoutDestination(valid), true, JSON.stringify(valid));
  for (const invalid of [
    null, [], { method: "other" }, { method: "binance", binanceUid: "0", binanceUsername: "a" },
    { method: "binance", binanceUid: "1", binanceUsername: "bad name" },
    { method: "okx", okxId: "123" }, { method: "wallet", bscAddress: "", tronAddress: "" },
    { method: "wallet", bscAddress: "0x123", tronAddress: "" },
  ]) assert.equal(isPayoutDestination(invalid), false, JSON.stringify(invalid));

  const wallet = { method: "wallet", bscAddress: "0x" + "1234567890".repeat(4), tronAddress: "" };
  assert.match(payoutDestinationText(wallet, false, false), /0x1234567890/);
  assert.match(payoutDestinationText(wallet, false, true), /0x12…7890/);
  assert.doesNotMatch(payoutDestinationText(wallet, false, true), /1234567890.{20}/);
  assert.equal(payoutDestinationText({ method: "binance", binanceUid: "1234567890", binanceUsername: "alice" }, true, false),
    "Binance · UID 1234567890 · Username alice");
  assert.equal(payoutDestinationText({ method: "alipay" }, false, false), "支付宝收款码");
  assert.equal(payoutDestinationText({ method: "wechat" }, true, false), "WeChat Pay QR code");
  for (const destination of [
    { method: "binance", binanceUid: "1234567890", binanceUsername: "alice" },
    { method: "okx", okxId: "1234567890", okxUsername: "bob" },
    wallet, { method: "alipay" }, { method: "wechat" },
  ]) assert.doesNotMatch(payoutDestinationText(destination, true, false), /[\u4e00-\u9fff]/);
});

"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { walletQrImage } = require("../lib/withdrawal-requests.ts");

test("冷钱包地址可生成 PNG 收款二维码", async () => {
  const tron = await walletQrImage("tron", "TAL7P15Zz8zoUi7t2KmZcv3xbjUQW9DK9B");
  assert.equal(tron.type, "image/png");
  assert.equal(tron.bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(tron.bytes.length > 100, true);

  const bsc = await walletQrImage("bsc", "0x1234567890abcdef1234567890abcdef12345678");
  assert.equal(bsc.type, "image/png");
  assert.equal(bsc.bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
});

test("无效或链不匹配的钱包地址不生成二维码", async () => {
  assert.equal(await walletQrImage("tron", "bad"), null);
  assert.equal(await walletQrImage("bsc", "TAL7P15Zz8zoUi7t2KmZcv3xbjUQW9DK9B"), null);
  assert.equal(await walletQrImage("tron", ""), null);
});

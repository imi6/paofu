"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { stationBindingProvider } = require("../lib/station-provider.ts");

test("号台绑定入口按名称、别名和网址识别上游平台", () => {
  assert.equal(stationBindingProvider({ name: "Gemini-量序" }), "bykey");
  assert.equal(stationBindingProvider({ name: "Gemini 台子", aliases: ["量序云"] }), "bykey");
  assert.equal(stationBindingProvider({ name: "Gemini", websiteUrl: "https://agy.bykey.ai" }), "bykey");
  assert.equal(stationBindingProvider({ name: "Gemini-119" }), "119");
  assert.equal(stationBindingProvider({ name: "Claude 119平台" }), "119");
  assert.equal(stationBindingProvider({ name: "Gemini-G1" }), "g1");
  assert.equal(stationBindingProvider({ name: "G1平台" }), "g1");
  assert.equal(stationBindingProvider({ name: "Gemini-袋鼠" }), "kangaroo");
  assert.equal(stationBindingProvider({ name: "Gemini", aliases: ["Kangaroo"] }), "kangaroo");
  assert.equal(stationBindingProvider({ name: "Gemini-Supper" }), "supper");
  assert.equal(stationBindingProvider({ name: "Gemini", websiteUrl: "https://supper.ccgateways.com" }), "supper");
  assert.equal(stationBindingProvider({ name: "Gemini-TMD" }), "tmd");
  assert.equal(stationBindingProvider({ name: "Gemini", websiteUrl: "https://tmdapi.com/vendor-portal/" }), "tmd");
  assert.equal(stationBindingProvider({ name: "Gemini-NonoAPI" }), "nonoapi");
  assert.equal(stationBindingProvider({ name: "Gemini", websiteUrl: "https://gcp.nonoapi.vip" }), "nonoapi");
  assert.equal(stationBindingProvider({ name: "Gemini", websiteUrl: "https://nonoai.ai" }), "nonoapi");
  assert.equal(stationBindingProvider({ name: "Gemini-8088" }), "8088");
  assert.equal(stationBindingProvider({ name: "Gemini", websiteUrl: "http://202.189.12.178:8088" }), "8088");
  assert.equal(stationBindingProvider({ name: "Gemini-Xlink" }), "xlink");
  assert.equal(stationBindingProvider({ name: "Gemini", websiteUrl: "https://paofu.run" }), "xlink");
  assert.equal(stationBindingProvider({ name: "Gemini-lk999" }), "lk999");
  assert.equal(stationBindingProvider({ name: "Gemini", websiteUrl: "https://token.lk999.ai" }), "lk999");
  assert.equal(stationBindingProvider({ name: "Gemini-APIHub" }), "apihub");
  assert.equal(stationBindingProvider({ name: "Gemini 台子", websiteUrl: "https://apihub.nicoai.store" }), "apihub");
  // 未归属已知上游平台的号台不默认回退为 APIHub，避免其他平台误展示 APIHub 绑定入口。
  assert.equal(stationBindingProvider({ name: "Claude-独立台子" }), null);
  assert.equal(stationBindingProvider({ name: "Gemini 台子" }), null);
  // 数字或字母串中偶然出现的 119/G1 不误判。
  assert.equal(stationBindingProvider({ name: "Gemini-9119" }), null);
  assert.equal(stationBindingProvider({ name: "Gemini-BG1X" }), null);
  assert.equal(stationBindingProvider({ name: "Gemini-18088" }), null);
});

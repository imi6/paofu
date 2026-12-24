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
  assert.equal(stationBindingProvider({ name: "Gemini-APIHub" }), "apihub");
  assert.equal(stationBindingProvider({ name: "Gemini 台子" }), "apihub");
  // 数字或字母串中偶然出现的 119/G1 不误判。
  assert.equal(stationBindingProvider({ name: "Gemini-9119" }), "apihub");
  assert.equal(stationBindingProvider({ name: "Gemini-BG1X" }), "apihub");
});

"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { beijingDateKey } = require("../lib/member-summary.ts");

test("北京时间昨日日期按 Asia/Shanghai 计算并跨月正确回退", () => {
  // 北京时间 2026-12-24 00:30（UTC 仍是 12-23 16:30）
  assert.equal(beijingDateKey(new Date("2026-12-23T16:30:00Z"), -1), "2026-12-23");
  // 北京时间 2026-12-24 23:59
  assert.equal(beijingDateKey(new Date("2026-12-24T15:59:00Z"), -1), "2026-12-23");
  // 北京时间 2026-01-01 00:05，昨日应回到上一年
  assert.equal(beijingDateKey(new Date("2025-12-31T16:05:00Z"), -1), "2025-12-31");
  // 闰年 3 月 1 日
  assert.equal(beijingDateKey(new Date("2028-02-29T16:00:00Z"), -1), "2028-02-29");
});

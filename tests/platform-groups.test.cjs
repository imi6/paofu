"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  DEFAULT_PLATFORM_GROUPS,
  defaultPlatformGroupPresets,
  formatPlatformGroupPresetsText,
  mergePlatformGroupOrder,
  normalizePlatformGroupPresets,
  parsePlatformGroupPresetsText,
  PlatformGroupValidationError,
} = require("../lib/platform-groups-core.ts");

test("default presets keep the built-in groups and plan tags", () => {
  assert.deepEqual(DEFAULT_PLATFORM_GROUPS.map(group => group.name), ["Gemini", "Claude", "ChatGPT", "OpenAI", "GCP300"]);
  assert.deepEqual(DEFAULT_PLATFORM_GROUPS.find(group => group.name === "Claude").tags, ["pro", "max", "team", "5x", "20x"]);
  const copy = defaultPlatformGroupPresets();
  copy[0].tags.push("changed");
  assert.notEqual(DEFAULT_PLATFORM_GROUPS[0].tags.at(-1), "changed");
});

test("parses one group per line with preset tags and ignores blank or comment lines", () => {
  const groups = parsePlatformGroupPresetsText([
    "# 平台分组",
    "  Kimi : k2, turbo  ",
    "",
    "Claude：pro、max，5x",
    "Other",
  ].join("\n"));
  assert.deepEqual(groups, [
    { name: "Kimi", tags: ["k2", "turbo"] },
    { name: "Claude", tags: ["pro", "max", "5x"] },
    { name: "Other", tags: [] },
  ]);
});

test("normalizes tag case duplicates and round-trips formatted text", () => {
  const groups = normalizePlatformGroupPresets([
    { name: " Custom ", tags: ["Pro", "pro", " MAX ", ""] },
  ]);
  assert.deepEqual(groups, [{ name: "Custom", tags: ["Pro", "MAX"] }]);
  const text = formatPlatformGroupPresetsText(groups);
  assert.equal(text, "Custom: Pro, MAX");
  assert.deepEqual(parsePlatformGroupPresetsText(text), groups);
});

test("rejects invalid platform group presets with readable errors", () => {
  const rejects = (input, pattern) => assert.throws(
    () => normalizePlatformGroupPresets(input),
    error => error instanceof PlatformGroupValidationError && pattern.test(error.message),
  );
  rejects([], /至少保留一个/);
  rejects([{ name: "  ", tags: [] }], /不能为空/);
  rejects([{ name: "A:B", tags: [] }], /冒号/);
  rejects([{ name: "A，B", tags: [] }], /逗号/);
  rejects([{ name: "x".repeat(21), tags: [] }], /20/);
  rejects([{ name: "Claude", tags: [] }, { name: "claude", tags: [] }], /重复/);
  rejects([{ name: "Claude", tags: ["a,b"] }], /套餐标签/);
  rejects([{ name: "Claude", tags: ["x".repeat(21)] }], /20/);
  rejects([{ name: "Claude", tags: Array.from({ length: 21 }, (_, i) => `t${i}`) }], /20/);
  rejects(Array.from({ length: 31 }, (_, i) => ({ name: `G${i}`, tags: [] })), /30/);
  rejects("not-an-array", /格式无效/);
  assert.throws(() => parsePlatformGroupPresetsText("\n# only a comment\n"), /至少保留一个/);
});

test("mergePlatformGroupOrder uses configured order first and keeps legacy station groups", () => {
  const configured = [{ name: "Kimi", tags: [] }, { name: "Claude", tags: [] }];
  assert.deepEqual(mergePlatformGroupOrder(configured, ["Claude", "Legacy", "Kimi", "Another"]),
    ["Kimi", "Claude", "Legacy", "Another"]);
  assert.deepEqual(mergePlatformGroupOrder(undefined, ["B", "A"]), ["B", "A"]);
});

"use strict";
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { db, resetDatabase } = require("./mysql-fixture.cjs");
const {
  getPlatformGroups,
  parsePlatformGroupPresetsText,
  savePlatformGroups,
} = require("../lib/platform-groups.ts");
const { saveStation } = require("../lib/db.ts");

beforeEach(resetDatabase);

const baseStation = {
  name: "测试号台",
  serviceTypes: ["coding"],
  modelTags: ["K2"],
  modelDescription: "",
  accountTags: ["k2"],
  requirementText: "",
  collectionStatus: "unknown",
  publicationStatus: "draft",
  publicNote: "",
  internalNote: "",
  isPinned: false,
  sortOrder: 10,
  quotes: [{ amount: "1", unitText: "刀", label: "统一" }],
};

test("platform group presets default, save and round-trip", async () => {
  assert.deepEqual((await getPlatformGroups()).map(group => group.name), ["Gemini", "Claude", "ChatGPT", "OpenAI", "GCP300"]);
  const saved = await savePlatformGroups(parsePlatformGroupPresetsText("Kimi: k2, turbo\nClaude: pro, max"));
  assert.deepEqual(saved, [
    { name: "Kimi", tags: ["k2", "turbo"] },
    { name: "Claude", tags: ["pro", "max"] },
  ]);
  assert.deepEqual(await getPlatformGroups(), saved);
  const row = await db.prepare("SELECT groups_json FROM platform_group_settings WHERE id=1").get();
  assert.equal(row.groups_json, JSON.stringify(saved));

  await assert.rejects(savePlatformGroups([{ name: "", tags: [] }]), /不能为空/);
  assert.deepEqual(await getPlatformGroups(), saved);
});

test("stations accept configured groups, reject unknown groups, and keep legacy groups on edit", async () => {
  await savePlatformGroups([{ name: "Kimi", tags: ["k2"] }]);
  const saved = await saveStation({ ...baseStation, platformTags: ["Kimi"] }, "test");
  assert.deepEqual(saved.platformTags, ["Kimi"]);
  await assert.rejects(saveStation({ ...baseStation, platformTags: ["Unknown"] }, "test"), /平台分组无效/);

  await savePlatformGroups([{ name: "Other", tags: [] }]);
  const edited = await saveStation({ ...saved, name: "测试号台 2" }, "test");
  assert.equal(edited.name, "测试号台 2");
  assert.deepEqual(edited.platformTags, ["Kimi"]);
});

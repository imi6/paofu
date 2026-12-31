const test = require("node:test");
const assert = require("node:assert/strict");
const guides = require("../lib/guides.ts");

test("教程校验：站内图文需要步骤且拒绝危险图片地址", () => {
  const valid = guides.validateGuideInput({
    title: "  8088 开号教程  ",
    platform: "p8088",
    mode: "native",
    publicationStatus: "published",
    steps: [
      { title: "第一步", body: "打开后台", imageUrl: "https://example.com/a.png" },
      { title: "第二步", body: "完成绑定", imageUrl: "/uploads/b.png" },
      { title: "", body: "", imageUrl: "" },
    ],
  });
  assert.equal(valid.title, "8088 开号教程");
  assert.equal(valid.platform, "p8088");
  assert.equal(valid.steps.length, 2);
  assert.equal(valid.steps[1].imageUrl, "/uploads/b.png");

  assert.throws(() => guides.validateGuideInput({
    title: "空教程", mode: "native", publicationStatus: "draft", steps: [],
  }), /至少需要填写一个步骤/);
  assert.throws(() => guides.validateGuideInput({
    title: "坏图片", mode: "native", publicationStatus: "draft",
    steps: [{ body: "内容", imageUrl: "javascript:alert(1)" }],
  }), /图片地址/);
  assert.throws(() => guides.validateGuideInput({
    title: "坏协议图片", mode: "native", publicationStatus: "draft",
    steps: [{ body: "内容", imageUrl: "//evil.example/x.png" }],
  }), /图片地址/);
});

test("教程校验：外链模式要求合法 http/https 链接", () => {
  const valid = guides.validateGuideInput({
    title: "Cloud Gemini", platform: "cloud", model: "Gemini", mode: "link",
    externalUrl: "https://run.xuegaogx.cc/#/guide/cloud?model=Gemini",
    publicationStatus: "published",
  });
  assert.equal(valid.mode, "link");
  assert.equal(valid.externalUrl, "https://run.xuegaogx.cc/#/guide/cloud?model=Gemini");

  assert.throws(() => guides.validateGuideInput({
    title: "缺少链接", mode: "link", publicationStatus: "published",
  }), /需要填写教程链接/);
  assert.throws(() => guides.validateGuideInput({
    title: "脚本链接", mode: "link", publicationStatus: "published",
    externalUrl: "javascript:alert(1)",
  }), /http 或 https/);
  assert.throws(() => guides.validateGuideInput({
    title: "带凭据链接", mode: "link", publicationStatus: "published",
    externalUrl: "https://user:pass@example.com/guide",
  }), /http 或 https/);
});

test("教程校验：标题、平台标识与发布状态边界", () => {
  assert.throws(() => guides.validateGuideInput({
    title: "   ", mode: "native", publicationStatus: "draft", steps: [{ body: "x" }],
  }), /请填写教程标题/);
  assert.throws(() => guides.validateGuideInput({
    title: "x".repeat(161), mode: "native", publicationStatus: "draft", steps: [{ body: "x" }],
  }), /不能超过 160/);
  assert.throws(() => guides.validateGuideInput({
    title: "ok", platform: "Bad Platform", mode: "native", publicationStatus: "draft", steps: [{ body: "x" }],
  }), /平台标识/);
  assert.throws(() => guides.validateGuideInput({
    title: "ok", mode: "native", publicationStatus: "unknown", steps: [{ body: "x" }],
  }), /发布状态/);
  const unbound = guides.validateGuideInput({
    title: "ok", mode: "link", externalUrl: "https://example.com", publicationStatus: "draft", stationId: "  ",
  });
  assert.equal(unbound.stationId, null);
});

test("默认教程覆盖 8 个参考链接且平台唯一", () => {
  assert.equal(guides.DEFAULT_GUIDES.length, 8);
  const platforms = guides.DEFAULT_GUIDES.map(item => item.platform);
  assert.equal(new Set(platforms).size, 8);
  for (const item of guides.DEFAULT_GUIDES) {
    assert.ok(guides.isSafeHttpUrl(item.externalUrl), item.externalUrl);
    assert.ok(item.externalUrl.startsWith("https://run.xuegaogx.cc/#/guide/"));
  }
  assert.ok(guides.DEFAULT_GUIDES.some(item => item.platform === "cloud" && item.model === "Gemini"));
  assert.ok(guides.DEFAULT_GUIDES.some(item => item.platform === "nono" && item.model === "GCP300"));
});

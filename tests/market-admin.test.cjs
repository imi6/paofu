const assert = require("node:assert/strict");
const { test } = require("node:test");
const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { DataValidationError, VersionConflictError } = require("../lib/db.ts");
const {
  getNotices, getAdminNotices, publishNotice, withdrawNotice,
  getModelDirectory, getAdminDirectory, saveModelDirectory, readRate, saveRate,
} = require("../lib/market-admin.ts");

test.beforeEach(async () => {
  await resetDatabase();
  const at = new Date().toISOString();
  const addStation = db.prepare(`
    INSERT INTO stations (id, name, service_types, model_tags, platform_tags, model_description, account_tags, requirement_text, public_note, internal_note, source_text, website_url, publication_status, created_at, updated_at)
    VALUES (?, ?, '[]', '[]', '[]', '', '[]', '', '', '', '', '', ?, ?, ?)
  `);
  await addStation.run("live", "公开号台", "published", at, at);
  await addStation.run("hidden", "未公开号台", "draft", at, at);
  await addStation.run("old", "已归档号台", "archived", at, at);
  await db.prepare("INSERT INTO station_quotes (id, station_id, amount, note) VALUES ('test-price', 'live', '1.90', '')").run();
});
const quotes = () => db.prepare("SELECT * FROM station_quotes WHERE station_id = 'live'").all();

test("公告按北京时间发布，仅公开当前已上线号台最近24小时的有效记录，不影响报价", async (t) => {
  const before = await quotes();
  t.mock.method(Date, "now", () => Date.parse("2026-01-02T16:00:00.000Z"));
  const id = await publishNotice("live", " 当日 ", " 正文 ", "2026-01-03T00:00");
  const recent = await publishNotice("live", "昨天", "有效", "2026-01-02T00:01");
  const expired = await publishNotice("live", "过期", "隐藏", "2026-01-01T23:59");
  const scheduled = await publishNotice("live", "定时", "隐藏", "2026-01-03T00:01");
  await publishNotice("hidden", "草稿", "隐藏", "2026-01-02T18:00");
  await publishNotice("old", "归档", "隐藏", "2026-01-02T18:00");
  assert.match(id, /^notice-/);
  const notices = await getNotices();
  assert.deepEqual(notices.map((item) => item.id), [id, recent]);
  assert.deepEqual(notices[0], {
    id, kind: "notice", stationId: "live", stationName: "公开号台", title: "当日", body: "正文",
    publishedAt: "2026-01-02T16:00:00.000Z",
  });
  await assert.rejects(withdrawNotice("hidden", id), DataValidationError);
  await withdrawNotice("live", id);
  await assert.rejects(withdrawNotice("live", id), DataValidationError);
  assert.deepEqual((await getNotices()).map((item) => item.id), [recent]);
  const admin = await getAdminNotices("live");
  assert.ok(admin.find((item) => item.id === id).withdrawnAt);
  assert.ok(admin.find((item) => item.id === expired).expired);
  assert.ok(admin.find((item) => item.id === scheduled).scheduled);
  assert.deepEqual(await quotes(), before);
});

test("公告支持立即发布，拒绝无效号台、日期和空内容", async () => {
  const id = await publishNotice("live", "即时", "测试");
  assert.ok((await getNotices()).some((item) => item.id === id));
  await assert.rejects(publishNotice("missing", "标题", "正文"), DataValidationError);
  await assert.rejects(publishNotice("live", " ", "正文"), DataValidationError);
  await assert.rejects(publishNotice("live", "标题", " "), DataValidationError);
  for (const time of ["2026-02-29T00:00", "2026-01-01T24:00", "2026-01-01", "bad"]) {
    await assert.rejects(publishNotice("live", "标题", "正文", time), DataValidationError);
  }
});

test("目录独立保存多种接口，防止覆盖并随号台上下线", async () => {
  const model = { name: "model-a", formats: ["Chat Completions", "Responses"] };
  assert.deepEqual(await getAdminDirectory("live"), { models: [], revision: 0 });
  await saveModelDirectory("live", [{ ...model, formats: [...model.formats, "Responses"] }], 0);
  await saveModelDirectory("hidden", [{ name: "私有", formats: [] }], 0);
  await saveModelDirectory("old", [model], 0);
  assert.deepEqual(await getModelDirectory(), { live: [model] });
  assert.equal((await getAdminDirectory("hidden")).models[0].name, "私有");
  await assert.rejects(saveModelDirectory("live", [], 0), VersionConflictError);
  await assert.rejects(saveModelDirectory("live", [model, model], 1), DataValidationError);
  await assert.rejects(saveModelDirectory("live", [{ name: "", formats: [] }], 1), DataValidationError);
  const notice = await publishNotice("live", "即时", "测试");
  const status = db.prepare("UPDATE stations SET publication_status = ? WHERE id = 'live'");
  await status.run("archived");
  assert.deepEqual(await getModelDirectory(), {});
  assert.deepEqual(await getNotices(), []);
  await status.run("published");
  assert.deepEqual(await getModelDirectory(), { live: [model] });
  assert.equal((await getNotices())[0].id, notice);
  await saveModelDirectory("live", [], 1);
  assert.deepEqual(await getModelDirectory(), {});
  assert.deepEqual(await getAdminDirectory("live"), { models: [], revision: 2 });
});

test("同一版本的目录并发创建或编辑都只能成功一次，删除号台级联清理目录和公告", async () => {
  await publishNotice("live", "即时", "测试");
  for (const revision of [0, 1]) {
    const models = ["a", "b"].map(name => [{ name: `${name}-${revision}`, formats: [] }]);
    const results = await Promise.allSettled(models.map(items => saveModelDirectory("live", items, revision)));
    const failures = results.filter(result => result.status === "rejected");
    assert.equal(failures.length, 1);
    assert.ok(failures[0].reason instanceof VersionConflictError);
    assert.deepEqual(await getAdminDirectory("live"), {
      models: models[results.findIndex(result => result.status === "fulfilled")], revision: revision + 1,
    });
  }
  await db.prepare("DELETE FROM stations WHERE id = ?").run("live");
  assert.deepEqual(await getAdminDirectory("live"), { models: [], revision: 0 });
  assert.deepEqual(await getAdminNotices("live"), []);
  await assert.rejects(saveModelDirectory("live", [], 0), DataValidationError);
});

test("汇率默认为6.7，允许正数及最多六位小数，非法输入不覆盖原值", async () => {
  assert.equal(await readRate(), "6.7");
  assert.equal(await db.prepare("SELECT id FROM market_settings").get(), undefined);
  for (const value of ["7", "7", "0.000001", "6.812345"]) {
    await saveRate(value);
    assert.equal(await readRate(), value);
  }
  for (const value of ["", " ", "0", "-1", "0.000000", "1.1234567", "Infinity", "NaN", "1e3", "3元"]) {
    await assert.rejects(saveRate(value), DataValidationError);
  }
  assert.equal(await readRate(), "6.812345");
  await db.prepare("UPDATE market_settings SET reference_rate = 'invalid' WHERE id = 1").run();
  assert.equal(await readRate(), "6.7");
  await saveRate("006.700000");
  assert.equal(await readRate(), "006.700000");
});

test("完整目录允许超过 64 KiB 的多字节内容", async () => {
  const formats = Array.from({ length: 20 }, (_, i) => `${i}-${"格".repeat(75)}`);
  const models = Array.from({ length: 100 }, (_, i) => ({ name: `模型-${i}`, formats }));
  await saveModelDirectory("live", models, 0);
  assert.deepEqual(await getAdminDirectory("live"), { models, revision: 1 });
});

test("同值并发保存汇率保持幂等", async () => {
  await Promise.all([saveRate("6.800000"), saveRate("6.800000")]);
  assert.equal(await readRate(), "6.800000");
});

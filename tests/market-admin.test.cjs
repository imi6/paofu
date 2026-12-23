const assert = require("node:assert/strict");
const { test } = require("node:test");
const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { DataValidationError } = require("../lib/db.ts");
const {
  getNotices, getAdminNotices, publishNotice, withdrawNotice, readRate, saveRate,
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

test("删除号台级联清理公告", async () => {
  await publishNotice("live", "即时", "测试");
  await db.prepare("DELETE FROM stations WHERE id = ?").run("live");
  assert.deepEqual(await getAdminNotices("live"), []);
  assert.deepEqual(await getNotices(), []);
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

test("同值并发保存汇率保持幂等", async () => {
  await Promise.all([saveRate("6.800000"), saveRate("6.800000")]);
  assert.equal(await readRate(), "6.800000");
});

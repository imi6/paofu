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

test("号台专属汇率只影响该号台，不修改全局或其他号台，恢复后回落到全局", async () => {
  const { clearStationRate, readRateTable, resolveRate } = require("../lib/market-admin.ts");
  await saveRate("6.7");
  await saveRate("7.25", "live");
  let table = await readRateTable();
  assert.equal(table.global, "6.7");
  assert.equal(resolveRate(table, "live"), "7.25");
  assert.equal(resolveRate(table, "hidden"), "6.7");
  assert.equal(await readRate(), "6.7");
  assert.equal(await readRate("live"), "7.25");
  await clearStationRate("live");
  table = await readRateTable();
  assert.equal(table.global, "6.7");
  assert.equal(resolveRate(table, "live"), "6.7");
  assert.equal(await readRate("live"), "6.7");
});

test("汇率预告到生效日自动切换号台/全局汇率，未生效可取消", async () => {
  const { createRateSchedule, cancelRateSchedule, listUpcomingRateSchedules } = require("../lib/market-admin.ts");
  const { scheduleDates } = require("../lib/quote-schedule.ts");
  const dates = scheduleDates();
  await saveRate("6.7");
  await saveRate("6.8", "live");
  assert.equal(await readRate(), "6.7");
  assert.equal(await readRate("hidden"), "6.7");
  const todayId = await createRateSchedule({
    stationId: "live", rate: "7.1", effectiveDate: dates[0], note: "", actor: "管理员",
  });
  const futureId = await createRateSchedule({
    stationId: null, rate: "7.2", effectiveDate: dates[1], note: "", actor: "管理员",
  });
  assert.equal(await readRate("live"), "7.1");
  assert.equal(await readRate(), "6.7");
  const upcoming = await listUpcomingRateSchedules();
  assert.ok(!upcoming.some(item => item.id === todayId));
  assert.ok(upcoming.some(item => item.id === futureId));
  await cancelRateSchedule(futureId, "管理员");
  assert.ok(!(await listUpcomingRateSchedules()).some(item => item.id === futureId));
});

test("价格预告到生效日自动更新对应报价档位，已应用后不重复覆盖手动修改", async () => {
  const { createSchedule, applyDueQuoteSchedules, listUpcomingSchedules, scheduleDates } = require("../lib/quote-schedule.ts");
  const dates = scheduleDates();
  await db.prepare("UPDATE station_quotes SET unit_text = '刀', label = '' WHERE id = 'test-price'").run();
  const id = await createSchedule({
    stationId: "live", label: "", unitText: "刀", amount: "2.50",
    effectiveDate: dates[0], note: "", actor: "管理员",
  });
  await applyDueQuoteSchedules();
  assert.equal((await db.prepare("SELECT amount FROM station_quotes WHERE id = 'test-price'").get()).amount, "2.50");
  const history = await db.prepare(`SELECT amount, previous_amount AS previous FROM public_price_history
    WHERE station_id = 'live' ORDER BY id DESC LIMIT 1`).get();
  assert.equal(history.amount, "2.50");
  assert.equal(history.previous, "1.90");
  assert.ok((await db.prepare("SELECT public_updated_at AS updatedAt FROM stations WHERE id = 'live'").get()).updatedAt);
  assert.ok(!(await listUpcomingSchedules()).some(item => item.id === id));
  await db.prepare("UPDATE station_quotes SET amount = '3.00' WHERE id = 'test-price'").run();
  await applyDueQuoteSchedules();
  assert.equal((await db.prepare("SELECT amount FROM station_quotes WHERE id = 'test-price'").get()).amount, "3.00");
});

const assert = require("node:assert/strict");
const { test, after } = require("node:test");
const { randomUUID } = require("node:crypto");
const { unlinkSync } = require("node:fs");
const { join } = require("node:path");

const scratch = process.env.PI_SCRATCH_DIR;
const filename = scratch ? join(scratch, `market-admin-${randomUUID()}.sqlite`) : ":memory:";
process.env.DATABASE_PATH = filename;
const { getDatabase, DataValidationError, VersionConflictError } = require("../lib/db.ts");
const {
  getNotices, getAdminNotices, publishNotice, withdrawNotice,
  getModelDirectory, getAdminDirectory, saveModelDirectory, readRate, saveRate,
} = require("../lib/market-admin.ts");

const db = getDatabase();
after(() => {
  db.close();
  if (scratch) unlinkSync(filename);
});
const addStation = db.prepare(`
  INSERT INTO stations (id, name, publication_status, created_at, updated_at)
  VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
`);
addStation.run("live", "公开号台", "published");
addStation.run("hidden", "未公开号台", "draft");
addStation.run("old", "已归档号台", "archived");
db.prepare("INSERT INTO station_quotes (id, station_id, amount) VALUES ('test-price', 'live', '1.90')").run();
const quotes = () => db.prepare("SELECT * FROM station_quotes WHERE station_id = 'live'").all();

test("公告按北京时间发布，仅公开当前已上线号台最近24小时的有效记录，不影响报价", (t) => {
  const before = quotes();
  t.mock.method(Date, "now", () => Date.parse("2026-01-02T16:00:00.000Z"));
  const id = publishNotice("live", " 当日 ", " 正文 ", "2026-01-03T00:00");
  const recent = publishNotice("live", "昨天", "有效", "2026-01-02T00:01");
  publishNotice("live", "过期", "隐藏", "2026-01-01T23:59");
  publishNotice("live", "定时", "隐藏", "2026-01-03T00:01");
  publishNotice("hidden", "草稿", "隐藏", "2026-01-02T18:00");
  publishNotice("old", "归档", "隐藏", "2026-01-02T18:00");
  assert.match(id, /^notice-/);
  assert.deepEqual(getNotices().map((item) => item.id), [id, recent]);
  assert.deepEqual(getNotices()[0], {
    id, kind: "notice", stationId: "live", stationName: "公开号台", title: "当日", body: "正文",
    publishedAt: "2026-01-02T16:00:00.000Z",
  });
  assert.throws(() => withdrawNotice("hidden", id), DataValidationError);
  withdrawNotice("live", id);
  assert.throws(() => withdrawNotice("live", id), DataValidationError);
  assert.deepEqual(getNotices().map((item) => item.id), [recent]);
  assert.ok(getAdminNotices("live").find((item) => item.id === id).withdrawnAt);
  assert.deepEqual(quotes(), before);
});

test("公告支持立即发布，拒绝无效号台、日期和空内容", () => {
  const id = publishNotice("live", "即时", "测试");
  assert.ok(getNotices().some((item) => item.id === id));
  assert.throws(() => publishNotice("missing", "标题", "正文"), DataValidationError);
  assert.throws(() => publishNotice("live", " ", "正文"), DataValidationError);
  assert.throws(() => publishNotice("live", "标题", " "), DataValidationError);
  for (const time of ["2026-02-29T00:00", "2026-01-01T24:00", "2026-01-01", "bad"]) {
    assert.throws(() => publishNotice("live", "标题", "正文", time), DataValidationError);
  }
});

test("目录独立保存多种接口，防止覆盖并随号台上下线", () => {
  const model = { name: "model-a", formats: ["Chat Completions", "Responses"] };
  saveModelDirectory("live", [{ ...model, formats: [...model.formats, "Responses"] }], 0);
  saveModelDirectory("hidden", [{ name: "私有", formats: [] }], 0);
  saveModelDirectory("old", [model], 0);
  assert.deepEqual(getModelDirectory(), { live: [model] });
  assert.equal(getAdminDirectory("hidden").models[0].name, "私有");
  assert.throws(() => saveModelDirectory("live", [], 0), VersionConflictError);
  assert.throws(() => saveModelDirectory("live", [model, model], 1), DataValidationError);
  assert.throws(() => saveModelDirectory("live", [{ name: "", formats: [] }], 1), DataValidationError);
  const status = db.prepare("UPDATE stations SET publication_status = ? WHERE id = 'live'");
  status.run("archived");
  assert.deepEqual(getModelDirectory(), {});
  assert.deepEqual(getNotices(), []);
  status.run("published");
  assert.deepEqual(getModelDirectory(), { live: [model] });
  saveModelDirectory("live", [], 1);
  assert.deepEqual(getModelDirectory(), {});
});

test("汇率默认为6.7，允许正数及最多六位小数，非法输入不覆盖原值", () => {
  assert.equal(readRate(), "6.7");
  for (const value of ["7", "0.000001", "6.812345"]) {
    saveRate(value);
    assert.equal(readRate(), value);
  }
  for (const value of ["", " ", "0", "-1", "0.000000", "1.1234567", "Infinity", "NaN", "1e3", "3元"]) {
    assert.throws(() => saveRate(value), DataValidationError);
  }
  assert.equal(readRate(), "6.812345");
});

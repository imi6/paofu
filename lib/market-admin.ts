import "server-only";

import { randomUUID } from "node:crypto";
import { DataValidationError, getDatabase, VersionConflictError } from "./db";
import type { Database } from "./mysql";
import type { MarketEvent, ModelItem } from "./portal-types";

const day = 24 * 60 * 60 * 1000;

function requiredText(value: unknown, field: string, limit: number): string {
  if (typeof value !== "string" || !value.trim()) throw new DataValidationError(`请填写${field}。`);
  const text = value.trim();
  if (text.length > limit) throw new DataValidationError(`${field}不能超过${limit}个字符。`);
  return text;
}

// Lock the parent before touching its children, including on first directory creation.
async function withStation(id: string, write: (db: Database) => Promise<void>): Promise<void> {
  const db = getDatabase();
  await db.transaction(async () => {
    const station = await db.prepare("SELECT id FROM stations WHERE id = ? FOR UPDATE").get(id);
    if (!station) throw new DataValidationError("号台不存在，请刷新页面后重新选择。");
    await write(db);
  });
}

// datetime-local has no offset. Check the calendar date before converting Beijing time to UTC.
function publicationTime(value: string): string {
  if (value === "") return new Date().toISOString();
  const date = new Date(`${value}:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 16) !== value) {
    throw new DataValidationError("请填写有效的北京时间，或留空立即发布。");
  }
  return new Date(`${value}:00+08:00`).toISOString();
}

export async function publishNotice(stationId: string, title: string, body: string, beijingTime = ""): Promise<string> {
  const id = `notice-${randomUUID()}`;
  await withStation(stationId, async (db) => {
    await db.prepare(`
      INSERT INTO market_notices (id, station_id, title, body, published_at) VALUES (?, ?, ?, ?, ?)
    `).run(id, stationId, requiredText(title, "公告标题", 80), requiredText(body, "公告内容", 1000), publicationTime(beijingTime));
  });
  return id;
}

export async function withdrawNotice(stationId: string, id: string): Promise<void> {
  const result = await getDatabase().prepare(`
    UPDATE market_notices SET withdrawn_at = ? WHERE station_id = ? AND id = ? AND withdrawn_at IS NULL
  `).run(new Date().toISOString(), stationId, id);
  if (!result.changes) throw new DataValidationError("公告不存在或已经撤回，请刷新页面。");
}

export async function getNotices(): Promise<MarketEvent[]> {
  const now = Date.now();
  return await getDatabase().prepare(`
    SELECT n.id, 'notice' AS kind, s.id AS stationId, s.name AS stationName, n.title, n.body,
      n.published_at AS publishedAt
    FROM market_notices n JOIN stations s ON s.id = n.station_id
    WHERE s.publication_status = 'published' AND n.withdrawn_at IS NULL
      AND n.published_at BETWEEN ? AND ?
    ORDER BY n.published_at DESC, n.id DESC
  `).all<MarketEvent>(new Date(now - day).toISOString(), new Date(now).toISOString());
}

type AdminNotice = Pick<MarketEvent, "id" | "title" | "body" | "publishedAt"> & { withdrawnAt: string | null };

export async function getAdminNotices(stationId: string) {
  const rows = await getDatabase().prepare(`
    SELECT id, title, body, published_at AS publishedAt, withdrawn_at AS withdrawnAt
    FROM market_notices WHERE station_id = ? ORDER BY published_at DESC, id DESC
  `).all<AdminNotice>(stationId);
  const now = Date.now();
  return rows.map((row) => {
    const time = Date.parse(row.publishedAt);
    return { ...row, scheduled: time > now, expired: time < now - day };
  });
}

export async function getModelDirectory(): Promise<Record<string, ModelItem[]>> {
  const rows = await getDatabase().prepare(`
    SELECT d.station_id, d.models_json FROM market_model_directories d
    JOIN stations s ON s.id = d.station_id
    WHERE s.publication_status = 'published' AND d.models_json <> '[]'
  `).all<{ station_id: string; models_json: string }>();
  return Object.fromEntries(rows.map((row) => [row.station_id, JSON.parse(row.models_json) as ModelItem[]]));
}

export async function getAdminDirectory(stationId: string): Promise<{ models: ModelItem[]; revision: number }> {
  const row = await getDatabase().prepare(`
    SELECT models_json, revision FROM market_model_directories WHERE station_id = ?
  `).get<{ models_json: string; revision: number }>(stationId);
  return row ? { models: JSON.parse(row.models_json), revision: row.revision } : { models: [], revision: 0 };
}

export async function saveModelDirectory(stationId: string, models: ModelItem[], revision: number): Promise<void> {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new DataValidationError("目录版本无效，请刷新页面。");
  if (!Array.isArray(models) || models.length > 100) throw new DataValidationError("每个号台最多填写100个模型。");
  const seen = new Set<string>();
  const items = models.map((model, index) => {
    const name = requiredText(model?.name, `第${index + 1}行的模型名称`, 100);
    if (seen.has(name.toLowerCase())) throw new DataValidationError(`第${index + 1}行的模型名称重复，请合并接口格式。`);
    seen.add(name.toLowerCase());
    if (!Array.isArray(model.formats) || model.formats.length > 20) {
      throw new DataValidationError(`第${index + 1}行最多填写20种接口格式。`);
    }
    const formats = model.formats.map((value) => requiredText(value, "接口格式", 80));
    return { name, formats: [...new Set(formats)] };
  });
  const json = JSON.stringify(items);
  await withStation(stationId, async (db) => {
    // FOUND_ROWS is disabled: a duplicate first save is a no-op, not a successful edit.
    const result = revision === 0
      ? await db.prepare(`INSERT INTO market_model_directories (station_id, models_json) VALUES (?, ?)
          ON DUPLICATE KEY UPDATE revision = revision`).run(stationId, json)
      : await db.prepare(`UPDATE market_model_directories SET models_json = ?, revision = revision + 1
          WHERE station_id = ? AND revision = ?`).run(json, stationId, revision);
    if (!result.changes) throw new VersionConflictError();
  });
}

function validRate(value: string): boolean {
  return /^\d+(?:\.\d{1,6})?$/.test(value) && /[1-9]/.test(value);
}

async function storedRate(): Promise<string | null> {
  const row = await getDatabase().prepare("SELECT reference_rate FROM market_settings WHERE id = 1")
    .get<{ reference_rate: string }>();
  return row?.reference_rate ?? null;
}

export async function readRate(): Promise<string> {
  const rate = await storedRate();
  return rate && validRate(rate) ? rate : "6.7";
}

export async function saveRate(value: string): Promise<void> {
  const rate = requiredText(value, "参考汇率", 32);
  if (!validRate(rate)) throw new DataValidationError("参考汇率必须是正数，最多保留6位小数。");
  // The existing form has no revision field. Compare the exact rate observed at save time.
  const current = await storedRate();
  if (current === rate) return;
  const result = await getDatabase().prepare(`
    INSERT INTO market_settings (id, reference_rate) VALUES (1, ?) AS incoming
    ON DUPLICATE KEY UPDATE reference_rate = IF(
      market_settings.reference_rate = ?, incoming.reference_rate, market_settings.reference_rate
    )
  `).run(rate, current);
  if (!result.changes && await storedRate() !== rate) throw new VersionConflictError();
}

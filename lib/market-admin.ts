import "server-only";

import { randomUUID } from "node:crypto";
import { DataValidationError, getDatabase, VersionConflictError } from "./db";
import type { MarketEvent, ModelItem } from "./portal-types";

const day = 24 * 60 * 60 * 1000;
let initialized: ReturnType<typeof getDatabase> | undefined;

function marketDatabase() {
  const db = getDatabase();
  if (initialized === db) return db;
  db.exec(`
    CREATE TABLE IF NOT EXISTS market_notices (
      id TEXT PRIMARY KEY,
      station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      published_at TEXT NOT NULL,
      withdrawn_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_market_notices_public
      ON market_notices(published_at DESC) WHERE withdrawn_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_market_notices_station
      ON market_notices(station_id, published_at DESC);

    CREATE TABLE IF NOT EXISTS market_model_directories (
      station_id TEXT PRIMARY KEY REFERENCES stations(id) ON DELETE CASCADE,
      models_json TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS market_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      reference_rate TEXT NOT NULL
    );
  `);
  initialized = db;
  return db;
}

function requiredText(value: unknown, field: string, limit: number): string {
  if (typeof value !== "string" || !value.trim()) throw new DataValidationError(`请填写${field}。`);
  const text = value.trim();
  if (text.length > limit) throw new DataValidationError(`${field}不能超过${limit}个字符。`);
  return text;
}

function requireStation(id: string) {
  const db = marketDatabase();
  if (!db.prepare("SELECT 1 FROM stations WHERE id = ?").get(id)) {
    throw new DataValidationError("号台不存在，请刷新页面后重新选择。");
  }
  return db;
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

export function publishNotice(stationId: string, title: string, body: string, beijingTime = ""): string {
  const id = `notice-${randomUUID()}`;
  requireStation(stationId).prepare(`
    INSERT INTO market_notices (id, station_id, title, body, published_at) VALUES (?, ?, ?, ?, ?)
  `).run(id, stationId, requiredText(title, "公告标题", 80), requiredText(body, "公告内容", 1000), publicationTime(beijingTime));
  return id;
}

export function withdrawNotice(stationId: string, id: string): void {
  const result = marketDatabase().prepare(`
    UPDATE market_notices SET withdrawn_at = ? WHERE station_id = ? AND id = ? AND withdrawn_at IS NULL
  `).run(new Date().toISOString(), stationId, id);
  if (!result.changes) throw new DataValidationError("公告不存在或已经撤回，请刷新页面。");
}

export function getNotices(): MarketEvent[] {
  const db = marketDatabase();
  const now = Date.now();
  return db.prepare(`
    SELECT n.id, 'notice' AS kind, s.id AS stationId, s.name AS stationName, n.title, n.body,
      n.published_at AS publishedAt
    FROM market_notices n JOIN stations s ON s.id = n.station_id
    WHERE s.publication_status = 'published' AND n.withdrawn_at IS NULL
      AND n.published_at BETWEEN ? AND ?
    ORDER BY n.published_at DESC, n.id DESC
  `).all(new Date(now - day).toISOString(), new Date(now).toISOString()) as MarketEvent[];
}

export function getAdminNotices(stationId: string) {
  const rows = marketDatabase().prepare(`
    SELECT id, title, body, published_at AS publishedAt, withdrawn_at AS withdrawnAt
    FROM market_notices WHERE station_id = ? ORDER BY published_at DESC, id DESC
  `).all(stationId) as Array<Pick<MarketEvent, "id" | "title" | "body" | "publishedAt"> & { withdrawnAt: string | null }>;
  const now = Date.now();
  return rows.map((row) => {
    const time = Date.parse(row.publishedAt);
    return { ...row, scheduled: time > now, expired: time < now - day };
  });
}

export function getModelDirectory(): Record<string, ModelItem[]> {
  const rows = marketDatabase().prepare(`
    SELECT d.station_id, d.models_json FROM market_model_directories d
    JOIN stations s ON s.id = d.station_id
    WHERE s.publication_status = 'published' AND d.models_json <> '[]'
  `).all() as Array<{ station_id: string; models_json: string }>;
  return Object.fromEntries(rows.map((row) => [row.station_id, JSON.parse(row.models_json) as ModelItem[]]));
}

export function getAdminDirectory(stationId: string): { models: ModelItem[]; revision: number } {
  const row = marketDatabase().prepare(`
    SELECT models_json, revision FROM market_model_directories WHERE station_id = ?
  `).get(stationId) as { models_json: string; revision: number } | undefined;
  return row ? { models: JSON.parse(row.models_json), revision: row.revision } : { models: [], revision: 0 };
}

export function saveModelDirectory(stationId: string, models: ModelItem[], revision: number): void {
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
  const db = requireStation(stationId);
  const json = JSON.stringify(items);
  const result = revision === 0
    ? db.prepare(`INSERT INTO market_model_directories (station_id, models_json) VALUES (?, ?)
        ON CONFLICT(station_id) DO NOTHING`).run(stationId, json)
    : db.prepare(`UPDATE market_model_directories SET models_json = ?, revision = revision + 1
        WHERE station_id = ? AND revision = ?`).run(json, stationId, revision);
  if (!result.changes) throw new VersionConflictError();
}

function validRate(value: string): boolean {
  return /^\d+(?:\.\d{1,6})?$/.test(value) && Number.isFinite(Number(value)) && Number(value) > 0;
}

export function readRate(): string {
  const row = marketDatabase().prepare("SELECT reference_rate FROM market_settings WHERE id = 1").get() as
    { reference_rate: string } | undefined;
  return row && validRate(row.reference_rate) ? row.reference_rate : "6.7";
}

export function saveRate(value: string): void {
  const rate = requiredText(value, "参考汇率", 32);
  if (!validRate(rate)) throw new DataValidationError("参考汇率必须是正数，最多保留6位小数。");
  marketDatabase().prepare(`
    INSERT INTO market_settings (id, reference_rate) VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET reference_rate = excluded.reference_rate
  `).run(rate);
}

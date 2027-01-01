import "server-only";

import { randomUUID } from "node:crypto";
import { DataValidationError, getDatabase, VersionConflictError } from "./db";
import { beijingDateKey } from "./member-summary";
import type { Database } from "./mysql";
import type { MarketEvent } from "./portal-types";
import { scheduleDates, ScheduleValidationError } from "./quote-schedule";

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

function validRate(value: string): boolean {
  return /^\d+(?:\.\d{1,6})?$/.test(value) && /[1-9]/.test(value);
}

async function storedRate(): Promise<string | null> {
  const row = await getDatabase().prepare("SELECT reference_rate FROM market_settings WHERE id = 1")
    .get<{ reference_rate: string }>();
  return row?.reference_rate ?? null;
}

export type SettlementMethod = "instant" | "daily";

export const DEFAULT_INSTANT_RATE = "6.75";
export const DEFAULT_DAILY_RATE = "6.7";

export type RateTable = {
  global: string;
  instant: string;
  daily: string;
  byStation: Map<string, string>;
};

export function normalizeSettlementMethod(value: unknown): SettlementMethod | null {
  return value === "instant" || value === "daily" ? value : null;
}

export async function readSettlementMethodRates(): Promise<{ instant: string; daily: string }> {
  const row = await getDatabase().prepare(
    "SELECT instant_rate AS instant, daily_rate AS daily FROM settlement_method_rates WHERE id = 1",
  ).get<{ instant: string | null; daily: string | null }>();
  return {
    instant: row?.instant && validRate(row.instant) ? row.instant : DEFAULT_INSTANT_RATE,
    daily: row?.daily && validRate(row.daily) ? row.daily : DEFAULT_DAILY_RATE,
  };
}

export async function saveSettlementMethodRates(input: { instant: string; daily: string }, actor = "管理员"): Promise<void> {
  const instant = input.instant.trim();
  const daily = input.daily.trim();
  if (!validRate(instant) || instant.length > 32) {
    throw new DataValidationError("随结汇率必须是正数，最多保留6位小数。");
  }
  if (!validRate(daily) || daily.length > 32) {
    throw new DataValidationError("日结汇率必须是正数，最多保留6位小数。");
  }
  const who = actor.trim().slice(0, 128) || "管理员";
  await getDatabase().prepare(`
    INSERT INTO settlement_method_rates (id, instant_rate, daily_rate, updated_at, updated_by)
    VALUES (1, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE instant_rate = VALUES(instant_rate), daily_rate = VALUES(daily_rate),
      updated_at = VALUES(updated_at), updated_by = VALUES(updated_by)
  `).run(instant, daily, new Date().toISOString(), who);
}

export interface RateSchedule {
  id: string;
  stationId: string | null;
  stationName?: string | null;
  rate: string;
  effectiveDate: string;
  note: string;
  createdAt: string;
  createdBy: string;
  canceledAt: string | null;
  appliedAt: string | null;
}

/** Applies due exchange-rate schedules (effective date <= today in Beijing time) once. */
export async function applyDueRateSchedules(now: Date = new Date()): Promise<void> {
  const today = beijingDateKey(now);
  const db = getDatabase();
  const pending = await db.prepare(`SELECT 1 AS found FROM station_rate_schedules
    WHERE canceled_at IS NULL AND applied_at IS NULL AND effective_date <= ? LIMIT 1`).get(today);
  if (!pending) return;
  await db.transaction(async () => {
    const due = await db.prepare(`SELECT id, station_id AS stationId, rate FROM station_rate_schedules
      WHERE canceled_at IS NULL AND applied_at IS NULL AND effective_date <= ?
      ORDER BY effective_date ASC, created_at ASC, id ASC`).all<{
      id: string; stationId: string | null; rate: string;
    }>(today);
    for (const row of due) {
      const locked = await db.prepare("SELECT id FROM station_rate_schedules WHERE id = ? FOR UPDATE")
        .get<{ id: string }>(row.id);
      if (!locked) continue;
      const applied = await db.prepare("SELECT applied_at FROM station_rate_schedules WHERE id = ?")
        .get<{ applied_at: string | null }>(row.id);
      if (!applied || applied.applied_at) continue;
      if (!validRate(row.rate)) {
        await db.prepare("UPDATE station_rate_schedules SET applied_at = ? WHERE id = ?").run(now.toISOString(), row.id);
        continue;
      }
      const appliedAt = now.toISOString();
      if (row.stationId) {
        await db.prepare(`INSERT INTO station_exchange_rates (station_id, rate, updated_at, updated_by)
          VALUES (?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE rate = VALUES(rate), updated_at = VALUES(updated_at), updated_by = VALUES(updated_by)`)
          .run(row.stationId, row.rate, appliedAt, "汇率预告");
      } else {
        await db.prepare(`INSERT INTO market_settings (id, reference_rate) VALUES (1, ?)
          ON DUPLICATE KEY UPDATE reference_rate = VALUES(reference_rate)`).run(row.rate);
      }
      await db.prepare("UPDATE station_rate_schedules SET applied_at = ? WHERE id = ?").run(appliedAt, row.id);
    }
  });
}

export async function listUpcomingRateSchedules(options: { stationId?: string } = {}): Promise<RateSchedule[]> {
  const { stationId } = options;
  return getDatabase().prepare(`SELECT r.id, r.station_id AS stationId, s.name AS stationName, r.rate,
      r.effective_date AS effectiveDate, r.note, r.created_at AS createdAt, r.created_by AS createdBy,
      r.canceled_at AS canceledAt, r.applied_at AS appliedAt
    FROM station_rate_schedules r LEFT JOIN stations s ON s.id = r.station_id
    WHERE r.canceled_at IS NULL AND r.applied_at IS NULL AND r.effective_date >= ?${stationId === undefined ? "" : " AND (r.station_id = ? OR r.station_id IS NULL)"}
    ORDER BY r.effective_date ASC, r.station_id, r.id`).all<RateSchedule>(
    scheduleDates()[0], ...(stationId === undefined ? [] : [stationId]),
  );
}

export async function createRateSchedule(input: {
  stationId: string | null; rate: string; effectiveDate: string; note: string; actor: string;
}): Promise<string> {
  const stationId = input.stationId ? input.stationId.trim() : null;
  const rate = input.rate.trim();
  const note = input.note.trim();
  const actor = input.actor.trim();
  if (!actor || actor.length > 128) throw new ScheduleValidationError("管理员名称无效。", "Invalid administrator name.");
  if (!validRate(rate) || rate.length > 32) {
    throw new ScheduleValidationError("汇率必须是正数，最多 32 个字符、6 位小数。", "Enter a positive rate with up to 32 characters and 6 decimal places.");
  }
  if (note.length > 200) throw new ScheduleValidationError("备注不能超过 200 个字符。", "The note cannot exceed 200 characters.");
  const now = Date.now();
  if (!scheduleDates(now).includes(input.effectiveDate)) {
    throw new ScheduleValidationError("请选择今天至 7 天后的有效日期（北京时间）。", "Choose a valid date from today through seven days from now (Beijing time).");
  }
  if (stationId) {
    const station = await getDatabase().prepare("SELECT id FROM stations WHERE id = ? AND publication_status = 'published'")
      .get(stationId);
    if (!station) throw new ScheduleValidationError("该号台不存在或尚未上线。", "This platform does not exist or is not published.");
  }
  const id = `rate-schedule-${randomUUID()}`;
  await getDatabase().prepare(`INSERT INTO station_rate_schedules
    (id, station_id, rate, effective_date, note, created_at, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, stationId, rate, input.effectiveDate, note, new Date(now).toISOString(), actor);
  return id;
}

export async function cancelRateSchedule(id: string, actor: string): Promise<void> {
  if (!actor.trim() || actor.trim().length > 128) {
    throw new ScheduleValidationError("管理员名称无效。", "Invalid administrator name.");
  }
  const result = await getDatabase().prepare(`UPDATE station_rate_schedules SET canceled_at = ?
    WHERE id = ? AND canceled_at IS NULL AND applied_at IS NULL AND effective_date > ?`)
    .run(new Date().toISOString(), id, scheduleDates()[0]);
  if (!result.changes) {
    throw new ScheduleValidationError("汇率预告不存在、已取消或已生效，请刷新页面。", "The rate schedule was not found, was canceled, or is already in effect. Refresh the page.");
  }
}

export async function readGlobalRate(): Promise<string> {
  await applyDueRateSchedules();
  const rate = await storedRate();
  return rate && validRate(rate) ? rate : "6.7";
}

export async function readStationRates(): Promise<Map<string, string>> {
  await applyDueRateSchedules();
  const rows = await getDatabase().prepare("SELECT station_id AS stationId, rate FROM station_exchange_rates")
    .all<{ stationId: string; rate: string }>();
  return new Map(rows.filter(row => validRate(row.rate)).map(row => [row.stationId, row.rate]));
}

export async function readRateTable(): Promise<RateTable> {
  const [global, byStation, methods] = await Promise.all([readGlobalRate(), readStationRates(), readSettlementMethodRates()]);
  return { global, instant: methods.instant, daily: methods.daily, byStation };
}

/**
 * Effective rate for one station: a station-specific rate always wins; otherwise the
 * settlement method rate (instant / daily) applies, falling back to the global rate.
 */
export function resolveRate(table: RateTable, stationId?: string | null, method?: SettlementMethod | null): string {
  const stationRate = stationId ? table.byStation.get(stationId) : undefined;
  if (stationRate) return stationRate;
  const methodRate = method === "instant" ? table.instant : method === "daily" ? table.daily : undefined;
  return methodRate && validRate(methodRate) ? methodRate : table.global;
}

export async function readRate(stationId?: string | null, method?: SettlementMethod | null): Promise<string> {
  await applyDueRateSchedules();
  if (stationId) {
    const row = await getDatabase().prepare(
      "SELECT rate FROM station_exchange_rates WHERE station_id = ?",
    ).get<{ rate: string }>(stationId);
    if (row && validRate(row.rate)) return row.rate;
  }
  if (!method) return readGlobalRate();
  const methods = await readSettlementMethodRates();
  const chosen = method === "instant" ? methods.instant : methods.daily;
  return chosen && validRate(chosen) ? chosen : readGlobalRate();
}

export async function saveRate(value: string, stationId?: string | null, actor = "管理员"): Promise<void> {
  const rate = requiredText(value, "参考汇率", 32);
  if (!validRate(rate)) throw new DataValidationError("参考汇率必须是正数，最多保留6位小数。");
  if (stationId) {
    await withStation(stationId, async (db) => {
      const now = new Date().toISOString();
      await db.prepare(`
        INSERT INTO station_exchange_rates (station_id, rate, updated_at, updated_by)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE rate = VALUES(rate), updated_at = VALUES(updated_at), updated_by = VALUES(updated_by)
      `).run(stationId, rate, now, actor);
    });
    return;
  }
  // The existing form has no revision field. Compare the exact rate observed at save time.
  const current = await storedRate();
  if (current === rate) return;
  const result = await getDatabase().prepare(`
    INSERT INTO market_settings (id, reference_rate) VALUES (1, ?)
    ON DUPLICATE KEY UPDATE reference_rate = IF(
      market_settings.reference_rate = ?, VALUES(reference_rate), market_settings.reference_rate
    )
  `).run(rate, current);
  if (!result.changes && await storedRate() !== rate) throw new VersionConflictError();
}

export async function clearStationRate(stationId: string): Promise<void> {
  if (!stationId) throw new DataValidationError("号台不存在，请刷新页面后重新选择。");
  await getDatabase().prepare("DELETE FROM station_exchange_rates WHERE station_id = ?").run(stationId);
}

import "server-only";

import { randomUUID } from "node:crypto";
import { beijingDateKey } from "./member-summary";
import { getDatabase } from "./mysql";

export interface QuoteSchedule {
  id: string;
  stationId: string;
  stationName?: string;
  label: string;
  unitText: string;
  amount: string;
  effectiveDate: string;
  note: string;
  createdAt: string;
  createdBy: string;
  canceledAt: string | null;
}

export class ScheduleValidationError extends Error {
  constructor(message: string, readonly english: string) {
    super(message);
  }
}

// Generate the exact allowed calendar dates rather than accepting dates that JS rolls over.
export function scheduleDates(now = Date.now()): string[] {
  const beijing = now + 8 * 3_600_000;
  return Array.from({ length: 8 }, (_, i) => new Date(beijing + i * 86_400_000).toISOString().slice(0, 10));
}

export async function listUpcomingSchedules(options: { stationId?: string } = {}): Promise<QuoteSchedule[]> {
  const { stationId } = options;
  return getDatabase().prepare(`
    SELECT q.id, q.station_id AS stationId, s.name AS stationName, q.label, q.unit_text AS unitText,
      q.amount, q.effective_date AS effectiveDate, q.note, q.created_at AS createdAt,
      q.created_by AS createdBy, q.canceled_at AS canceledAt
    FROM station_quote_schedules q JOIN stations s ON s.id = q.station_id
    LEFT JOIN station_quote_schedule_applications a ON a.schedule_id = q.id
    WHERE q.canceled_at IS NULL AND a.schedule_id IS NULL AND q.effective_date >= ?${stationId === undefined ? "" : " AND q.station_id = ?"}
    ORDER BY q.effective_date ASC, q.station_id, q.label, q.id
  `).all<QuoteSchedule>(scheduleDates()[0], ...(stationId === undefined ? [] : [stationId]));
}

function requireActor(actor: string): string {
  const name = actor.trim();
  if (!name || name.length > 128) {
    throw new ScheduleValidationError("管理员名称无效。", "Invalid administrator name.");
  }
  return name;
}

export async function createSchedule(input: {
  stationId: string; label: string; unitText: string; amount: string;
  effectiveDate: string; note: string; actor: string;
}): Promise<string> {
  const { stationId, effectiveDate } = input;
  const label = input.label.trim();
  const unitText = input.unitText.trim();
  const amount = input.amount.trim();
  const note = input.note.trim();
  const actor = requireActor(input.actor);
  if (amount.length > 24 || !/^\d+(?:\.\d{1,4})?$/.test(amount) || !/[1-9]/.test(amount)) {
    throw new ScheduleValidationError("预告价必须大于 0，最多 24 个字符、4 位小数。", "Enter a positive price with up to 24 characters and 4 decimal places.");
  }
  if (!unitText || unitText.length > 40 || label.length > 40) {
    throw new ScheduleValidationError("请填写单位，档位和单位均不能超过 40 个字符。", "A unit is required. The tier and unit can each have up to 40 characters.");
  }
  if (note.length > 200) {
    throw new ScheduleValidationError("备注不能超过 200 个字符。", "The note cannot exceed 200 characters.");
  }
  const now = Date.now();
  if (!scheduleDates(now).includes(effectiveDate)) {
    throw new ScheduleValidationError("请选择今天至 7 天后的有效日期（北京时间）。", "Choose a valid date from today through seven days from now (Beijing time).");
  }

  const id = randomUUID();
  const result = await getDatabase().prepare(`
    INSERT INTO station_quote_schedules
      (id, station_id, label, unit_text, amount, effective_date, note, created_at, created_by)
    SELECT ?, s.id, ?, ?, ?, ?, ?, ?, ? FROM stations s
    WHERE s.id = ? AND s.publication_status = 'published'
  `).run(id, label, unitText, amount, effectiveDate, note, new Date(now).toISOString(), actor, stationId);
  if (!result.changes) {
    throw new ScheduleValidationError("该号台不存在或尚未上线。", "This platform does not exist or is not published.");
  }
  return id;
}

/** Applies every due price preview (effective date <= today in Beijing time) to station_quotes once. */
export async function applyDueQuoteSchedules(now: Date = new Date()): Promise<void> {
  const today = beijingDateKey(now);
  const db = getDatabase();
  const pending = await db.prepare(`SELECT 1 AS found FROM station_quote_schedules q
    LEFT JOIN station_quote_schedule_applications a ON a.schedule_id = q.id
    WHERE q.canceled_at IS NULL AND q.effective_date <= ? AND a.schedule_id IS NULL LIMIT 1`).get(today);
  if (!pending) return;
  await db.transaction(async () => {
    const due = await db.prepare(`SELECT q.id, q.station_id AS stationId, q.label, q.unit_text AS unitText, q.amount
      FROM station_quote_schedules q
      LEFT JOIN station_quote_schedule_applications a ON a.schedule_id = q.id
      WHERE q.canceled_at IS NULL AND q.effective_date <= ? AND a.schedule_id IS NULL
      ORDER BY q.effective_date ASC, q.created_at ASC, q.id ASC`).all<{
      id: string; stationId: string; label: string; unitText: string; amount: string;
    }>(today);
    for (const row of due) {
      const locked = await db.prepare("SELECT id FROM station_quote_schedules WHERE id = ? FOR UPDATE")
        .get<{ id: string }>(row.id);
      if (!locked) continue;
      const applied = await db.prepare(
        "SELECT schedule_id FROM station_quote_schedule_applications WHERE schedule_id = ?",
      ).get(row.id);
      if (applied) continue;
      await db.prepare(`UPDATE station_quotes SET amount = ?
        WHERE station_id = ? AND label = ? AND unit_text = ?`).run(row.amount, row.stationId, row.label, row.unitText);
      await db.prepare(`INSERT INTO station_quote_schedule_applications (schedule_id, applied_at)
        VALUES (?, ?)`).run(row.id, now.toISOString());
    }
  });
}

export async function cancelSchedule(id: string, actor: string): Promise<void> {
  requireActor(actor);
  const now = Date.now();
  const result = await getDatabase().prepare(`
    UPDATE station_quote_schedules SET canceled_at = ?
    WHERE id = ? AND canceled_at IS NULL AND effective_date > ?
  `).run(new Date(now).toISOString(), id, scheduleDates(now)[0]);
  if (!result.changes) {
    throw new ScheduleValidationError("预告不存在、已取消或已生效，请刷新页面。", "The preview was not found, was canceled, or is already in effect. Refresh the page.");
  }
}

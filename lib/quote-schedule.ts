import "server-only";

import { randomUUID } from "node:crypto";
import { beijingDateKey } from "./member-summary";
import { getDatabase, type Database } from "./mysql";
import { recordPriceHistory } from "./price-history";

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

function priceUnits(amount: string): bigint | null {
  const trimmed = amount.trim();
  if (trimmed.length > 24 || !/^\d+(?:\.\d{1,4})?$/.test(trimmed)) return null;
  const [whole, fraction = ""] = trimmed.split(".");
  return BigInt(whole + fraction.padEnd(4, "0"));
}

async function applyQuoteSchedule(db: Database, row: {
  id: string; stationId: string; label: string; unitText: string; amount: string;
}, appliedAt: string): Promise<boolean> {
  const station = await db.prepare(`SELECT id, publication_status AS publicationStatus
    FROM stations WHERE id = ? FOR UPDATE`).get<{ id: string; publicationStatus: string }>(row.stationId);
  if (!station) return false;
  const quotes = await db.prepare(`SELECT id, label, unit_text AS unitText, amount, price_increased AS priceIncreased
    FROM station_quotes WHERE station_id = ? ORDER BY sort_order, id FOR UPDATE`).all<{
      id: string; label: string; unitText: string; amount: string; priceIncreased: number | boolean;
    }>(row.stationId);
  const match = quotes.find(quote => quote.label.trim() === row.label.trim() && quote.unitText.trim() === row.unitText.trim());
  if (!match) return false;
  const nextAmount = row.amount.trim();
  if (!priceUnits(nextAmount)) return false;
  const beforeUnits = priceUnits(match.amount);
  const afterUnits = priceUnits(nextAmount);
  const increased = beforeUnits !== null && afterUnits !== null && beforeUnits !== afterUnits
    ? afterUnits > beforeUnits
    : Boolean(match.priceIncreased);
  await db.prepare(`UPDATE station_quotes SET amount = ?, price_increased = ? WHERE id = ?`)
    .run(nextAmount, increased ? 1 : 0, match.id);

  const beforeQuotes = quotes.map(quote => ({ label: quote.label, unitText: quote.unitText, amount: quote.amount }));
  const afterQuotes = quotes.map(quote => (quote.id === match.id ? { ...quote, amount: nextAmount } : quote));
  if (station.publicationStatus === "published") {
    await db.prepare(`UPDATE stations SET public_updated_at = ?, updated_at = ?, version = version + 1 WHERE id = ?`)
      .run(appliedAt, appliedAt, row.stationId);
    await recordPriceHistory(
      db,
      { id: row.stationId, publicationStatus: "published", quotes: beforeQuotes },
      { id: row.stationId, publicationStatus: "published", quotes: afterQuotes },
      appliedAt,
    );
  }
  const { applyStationManagedSettlementPrice } = await import("./settlement-pricing");
  await applyStationManagedSettlementPrice(
    db,
    row.stationId,
    afterQuotes.map(quote => ({ id: quote.id, label: quote.label, unitText: quote.unitText, amount: quote.amount })),
    "定时调价",
    appliedAt,
  );
  return true;
}

/**
 * Older scheduled applications updated station_quotes without writing public_price_history.
 * Backfill the missing adjustment row from the application record so 调价动态 shows it.
 */
async function reconcileAppliedScheduleHistory(db: Database): Promise<void> {
  const applied = await db.prepare(`
    SELECT q.station_id AS stationId, q.label, q.unit_text AS unitText, q.amount, a.applied_at AS appliedAt
    FROM station_quote_schedule_applications a
    JOIN station_quote_schedules q ON q.id = a.schedule_id
  `).all<{ stationId: string; label: string; unitText: string; amount: string; appliedAt: string }>();
  if (!applied.length) return;
  for (const row of applied) {
    const appliedMs = Date.parse(row.appliedAt);
    const label = row.label.trim();
    const unitText = row.unitText.trim();
    const amount = row.amount.trim();
    if (!Number.isFinite(appliedMs) || !unitText || priceUnits(amount) === null) continue;
    // Remove earlier duplicate backfills for the same applied schedule, keeping the first row.
    await db.prepare(`
      DELETE h1 FROM public_price_history h1
      JOIN public_price_history h2
        ON h1.station_id = h2.station_id AND h1.label = h2.label AND h1.unit_text = h2.unit_text
        AND h1.effective_ms = h2.effective_ms AND h1.amount = h2.amount
        AND h1.previous_amount = h2.previous_amount AND h1.id > h2.id
      WHERE h1.station_id = ? AND h1.label = ? AND h1.unit_text = ? AND h1.effective_ms = ?
    `).run(row.stationId, label, unitText, appliedMs);
    const existing = await db.prepare(`
      SELECT id FROM public_price_history
      WHERE station_id = ? AND label = ? AND unit_text = ? AND effective_ms = ?
      LIMIT 1
    `).get(row.stationId, label, unitText, appliedMs);
    if (existing) continue;
    const previous = await db.prepare(`
      SELECT amount FROM public_price_history
      WHERE station_id = ? AND label = ? AND unit_text = ? AND effective_ms < ? AND amount IS NOT NULL
      ORDER BY effective_ms DESC, id DESC LIMIT 1
    `).get<{ amount: string }>(row.stationId, label, unitText, appliedMs);
    if (!previous || priceUnits(previous.amount) === priceUnits(amount)) continue;
    await db.prepare(`
      INSERT INTO public_price_history (station_id, label, unit_text, effective_ms, amount, previous_amount)
      SELECT ?, ?, ?, ?, ?, ? FROM DUAL
      WHERE NOT EXISTS (
        SELECT 1 FROM public_price_history
        WHERE station_id = ? AND label = ? AND unit_text = ? AND effective_ms = ?
      )
    `).run(row.stationId, label, unitText, appliedMs, amount, previous.amount,
      row.stationId, label, unitText, appliedMs);
  }
}

/** Applies every due price preview (effective date <= today in Beijing time) to station_quotes once. */
export async function applyDueQuoteSchedules(now: Date = new Date()): Promise<void> {
  const today = beijingDateKey(now);
  const db = getDatabase();
  await reconcileAppliedScheduleHistory(db);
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
      const appliedAt = new Date(now).toISOString();
      const changed = await applyQuoteSchedule(db, row, appliedAt);
      if (!changed) continue;
      await db.prepare(`INSERT INTO station_quote_schedule_applications (schedule_id, applied_at)
        VALUES (?, ?)`).run(row.id, appliedAt);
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

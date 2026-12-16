import "server-only";

import type Database from "better-sqlite3";
import type { MarketEvent, PricePoint } from "./portal-types";
import type { PublicStation, Station, StationQuote } from "./types";

type Quote = Pick<StationQuote, "label" | "unitText" | "amount">;
type Snapshot = Quote & { stationId: string; publicUpdatedAt: string | null };
type Adjustment = Required<Pick<MarketEvent, "id" | "stationId" | "stationName" | "label" | "unit" | "before" | "after">> & {
  effectiveMs: number;
};

const DAY = 86_400_000;
const BEIJING_OFFSET = 8 * 3_600_000;
const EVENT_LIMIT = 200;

// Compare in ten-thousandths, but retain the original public decimal strings for display.
function price(amount: string): bigint | null {
  if (amount.length > 24 || !/^\d+(?:\.\d{1,4})?$/.test(amount)) return null;
  const [whole, fraction = ""] = amount.split(".");
  const value = BigInt(whole + fraction.padEnd(4, "0"));
  return value > 0n ? value : null;
}

function prepareInsert(db: Database.Database) {
  return db.prepare(`
    INSERT INTO public_price_history (station_id, label, unit_text, effective_ms, amount, previous_amount)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
}

export function initPriceHistory(db: Database.Database): void {
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS public_price_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        unit_text TEXT NOT NULL CHECK (unit_text <> ''),
        effective_ms INTEGER NOT NULL,
        amount TEXT,
        previous_amount TEXT,
        CHECK (previous_amount IS NULL OR (amount IS NOT NULL AND previous_amount <> amount))
      );
      CREATE INDEX IF NOT EXISTS idx_public_price_series
        ON public_price_history(station_id, label, unit_text, effective_ms DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_public_price_events
        ON public_price_history(effective_ms DESC, id DESC) WHERE previous_amount IS NOT NULL;
    `);

    // Legacy change_logs contain draft changes. Only the current snapshot is known to
    // have been public since public_updated_at (or since this migration if unknown).
    const snapshots = db.prepare<[], Snapshot>(`
      SELECT s.id AS stationId, s.public_updated_at AS publicUpdatedAt,
        q.label, q.unit_text AS unitText, q.amount
      FROM stations s JOIN station_quotes q ON q.station_id = s.id
      WHERE s.publication_status = 'published' AND NOT EXISTS (
        SELECT 1 FROM public_price_history h WHERE h.station_id = s.id
      )
    `).all();
    const insert = prepareInsert(db);
    const now = Date.now();
    for (const quote of snapshots) {
      if (!quote.unitText.trim() || price(quote.amount) === null) continue;
      const since = Date.parse(quote.publicUpdatedAt ?? "");
      insert.run(quote.stationId, quote.label.trim(), quote.unitText.trim(),
        Number.isFinite(since) ? since : now, quote.amount, null);
    }
  }).immediate();
}

function publicQuotes(station: Station | null) {
  const quotes = new Map<string, Quote>();
  if (station?.publicationStatus !== "published") return quotes;
  for (const quote of station.quotes) {
    const label = quote.label.trim();
    const unitText = quote.unitText.trim();
    if (!unitText || price(quote.amount) === null) continue;
    quotes.set(JSON.stringify([label, unitText]), { label, unitText, amount: quote.amount });
  }
  return quotes;
}

/** Called inside the station write transaction. A null amount ends a public interval. */
export function recordPriceHistory(
  db: Database.Database,
  before: Station | null,
  after: Station | null,
  at: string,
): void {
  if (!after) {
    if (before) db.prepare("DELETE FROM public_price_history WHERE station_id = ?").run(before.id);
    return;
  }
  if (before?.publicationStatus !== "published" && after.publicationStatus !== "published") return;
  const oldQuotes = publicQuotes(before);
  const newQuotes = publicQuotes(after);
  const insert = prepareInsert(db);
  const time = Date.parse(at);
  for (const [key, current] of newQuotes) {
    const previous = oldQuotes.get(key);
    if (previous && price(previous.amount) === price(current.amount)) continue;
    insert.run(after.id, current.label, current.unitText, time, current.amount, previous?.amount ?? null);
  }
  for (const [key, previous] of oldQuotes) {
    if (!newQuotes.has(key)) insert.run(after.id, previous.label, previous.unitText, time, null, null);
  }
}

function beijingDays(now: number) {
  const today = Math.floor((now + BEIJING_OFFSET) / DAY) * DAY;
  return Array.from({ length: 7 }, (_, i) => {
    const day = today - (6 - i) * DAY;
    return {
      date: new Date(day).toISOString().slice(0, 10),
      cutoff: Math.min(day + DAY - BEIJING_OFFSET - 1, now),
    };
  });
}

const eventColumns = `
  'price-' || h.id AS id, s.id AS stationId, s.name AS stationName,
  h.label, h.unit_text AS unit, h.previous_amount AS before, h.amount AS after,
  h.effective_ms AS effectiveMs`;
const publicEvent = `
  JOIN stations s ON s.id = h.station_id
  WHERE h.previous_amount IS NOT NULL AND h.effective_ms <= ? AND s.publication_status = 'published'`;

function asEvent({ effectiveMs, ...row }: Adjustment): MarketEvent {
  return {
    ...row,
    kind: "price",
    title: `${row.stationName}${row.label ? ` · ${row.label}` : ""} 调价`,
    body: `单价由 ${row.before} 元/${row.unit} 调整为 ${row.after} 元/${row.unit}。`,
    publishedAt: new Date(effectiveMs).toISOString(),
  };
}

/** A shared link can outlive the bounded feed, but never the station's visibility. */
export function getPriceEvent(db: Database.Database, id: string, now = new Date()): MarketEvent | null {
  const match = /^price-([1-9]\d{0,18})$/.exec(id);
  if (!match) return null;
  const row = db.prepare<[number, string], Adjustment>(`
    SELECT ${eventColumns} FROM public_price_history h ${publicEvent} AND h.id = ?
  `).get(now.getTime(), match[1]);
  return row ? asEvent(row) : null;
}

export function getPriceHistory(
  db: Database.Database,
  stations: PublicStation[],
  now = new Date(),
): { events: MarketEvent[]; trends: Record<string, PricePoint[]> } {
  if (!stations.length) return { events: [], trends: {} };
  const days = beijingDays(now.getTime());
  const quotes = stations.flatMap(station => station.quotes.map(quote => [
    station.id, quote.id, quote.label.trim(), quote.unitText.trim(),
  ]));

  return db.transaction(() => {
    // One indexed as-of lookup per endpoint, including the last change before the
    // window. Never fall back to today's price for dates preceding publication.
    const points = db.prepare<[string, string], { quoteId: string; day: number; amount: string | null }>(`
      SELECT json_extract(q.value, '$[1]') AS quoteId, d.key AS day, (
        SELECT h.amount FROM public_price_history h
        WHERE h.station_id = s.id AND h.label = json_extract(q.value, '$[2]')
          AND h.unit_text = json_extract(q.value, '$[3]') AND h.effective_ms <= d.value
        ORDER BY h.effective_ms DESC, h.id DESC LIMIT 1
      ) AS amount
      FROM json_each(?) q
      CROSS JOIN stations s ON s.id = json_extract(q.value, '$[0]')
      CROSS JOIN json_each(?) d
      WHERE s.publication_status = 'published'
    `).iterate(JSON.stringify(quotes), JSON.stringify(days.map(day => day.cutoff)));
    const trends = new Map<string, PricePoint[]>();
    for (const { quoteId, day, amount } of points) {
      const series = trends.get(quoteId) ?? [];
      series[day] = { date: days[day].date, amount: amount === null ? null : Number(amount) };
      trends.set(quoteId, series);
    }

    // Drive the limited feed by publication time, not by station: otherwise SQLite
    // can sort every matching station's entire history before applying the limit.
    const adjustments = db.prepare<[number, string, number], Adjustment>(`
      SELECT ${eventColumns}
      FROM public_price_history h INDEXED BY idx_public_price_events
      ${publicEvent}
        AND h.station_id IN (SELECT value FROM json_each(?))
      ORDER BY h.effective_ms DESC, h.id DESC LIMIT ?
    `).all(now.getTime(), JSON.stringify(stations.map(station => station.id)), EVENT_LIMIT);
    return { events: adjustments.map(asEvent), trends: Object.fromEntries(trends) };
  })();
}

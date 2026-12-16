import "server-only";

import type { Database } from "./mysql";
import type { MarketEvent, PricePoint } from "./portal-types";
import type { PublicStation, Station, StationQuote } from "./types";

type Quote = Pick<StationQuote, "label" | "unitText" | "amount">;
type Adjustment = Required<Pick<MarketEvent, "stationId" | "stationName" | "label" | "unit" | "before" | "after">> & {
  sequenceId: number | string;
  effectiveMs: number;
};
type HistoryRow = { quoteId: string; dayIndex: number; amount: string | null } | ({ quoteId: null } & Adjustment);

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

function prepareInsert(db: Database) {
  return db.prepare(`
    INSERT INTO public_price_history (station_id, label, unit_text, effective_ms, amount, previous_amount)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
}

/** Explicit data backfill only. Legacy change logs may contain draft prices. */
export async function initPriceHistory(db: Database): Promise<void> {
  await db.transaction(async () => {
    const candidates = await db.prepare(`
      SELECT s.id FROM stations s
      WHERE s.publication_status = 'published' AND NOT EXISTS (
        SELECT 1 FROM public_price_history h WHERE h.station_id = s.id
      )
    `).all<{ id: string }>();
    // Take only candidate parent locks, in the same order as batch station edits.
    // After waiting, recheck both publication and the absence of earlier history.
    const lock = db.prepare(`
      SELECT public_updated_at AS publicUpdatedAt FROM stations
      WHERE id = ? AND publication_status = 'published' FOR UPDATE
    `);
    const snapshots = db.prepare(`
      SELECT q.label, q.unit_text AS unitText, q.amount FROM station_quotes q
      WHERE q.station_id = ? AND NOT EXISTS (
        SELECT 1 FROM public_price_history h WHERE h.station_id = q.station_id
      )
      ORDER BY q.sort_order, q.id
    `);
    const insert = prepareInsert(db);
    const now = Date.now();
    for (const id of candidates.map(row => row.id).sort()) {
      const station = await lock.get<{ publicUpdatedAt: string | null }>(id);
      if (!station) continue;
      const since = Date.parse(station.publicUpdatedAt ?? "");
      for (const quote of await snapshots.all<Quote>(id)) {
        if (!quote.unitText.trim() || price(quote.amount) === null) continue;
        await insert.run(id, quote.label.trim(), quote.unitText.trim(),
          Number.isFinite(since) ? since : now, quote.amount, null);
      }
    }
  });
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
export async function recordPriceHistory(
  db: Database,
  before: Station | null,
  after: Station | null,
  at: string,
): Promise<void> {
  if (!after) {
    if (before) await db.prepare("DELETE FROM public_price_history WHERE station_id = ?").run(before.id);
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
    await insert.run(after.id, current.label, current.unitText, time, current.amount, previous?.amount ?? null);
  }
  for (const [key, previous] of oldQuotes) {
    if (!newQuotes.has(key)) await insert.run(after.id, previous.label, previous.unitText, time, null, null);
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
  h.id AS sequenceId, s.id AS stationId, s.name AS stationName,
  h.label, h.unit_text AS unit, h.previous_amount AS \`before\`, h.amount AS \`after\`,
  h.effective_ms AS effectiveMs`;
const publicEvent = `
  JOIN stations s ON s.id = h.station_id
  WHERE h.is_adjustment = 1 AND h.effective_ms <= ? AND s.publication_status = 'published'`;

function asEvent({ sequenceId, stationId, stationName, label, unit, before, after, effectiveMs }: Adjustment): MarketEvent {
  return {
    id: `price-${sequenceId}`,
    stationId, stationName, label, unit, before, after,
    kind: "price",
    title: `${stationName}${label ? ` · ${label}` : ""} 调价`,
    body: `单价由 ${before} 元/${unit} 调整为 ${after} 元/${unit}。`,
    publishedAt: new Date(effectiveMs).toISOString(),
  };
}

/** A shared link can outlive the bounded feed, but never the station's visibility. */
export async function getPriceEvent(db: Database, id: string, now = new Date()): Promise<MarketEvent | null> {
  const match = /^price-([1-9]\d{0,18})$/.exec(id);
  if (!match) return null;
  const row = await db.prepare(`
    SELECT ${eventColumns} FROM public_price_history h ${publicEvent} AND h.id = CAST(? AS UNSIGNED)
  `).get<Adjustment>(now.getTime(), match[1]);
  return row ? asEvent(row) : null;
}

export async function getPriceHistory(
  db: Database,
  stations: PublicStation[],
  now = new Date(),
): Promise<{ events: MarketEvent[]; trends: Record<string, PricePoint[]> }> {
  if (!stations.length) return { events: [], trends: {} };
  const days = beijingDays(now.getTime());
  const quotes = stations.flatMap(station => station.quotes.map(quote => [
    station.id, quote.id, quote.label.trim(), quote.unitText.trim(),
  ]));

  // One statement gives both branches the same visibility snapshot at READ COMMITTED.
  // Each endpoint looks back beyond the window if necessary. Only real adjustments
  // enter the bounded feed, including for visible stations with no current quotes.
  const rows = await db.prepare(`
    SELECT q.quote_id AS quoteId, d.day_no - 1 AS dayIndex, (
      SELECT h.amount FROM public_price_history h
      WHERE h.station_id = s.id AND h.label = q.label AND h.unit_text = q.unit_text
        AND h.effective_ms <= d.cutoff_ms
      ORDER BY h.effective_ms DESC, h.id DESC LIMIT 1
    ) AS amount,
      NULL AS sequenceId, NULL AS stationId, NULL AS stationName, NULL AS label,
      NULL AS unit, NULL AS \`before\`, NULL AS \`after\`, NULL AS effectiveMs
    FROM JSON_TABLE(CAST(? AS JSON), '$[*]' COLUMNS (
      station_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin PATH '$[0]',
      quote_id VARCHAR(128) CHARACTER SET utf8mb4 PATH '$[1]',
      label VARCHAR(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin PATH '$[2]',
      unit_text VARCHAR(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin PATH '$[3]'
    )) AS q
    JOIN stations s ON s.id = q.station_id
    CROSS JOIN JSON_TABLE(CAST(? AS JSON), '$[*]' COLUMNS (day_no FOR ORDINALITY, cutoff_ms BIGINT PATH '$')) AS d
    WHERE s.publication_status = 'published'
    UNION ALL
    (
      SELECT NULL, NULL, NULL, ${eventColumns}
      FROM public_price_history h ${publicEvent}
        AND h.station_id IN (
          SELECT wanted.station_id FROM JSON_TABLE(CAST(? AS JSON), '$[*]' COLUMNS (
            station_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin PATH '$'
          )) AS wanted
        )
      ORDER BY h.effective_ms DESC, h.id DESC LIMIT ${EVENT_LIMIT}
    )
    ORDER BY effectiveMs DESC, sequenceId DESC
  `).all<HistoryRow>(JSON.stringify(quotes), JSON.stringify(days.map(day => day.cutoff)),
    now.getTime(), JSON.stringify(stations.map(station => station.id)));
  const trends = new Map<string, PricePoint[]>();
  const events: MarketEvent[] = [];
  for (const row of rows) {
    if (row.quoteId === null) {
      events.push(asEvent(row));
      continue;
    }
    const { quoteId, dayIndex, amount } = row;
    const series = trends.get(quoteId) ?? [];
    series[dayIndex] = { date: days[dayIndex].date, amount: amount === null ? null : Number(amount) };
    trends.set(quoteId, series);
  }
  return { events, trends: Object.fromEntries(trends) };
}

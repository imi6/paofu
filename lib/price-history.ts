import "server-only";

import type { Database } from "./mysql";
import type { MarketEvent, PriceBasis, PricePoint } from "./portal-types";
import type { PublicStation, Station, StationQuote } from "./types";

type Quote = Pick<StationQuote, "label" | "unitText" | "amount">;
type PriceStation = {
  id: string;
  publicationStatus: Station["publicationStatus"];
  quotes: Quote[];
};
type Adjustment = Required<Pick<MarketEvent, "stationId" | "stationName" | "label" | "unit" | "before" | "after">> & {
  sequenceId: number | string;
  effectiveMs: number;
};
type PriceHistoryRow = {
  stationId: string;
  label: string;
  unitText: string;
  effectiveMs: number | string;
  amount: string | null;
  sequenceId: number | string;
};
type PriceBasisRow = {
  basisAmount: string | null;
  basisMs: number | string;
} & (Adjustment | { sequenceId: null });

const DAY = 86_400_000;
const BEIJING_OFFSET = 8 * 3_600_000;
const EVENT_LIMIT = 200;
const BASIS_EVENT_LIMIT = 50;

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

function publicQuotes(station: PriceStation | null) {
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
  before: PriceStation | null,
  after: PriceStation | null,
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
      start: day - BEIJING_OFFSET,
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

export async function getPriceBasis(
  db: Database,
  stationId: string,
  quoteId: string,
  date: string,
  now = new Date(),
): Promise<PriceBasis | null> {
  if ([stationId, quoteId].some(id => typeof id !== "string" || !id || id.length > 128 || id.trim() !== id)) return null;
  if (!Number.isFinite(now.getTime())) return null;
  const day = beijingDays(now.getTime()).find(day => day.date === date);
  if (!day) return null;

  // One snapshot for visibility, the closing record (including interruptions), and
  // that day's adjustments. A carried or initial price needs no matching event.
  const rows = await db.prepare(`
    SELECT s.basisAmount, s.basisMs, ${eventColumns}
    FROM (
      SELECT s.id, s.name, p.label, p.unit_text, p.amount AS basisAmount, p.effective_ms AS basisMs
      FROM stations s JOIN station_quotes q ON q.station_id = s.id
      JOIN public_price_history p ON p.station_id = s.id
        AND p.label = TRIM(q.label) AND p.unit_text = TRIM(q.unit_text)
      WHERE s.publication_status = 'published' AND s.id = ? AND q.id = ? AND p.effective_ms <= ?
      ORDER BY p.effective_ms DESC, p.id DESC LIMIT 1
    ) s
    LEFT JOIN public_price_history h ON h.station_id = s.id AND h.label = s.label AND h.unit_text = s.unit_text
      AND h.is_adjustment = 1 AND h.effective_ms BETWEEN ? AND ?
    ORDER BY h.effective_ms DESC, h.id DESC LIMIT ${BASIS_EVENT_LIMIT + 1}
  `).all<PriceBasisRow>(stationId, quoteId, day.cutoff, day.start, day.cutoff);
  const basis = rows[0];
  if (!basis?.basisAmount || price(basis.basisAmount) === null) return null;
  const effectiveAt = new Date(Number(basis.basisMs));
  if (!Number.isFinite(effectiveAt.getTime())) return null;
  return {
    date,
    amount: Number(basis.basisAmount),
    effectiveAt: effectiveAt.toISOString(),
    events: rows.slice(0, BASIS_EVENT_LIMIT).flatMap(row => row.sequenceId === null ? [] : [asEvent(row)]),
    truncated: rows.length > BASIS_EVENT_LIMIT,
  };
}

export async function getPriceHistory(
  db: Database,
  stations: PublicStation[],
  now = new Date(),
): Promise<{ events: MarketEvent[]; trends: Record<string, PricePoint[]> }> {
  if (!stations.length) return { events: [], trends: {} };
  const days = beijingDays(now.getTime());
  const trends = new Map<string, PricePoint[]>();
  const stationIds = stations.map(station => station.id);
  const stationPlaceholders = stationIds.map(() => "?").join(",");

  // MySQL 5.7 不支持该 JSON 表函数。使用普通参数读取站点历史，
  // 再在 TypeScript 中计算每个报价最近七天的快照。
  // 两个查询使用同一个连接和事务，减少调价恰好发生在查询之间造成的差异。
  return db.transaction(async () => {
    const publishedRows = await db.prepare(`
      SELECT id FROM stations
      WHERE publication_status = 'published' AND id IN (${stationPlaceholders})
    `).all<{ id: string }>(...stationIds);
    const publishedStationIds = new Set(publishedRows.map(row => row.id));
    const history = await db.prepare(`
      SELECT h.station_id AS stationId, h.label, h.unit_text AS unitText,
        h.effective_ms AS effectiveMs, h.amount, h.id AS sequenceId
      FROM public_price_history h JOIN stations s ON s.id = h.station_id
      WHERE s.publication_status = 'published' AND h.station_id IN (${stationPlaceholders})
        AND h.effective_ms <= ?
      ORDER BY h.station_id, h.label, h.unit_text, h.effective_ms, h.id
    `).all<PriceHistoryRow>(...stationIds, now.getTime());
    const historyByQuote = new Map<string, PriceHistoryRow[]>();
    for (const row of history) {
      const key = JSON.stringify([row.stationId, row.label, row.unitText]);
      const list = historyByQuote.get(key) ?? [];
      list.push(row);
      historyByQuote.set(key, list);
    }
    for (const station of stations) {
      if (!publishedStationIds.has(station.id)) continue;
      for (const quote of station.quotes) {
        const label = quote.label.trim();
        const unitText = quote.unitText.trim();
        const records = historyByQuote.get(JSON.stringify([station.id, label, unitText])) ?? [];
        const series: PricePoint[] = [];
        for (const [dayIndex, day] of days.entries()) {
          let amount: string | null = null;
          for (const record of records) {
            if (Number(record.effectiveMs) > day.cutoff) break;
            amount = record.amount;
          }
          series[dayIndex] = { date: day.date, amount: amount === null ? null : Number(amount) };
        }
        trends.set(quote.id, series);
      }
    }

    const events = await db.prepare(`
      SELECT ${eventColumns} FROM public_price_history h ${publicEvent}
        AND h.station_id IN (${stationPlaceholders})
      ORDER BY h.effective_ms DESC, h.id DESC LIMIT ${EVENT_LIMIT}
    `).all<Adjustment>(now.getTime(), ...stationIds).then(rows => rows.map(asEvent));
    return { events, trends: Object.fromEntries(trends) };
  });
}

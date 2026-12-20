import { displayTier, displayUnit, i18n, type Locale } from "./i18n";
import type { MarketStation, Stock } from "./portal-types";
import { formatPrice } from "./price-display";
import type { StationQuote } from "./types";

export const BOARD_KEY = "pf.board.v1";
const RESTOCK_THRESHOLD = 5;

interface BoardRow {
  name: string;
  status: MarketStation["collectionStatus"];
  mode: Stock["mode"] | null;
  stock: number | null;
  rates: Record<string, { amount: number; unit: string }>;
}

export interface BoardSnapshot {
  rows: Record<string, BoardRow>;
}

const kinds = {
  pause: [1, "warn"], priceZero: [2, "down"], zero: [3, "down"], low: [4, "warn"],
  resume: [5, "up"], restock: [6, "up"], priceDown: [7, "down"], priceUp: [8, "up"],
} as const;

export interface VisitChange {
  priority: number;
  kind: keyof typeof kinds;
  stationId: string;
  label: string;
  value: string;
  tone: "up" | "down" | "warn";
}

// The public market substitutes a paused, undated zero when inventory is absent.
export function knownStock(stock: Stock | null | undefined): stock is Stock {
  return !!stock && ["open", "legacy", "paused"].includes(stock.mode) &&
    Number.isSafeInteger(stock.available) && stock.available >= 0 &&
    !(stock.mode === "paused" && stock.available === 0 && stock.updatedAt === null && !stock.message);
}

export function validRate(quote: StationQuote) {
  const amount = quote?.amount;
  if (typeof quote?.unitText !== "string" || !quote.unitText.trim()) return false;
  if (typeof amount !== "number" && (typeof amount !== "string" || !amount.trim())) return false;
  return Number.isFinite(Number(amount)) && Number(amount) >= 0;
}

export function boardSnapshot(stations: MarketStation[]): BoardSnapshot {
  return { rows: Object.fromEntries(stations.map(s => {
    const stock = knownStock(s.stock) ? s.stock : null;
    return [s.id, {
      name: s.name, status: s.collectionStatus, mode: stock?.mode ?? null, stock: stock?.available ?? null,
      rates: Object.fromEntries((s.quotes ?? []).filter(validRate).map(q => [
        q.label || "统一价", { amount: Number(q.amount), unit: q.unitText },
      ])),
    }];
  })) };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseBoardSnapshot(raw: string | null): BoardSnapshot | null {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw);
    if (!record(saved?.rows)) return null;
    for (const row of Object.values(saved.rows)) {
      if (!record(row) || typeof row.name !== "string" || !record(row.rates) ||
          typeof row.status !== "string" || !["unknown", "paused", "collecting", "full"].includes(row.status) ||
          (row.mode !== null && (typeof row.mode !== "string" || !["open", "paused", "legacy"].includes(row.mode))) ||
          (row.stock === null) !== (row.mode === null) ||
          (row.stock !== null && (typeof row.stock !== "number" || !Number.isSafeInteger(row.stock) || row.stock < 0))) return null;
      for (const rate of Object.values(row.rates)) {
        if (!record(rate) || typeof rate.unit !== "string" || typeof rate.amount !== "number" ||
            !Number.isFinite(rate.amount) || rate.amount < 0) return null;
      }
    }
    return saved;
  } catch {
    return null;
  }
}

// Only compare like-for-like tiers and known counts. A missing quote is not a zero price.
function* compareRows(previous: BoardSnapshot, current: BoardSnapshot) {
  for (const [stationId, row] of Object.entries(current.rows)) {
    if (!Object.hasOwn(previous.rows, stationId)) continue;
    const before = previous.rows[stationId];
    const delta = before.stock === null || row.stock === null ? 0 : row.stock - before.stock;
    const restock = row.mode === "open" && delta > 0 && (before.stock === 0 || delta >= RESTOCK_THRESHOLD);
    const rates = Object.entries(row.rates).flatMap(([tier, rate]) => {
      const old = before.rates[tier];
      if (old?.unit !== rate.unit || old.amount === rate.amount) return [];
      return [{ tier, unit: rate.unit, from: old.amount, to: rate.amount }];
    });
    yield { stationId, row, before, delta, restock, rates };
  }
}

export function visitChanges(previous: BoardSnapshot | null, current: BoardSnapshot, locale: Locale = "zh-CN"): VisitChange[] {
  if (!previous) return [];
  const { t } = i18n(locale);
  const changes: VisitChange[] = [];
  for (const { stationId, row, before, restock, rates } of compareRows(previous, current)) {
    const add = (kind: VisitChange["kind"], value: string, label = row.name) => {
      const [priority, tone] = kinds[kind];
      changes.push({ priority, kind, stationId, label, value, tone });
    };

    // Intake and claims are managed independently. Do not infer a pause from zero seats.
    if (row.status === "paused" && before.status !== "paused") add("pause", t("暂停收量", "Intake paused"));
    else if (row.mode === "paused" && before.mode === "open") add("pause", t("暂停领号", "Claims paused"));
    if (row.mode === "open" && row.stock !== null && row.stock > 0) {
      if (before.status === "paused" && row.status === "collecting") add("resume", t("恢复收量", "Intake resumed"));
      else if (before.mode === "paused") add("resume", t("恢复领号", "Claims resumed"));
    }

    if (row.mode === "open" && row.stock !== null && before.stock !== null) {
      const seats = `${before.stock} → ${row.stock} ${t("个", row.stock === 1 ? "seat" : "seats")} · `;
      if (restock) add("restock", seats + t("补货", "Restocked"));
      else if (before.stock > 0 && row.stock === 0) add("zero", seats + t("已领完", "Sold out"));
      else if (before.stock > 5 && row.stock <= 5) add("low", seats + t("即将领完", "Almost gone"));
      else if (before.stock > 10 && row.stock <= 10) add("low", seats + t("库存较少", "Low stock"));
    }
    for (const { tier, unit, from, to } of rates) {
      add(to === 0 ? "priceZero" : to > from ? "priceUp" : "priceDown",
        `${formatPrice(from, locale)} → ${formatPrice(to, locale)} / ${displayUnit(unit, locale)}`,
        `${row.name} · ${displayTier(tier, locale)}`);
    }
  }
  return changes.sort((a, b) => a.priority - b.priority);
}

export interface RowFlash {
  row: "up" | "down" | "restock";
  stock?: "up" | "down" | "restock";
  rates: Map<string, "up" | "down">;
}

// Live feedback also includes small inventory movements below the visit alert thresholds.
export function boardFlashes(previous: BoardSnapshot, current: BoardSnapshot) {
  const flashes = new Map<string, RowFlash>();
  for (const { stationId, delta, restock, rates } of compareRows(previous, current)) {
    if (!delta && !rates.length) continue;
    const stock = restock ? "restock" : delta > 0 ? "up" : delta < 0 ? "down" : undefined;
    flashes.set(stationId, {
      stock, row: stock ?? (rates[0].to > rates[0].from ? "up" : "down"),
      rates: new Map(rates.map(({ tier, from, to }) => [tier, to > from ? "up" : "down"])),
    });
  }
  return flashes;
}

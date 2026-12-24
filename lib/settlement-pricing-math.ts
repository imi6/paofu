// Pure settlement pricing math. USD quotas use 4 decimal places, CNY per USD
// prices use up to 4 decimals, and payable CNY is rounded half-up to cents.

export type SettlementTier = { fromUsd: string; priceCny: string };

export type SettlementSegment = {
  fromUsd: string;
  toUsd: string;
  usd: string;
  priceCny: string;
  cny: string;
};

export type SettlementQuote = { amountCny: string; segments: SettlementSegment[] };

const SCALE_USD = 10_000n;
const SCALE_PRICE = 10_000n;
const SCALE_PRODUCT = SCALE_USD * SCALE_PRICE;

export function parseUsdUnits(value: unknown): bigint | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{1,12})\.(\d{4})$/.exec(value);
  if (!match) return null;
  return BigInt(match[1]) * SCALE_USD + BigInt(match[2]);
}

export function formatUsdUnits(units: bigint): string {
  return `${units / SCALE_USD}.${String(units % SCALE_USD).padStart(4, "0")}`;
}

/** Normalizes an operator-entered positive settlement price to 4 decimal places. */
export function canonicalSettlementPrice(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const match = /^(\d{1,12})(?:\.(\d{1,4}))?$/.exec(text);
  if (!match) return null;
  const whole = match[1].replace(/^0+(?=\d)/, "");
  const price = `${whole}.${(match[2] ?? "").padEnd(4, "0")}`;
  return price === "0.0000" ? null : price;
}

function parsePriceUnits(value: unknown): bigint | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{1,12})\.(\d{4})$/.exec(value);
  if (!match) return null;
  return BigInt(match[1]) * SCALE_PRICE + BigInt(match[2]);
}

/** Trims trailing zeros down to at least two decimal places, e.g. 7.2000 → 7.20. */
export function formatSettlementPrice(value: string): string {
  const match = /^(\d+)\.(\d{4})$/.exec(value);
  if (!match) return "—";
  let fraction = match[2].replace(/0+$/, "");
  if (fraction.length < 2) fraction = fraction.padEnd(2, "0");
  return `${match[1]}.${fraction}`;
}

export function formatCnyAmount(value: string): string {
  const match = /^(\d{1,12})\.(\d{2})$/.exec(value);
  if (!match) return "—";
  const grouped = match[1].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `¥${grouped}.${match[2]}`;
}

/**
 * Converts a CNY payable amount to USD/USDT at the site reference rate
 * (CNY per USDT), rounded half-up to cents.
 */
export function cnyToUsdAmount(amountCny: string, rate: string): string | null {
  const cnyMatch = /^(\d{1,12})\.(\d{2})$/.exec(amountCny);
  const rateMatch = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(rate);
  if (!cnyMatch || !rateMatch) return null;
  const rateUnits = BigInt(rateMatch[1]) * 1_000_000n + BigInt((rateMatch[2] ?? "").padEnd(6, "0"));
  if (rateUnits === 0n) return null;
  const cents = BigInt(cnyMatch[1]) * 100n + BigInt(cnyMatch[2]);
  const usdCents = (2n * cents * 1_000_000n + rateUnits) / (2n * rateUnits);
  return `${usdCents / 100n}.${String(usdCents % 100n).padStart(2, "0")}`;
}

export function formatUsdAmount(value: string): string {
  const match = /^(\d{1,12})\.(\d{2})$/.exec(value);
  if (!match) return "—";
  const grouped = match[1].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `$${grouped}.${match[2]}`;
}

function centsToCny(cents: bigint): string {
  return `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

function roundProductToCents(product: bigint): bigint {
  return (product * 100n + SCALE_PRODUCT / 2n) / SCALE_PRODUCT;
}

/**
 * Prices the unsettled interval [settledUsd, totalUsd) using per-member price
 * tiers. A segment takes the latest tier whose fromUsd is at or below its start;
 * segments before any tier use the station's current price.
 */
export function priceSettlementInterval(input: {
  settledUsd: string;
  totalUsd: string;
  tiers: readonly SettlementTier[];
  fallbackPrice: string | null;
}): SettlementQuote | null {
  const settled = parseUsdUnits(input.settledUsd);
  const total = parseUsdUnits(input.totalUsd);
  if (settled === null || total === null || total <= settled) return null;

  const byFrom = new Map<bigint, bigint>();
  for (const tier of input.tiers) {
    const from = parseUsdUnits(tier.fromUsd);
    const price = parsePriceUnits(tier.priceCny);
    if (from === null || price === null || price <= 0n) continue;
    byFrom.set(from, price);
  }
  const tiers = [...byFrom.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const fallback = input.fallbackPrice === null ? null : parsePriceUnits(input.fallbackPrice);
  if (fallback !== null && fallback <= 0n) return null;

  const points = new Set<bigint>([settled, total]);
  for (const [from] of tiers) if (from > settled && from < total) points.add(from);
  const ordered = [...points].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  let product = 0n;
  const segments: SettlementSegment[] = [];
  for (let i = 0; i + 1 < ordered.length; i++) {
    const start = ordered[i];
    const end = ordered[i + 1];
    let price: bigint | null = null;
    for (const [from, tierPrice] of tiers) {
      if (from <= start) price = tierPrice;
      else break;
    }
    if (price === null) price = fallback;
    if (price === null || price <= 0n) return null;
    const segmentProduct = (end - start) * price;
    product += segmentProduct;
    segments.push({
      fromUsd: formatUsdUnits(start),
      toUsd: formatUsdUnits(end),
      usd: formatUsdUnits(end - start),
      priceCny: formatUsdUnits(price),
      cny: centsToCny(roundProductToCents(segmentProduct)),
    });
  }
  if (!segments.length) return null;
  return { amountCny: centsToCny(roundProductToCents(product)), segments };
}

/**
 * The settlement price is the platform's managed quote price (CNY per 1 USD
 * quota), i.e. the primary quote whose unit is 刀/USD. Multi-quote platforms
 * prefer a flat (unlabeled) quote, then the display order.
 */
export type ManagedQuotePrice = {
  amount: string;
  unitText: string;
  label?: string | null;
  sortOrder?: number;
  id?: string;
};

const usdQuoteUnits = /^(刀|usd|美元)$/i;

export function stationManagedSettlementPrice(quotes: readonly ManagedQuotePrice[]): string | null {
  if (!Array.isArray(quotes)) return null;
  const candidates: Array<{ price: string; flat: number; sortOrder: number; id: string; index: number }> = [];
  quotes.forEach((quote, index) => {
    if (!quote || typeof quote.unitText !== "string" || !usdQuoteUnits.test(quote.unitText.trim())) return;
    const price = canonicalSettlementPrice(quote.amount);
    if (!price) return;
    const label = typeof quote.label === "string" ? quote.label.trim() : "";
    candidates.push({
      price,
      flat: label === "" || label === "统一价" ? 0 : 1,
      sortOrder: Number.isFinite(quote.sortOrder) ? Number(quote.sortOrder) : index,
      id: typeof quote.id === "string" ? quote.id : "",
      index,
    });
  });
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    if (a.flat !== b.flat) return a.flat - b.flat;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return a.index - b.index;
  });
  return candidates[0].price;
}

export function isValidCnyAmount(value: unknown): value is string {
  return typeof value === "string" && /^\d{1,12}\.\d{2}$/.test(value);
}

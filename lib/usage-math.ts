import type { Slice, Tier } from "./usage-types";

const MAX_UNITS = 9_999_999_999_999;

function checkUnits(units: number) {
  if (!Number.isSafeInteger(units) || units < 0 || units > MAX_UNITS) {
    throw new Error("用量超出范围或精度不正确。");
  }
}

export function parseUnits(text: string): number {
  const value = text.trim();
  if (!/^\d{1,9}(?:\.\d{1,4})?$/.test(value)) {
    throw new Error("用量须为非负数，整数最多 9 位，小数最多 4 位。");
  }
  const [whole, fraction = ""] = value.split(".");
  return Number(whole + fraction.padEnd(4, "0"));
}

export function formatUnits(units: number): string {
  checkUnits(units);
  const digits = String(units).padStart(5, "0");
  const fraction = digits.slice(-4).replace(/0+$/, "");
  return digits.slice(0, -4) + (fraction ? `.${fraction}` : "");
}

function fixed(value: string, digits: 4 | 6): bigint {
  const pattern = digits === 4 ? /^\d{1,12}(?:\.\d{1,4})?$/ : /^\d{1,12}(?:\.\d{1,6})?$/;
  if (typeof value !== "string" || !pattern.test(value) || !/[1-9]/.test(value)) {
    throw new Error(`${digits === 4 ? "单价" : "汇率"}须为正数，整数最多 12 位，小数最多 ${digits} 位。`);
  }
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(digits, "0"));
}

function checkTiers(tiers: Tier[]) {
  let previous = 0;
  for (const { fromUnits, amount } of tiers) {
    checkUnits(fromUnits);
    if (fromUnits <= previous) throw new Error("阶梯阈值必须大于零且严格递增。");
    fixed(amount, 4);
    previous = fromUnits;
  }
}

export function parseTiers(text: string): Tier[] {
  const value = text.trim();
  if (!value) return [];
  const tiers = value.split(/\r?\n/).map((line) => {
    const fields = line.split("=");
    if (fields.length !== 2) throw new Error("阶梯规则每行须为“阈值=单价”。");
    return { fromUnits: parseUnits(fields[0]), amount: fields[1].trim() };
  });
  checkTiers(tiers);
  return tiers;
}

function checkRange(fromUnits: number, toUnits: number) {
  checkUnits(fromUnits);
  checkUnits(toUnits);
  if (toUnits < fromUnits) throw new Error("累计用量回退，需先核对读数。");
}

export function splitUsage(fromUnits: number, toUnits: number, amount: string, tiers: Tier[]): Slice[] {
  checkRange(fromUnits, toUnits);
  fixed(amount, 4);
  checkTiers(tiers);
  const slices: Slice[] = [];
  for (const tier of tiers) {
    if (tier.fromUnits > fromUnits) {
      if (tier.fromUnits >= toUnits) break;
      slices.push({ fromUnits, toUnits: tier.fromUnits, amount });
      fromUnits = tier.fromUnits;
    }
    amount = tier.amount;
  }
  // Keep a price snapshot even when both readings are identical.
  slices.push({ fromUnits, toUnits, amount });
  return slices;
}

export function priceUsage(slices: Slice[], rate: string): { usageUnits: number; cnyFen: number; usdt: string } {
  const exchange = fixed(rate, 6);
  let usageUnits = 0;
  let total = 0n;
  for (const { fromUnits, toUnits, amount } of slices) {
    checkRange(fromUnits, toUnits);
    const delta = toUnits - fromUnits;
    usageUnits += delta;
    checkUnits(usageUnits);
    total += BigInt(delta) * fixed(amount, 4);
  }
  // 10^4 units × 10^4 price = 10^6 per fen. Round each currency from the same exact sum.
  const fen = (total + 500_000n) / 1_000_000n;
  if (fen > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("金额超出限额，请检查用量。");
  const cents = (total + exchange / 2n) / exchange;
  const usdt = `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
  return { usageUnits, cnyFen: Number(fen), usdt };
}

export function dayAt(at: number, timeZone: string): string {
  if (!Number.isSafeInteger(at) || !timeZone) throw new Error("计量时间或时区无效。");
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone, era: "short", year: "numeric", month: "2-digit", day: "2-digit",
  });
  const { era, year, month, day } = Object.fromEntries(formatter.formatToParts(at).map(({ type, value }) => [type, value]));
  if (era !== "AD" || year.length > 4) throw new Error("计量日期超出范围。");
  return `${year.padStart(4, "0")}-${month}-${day}`;
}

export function nextDay(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith("0000") || day === "9999-12-31") {
    throw new Error("计量日期无效或超出范围。");
  }
  const date = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) throw new Error("计量日期无效。");
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

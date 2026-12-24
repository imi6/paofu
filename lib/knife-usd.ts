// Amounts use 18 fixed decimal places in BigInt until the final display rounding.
const UNIT_PER_FOURTH_DECIMAL = 10n ** 14n;
const HALF_FOURTH_DECIMAL = 5n * 10n ** 13n;

export function knifeUnitsToFour(units: bigint): string {
  const negative = units < 0n;
  const rounded = ((negative ? -units : units) + HALF_FOURTH_DECIMAL) / UNIT_PER_FOURTH_DECIMAL;
  const value = `${rounded / 10_000n}.${String(rounded % 10_000n).padStart(4, "0")}`;
  return negative && rounded !== 0n ? `-${value}` : value;
}

export function formatKnifeUsd(value: string): string {
  const match = /^(-?)(\d+)\.(\d{4})$/.exec(value);
  if (!match) return "—";
  const [, sign, whole, four] = match;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  let fraction = four.replace(/0+$/, "");
  if (fraction.length < 2) fraction = fraction.padEnd(2, "0");
  const zero = /^0+$/.test(whole) && /^0+$/.test(four);
  return `${sign && !zero ? "-" : ""}$${grouped}.${fraction}`;
}

/** Normalizes an operator-entered nonnegative amount to the four-decimal knife format. */
export function canonicalKnifeUsd(value: string): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const match = /^(\d{1,12})(?:\.(\d{1,4}))?$/.exec(text);
  if (!match) return null;
  const whole = match[1].replace(/^0+(?=\d)/, "");
  return `${whole}.${(match[2] ?? "").padEnd(4, "0")}`;
}

function fourDecimalUnits(value: string): bigint | null {
  const match = /^(-?)(\d+)\.(\d{4})$/.exec(value);
  if (!match) return null;
  const units = BigInt(match[2]) * 10_000n + BigInt(match[3]);
  return match[1] ? -units : units;
}

/** Amount still available to settle: max(0, total supplied − already settled). */
export function remainingKnifeUsd(totalUsd: string, settledUsd: string | null | undefined): string | null {
  const total = fourDecimalUnits(totalUsd);
  const settled = fourDecimalUnits(settledUsd ?? "0.0000");
  if (total === null || settled === null) return null;
  const remaining = total - settled;
  const units = remaining > 0n ? remaining : 0n;
  return `${units / 10_000n}.${String(units % 10_000n).padStart(4, "0")}`;
}

/**
 * Whole-dollar withdrawable amount: drops the decimal (sub-dollar) part so it
 * stays in the balance and can be settled together with later usage.
 */
export function wholeKnifeUsd(value: string): string | null {
  const units = fourDecimalUnits(value);
  if (units === null) return null;
  const whole = (units < 0n ? -units : units) / 10_000n;
  return `${units < 0n && whole !== 0n ? "-" : ""}${whole}.0000`;
}

/** Adds two four-decimal knife USD amounts exactly. */
export function addKnifeUsd(leftUsd: string, rightUsd: string): string | null {
  const left = fourDecimalUnits(leftUsd);
  const right = fourDecimalUnits(rightUsd);
  if (left === null || right === null) return null;
  const total = left + right;
  const negative = total < 0n;
  const abs = negative ? -total : total;
  return `${negative ? "-" : ""}${abs / 10_000n}.${String(abs % 10_000n).padStart(4, "0")}`;
}

/** Rounds an arbitrary decimal amount string to the 4-decimal knife format. */
export function roundUsdToFour(value: string): string | null {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) return null;
  const [, sign, whole, fraction = ""] = match;
  const digits = (fraction + "0000").slice(0, 4);
  const next = (fraction + "0000")[4];
  let units = BigInt(whole) * 10_000n + BigInt(digits);
  if (next >= "5") units += 1n;
  const text = `${units / 10_000n}.${String(units % 10_000n).padStart(4, "0")}`;
  return sign && units !== 0n ? `-${text}` : text;
}

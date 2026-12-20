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

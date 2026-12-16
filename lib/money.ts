const SCALE = 1_000_000n;

// Keep every input in millionths, with a bounded integer part before parsing.
function fixed(value: string, precision: 4 | 6): bigint | null {
  if (typeof value !== "string" || !/^\d{1,12}(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > precision) return null;
  return BigInt(whole + fraction.padEnd(6, "0"));
}

function rounded(total: bigint, divisor: bigint): string {
  const cents = (total * 100n + divisor / 2n) / divisor;
  return `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

/** 单价为人民币，汇率为每 USDT 对应的人民币。两种结果分别从未舍入的总额计算。 */
export function estimate(amount: string, usage: string, rate: string): { cny: string; usdt: string } | null {
  const price = fixed(amount, 4);
  const quantity = fixed(usage, 6);
  const exchange = fixed(rate, 6);
  if (price === null || quantity === null || exchange === null || exchange === 0n) return null;

  const total = price * quantity;
  return {
    cny: rounded(total, SCALE * SCALE),
    usdt: rounded(total, SCALE * exchange),
  };
}

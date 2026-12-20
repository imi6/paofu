const SCALE = 1_000_000n;
const CENT = (SCALE * SCALE) / 100n;
const USAGE_SCALE = 10_000n;

function fixed(value: string, precision: 4 | 6): bigint | null {
  if (typeof value !== "string" || !/^\d{1,12}(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > precision) return null;
  return BigInt(whole + fraction.padEnd(6, "0"));
}

function money(total: bigint): string {
  const magnitude = total < 0n ? -total : total;
  const cents = (magnitude + CENT / 2n) / CENT;
  const sign = total < 0n && cents !== 0n ? "-" : "";
  return `${sign}${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

function ceilDiv(value: bigint, divisor: bigint): bigint {
  return (value + divisor - 1n) / divisor;
}

function formatUsage(value: bigint): string {
  const fraction = String(value % USAGE_SCALE).padStart(4, "0").replace(/0+$/, "");
  return `${value / USAGE_SCALE}${fraction ? `.${fraction}` : ""}`;
}

/**
 * 整数部分最多 12 位，人民币输入最多 4 位小数，日用量最多 6 位。
 * 收入和净收益仅在显示时四舍五入到分。绝对值不足半分显示为 0.00，
 * 回本判断、天数和累计用量仍按未舍入的净收益计算，精确到 0.0000000001 元。
 */
export function estimatePayback(
  price: string,
  cost: string,
  dailyUsage: string,
  dailyCost: string,
): { dailyRevenue: string; dailyNet: string; days: string | null; usage: string | null } | null {
  const unitPrice = fixed(price, 4);
  const investment = fixed(cost, 4);
  const quantity = fixed(dailyUsage, 6);
  const extra = fixed(dailyCost === "" ? "0" : dailyCost, 4);
  if (!unitPrice || !quantity || investment === null || extra === null) return null;

  const revenue = unitPrice * quantity;
  const net = revenue - extra * SCALE;
  const amounts = { dailyRevenue: money(revenue), dailyNet: money(net) };
  if (net <= 0n) return { ...amounts, days: null, usage: null };

  // 投入与日用量的乘积和净收益同为 SCALE²，直接相除，不用向上取整后的天数。
  return {
    ...amounts,
    days: String(ceilDiv(investment * SCALE, net)),
    usage: formatUsage(ceilDiv(investment * quantity * USAGE_SCALE, net)),
  };
}

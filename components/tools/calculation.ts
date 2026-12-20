export interface Values {
  price: string;
  cost: string;
  accounts: string;
  extra: string;
  usage: string;
}

// Keep the original decimal scale until the required rounding step.
function decimal(text: string) {
  if (text.length > 32 || !/^(?:\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return { value: BigInt(whole + fraction), scale: 10n ** BigInt(fraction.length) };
}

type Decimal = NonNullable<ReturnType<typeof decimal>>;
const round = (n: bigint, d: bigint) => (n + d / 2n) / d;
const ceil = (n: bigint, d: bigint) => (n + d - 1n) / d;
const cents = (n: Decimal) => round(n.value * 100n, n.scale);

export function unitPrice(text: string) {
  const rate = decimal(text);
  return rate && rate.value * 10000n >= rate.scale && rate.value <= 100000n * rate.scale ? rate : null;
}

export function revenue(usage: Decimal | null, rate: Decimal | null) {
  return usage && rate ? round(usage.value * rate.value * 100n, usage.scale * rate.scale) : null;
}

export function calculate(input: Values) {
  const price = unitPrice(input.price);
  const cost = decimal(input.cost);
  const extra = decimal(input.extra);
  const accounts = /^\d{1,32}$/.test(input.accounts) ? BigInt(input.accounts) : 0n;
  const usage = decimal(input.usage);
  const invalid = {
    price: !price, cost: !cost, extra: !extra, accounts: !accounts, usage: !!input.usage && !usage,
  };
  if (!price || !cost || !extra || !accounts || invalid.usage) return { invalid, usage, result: null };

  const total = cents(cost) + cents(extra);
  const income = revenue(usage, price);
  const net = income === null ? null : income - total;
  // A unit of usage earns 100 × price in cents. Divide before rounding upwards.
  const result = {
    total, income, net,
    share: round(total, accounts),
    single: ceil(total * price.scale, price.value * 100n),
    group: ceil(total * price.scale, price.value * 100n * accounts),
    progress: income === null ? null : income >= total ? 1000n : income * 1000n / total,
    roi: net !== null && net > 0n && total > 0n ? round(net * 1000n, total) : null,
  };
  return { invalid, usage, result };
}

export function money(value: bigint | null | undefined, locale: string) {
  if (value == null) return "—";
  const abs = value < 0n ? -value : value;
  return `${value < 0n ? "−" : ""}¥${(abs / 100n).toLocaleString(locale)}.${String(abs % 100n).padStart(2, "0")}`;
}

export function percent(tenths: bigint) {
  return `${tenths / 10n}.${tenths % 10n}%`;
}

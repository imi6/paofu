/** Homepage card total: all linked platforms' unsettled USD combined. */
export interface MemberUnsettledSummary {
  usd: string;
  platforms: number;
}

export interface YesterdayBillSummary {
  date: string;
  count: number;
  unpriced: number;
  cnyFen: number;
  usdt: string;
}

/** Beijing calendar date key (`YYYY-MM-DD`) shifted by the given number of days. */
export function beijingDateKey(now: Date = new Date(), offsetDays = 0): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? NaN);
  const shifted = new Date(Date.UTC(read("year"), read("month") - 1, read("day") + offsetDays));
  return shifted.toISOString().slice(0, 10);
}

import { formatCny, getMemberBills, validBillingDate, type Bill } from "@/lib/billing";
import type { ExternalSummary } from "@/lib/external-summary";
import { billStatus, displayContent, displayTier, displayUnit, translate, type Locale } from "@/lib/i18n";
import { dayAt, formatUnits } from "@/lib/usage-math";
import type { MeterView } from "@/lib/usage-types";

export function meterDays(meter: MeterView) {
  return {
    current: meter.days.find((day) => day.day === meter.day),
    unbilled: meter.days.filter((day) => day.billId === null),
  };
}

// A metered bill's legacy amount column may only represent the first segment.
export function billPrice(bill: Bill, locale: Locale, unit?: string) {
  if (bill.segments && bill.segments.length > 1) return translate(locale, "分段", "Segmented");
  const amount = bill.segments?.[0]?.amount ?? bill.amount;
  return unit === undefined ? amount : `¥${amount}/${unit}`;
}

export function segmentReason(reason: string, locale: Locale) {
  const t = translate.bind(null, locale);
  switch (reason) {
    case "baseline": return t("起始读数", "Baseline");
    case "sync": return t("同步", "Sync");
    case "price": return t("调价", "Price change");
    case "close": return t("封账", "Close");
    case "rollover": return t("跨日", "Day change");
    case "rollback": return t("读数回退", "Counter reset");
    case "manual": return t("手工录入", "Manual entry");
    default: return t("其他", "Other");
  }
}

export interface BillFilters {
  station?: string;
  status?: string;
  month?: string;
  date?: string;
}

export async function getStatement(memberId: string, filters: BillFilters) {
  return buildStatement(memberId, await getMemberBills(memberId), filters, Date.now());
}

export function buildStatement(memberId: string, rows: Bill[], filters: BillFilters, now: number) {
  const all = rows.filter(bill => bill.memberId === memberId);
  const yesterday = dayAt(now - 86_400_000, "Asia/Shanghai");
  const yesterdayDue = unpaidOnDate(all, yesterday);
  const stations = new Map(all.map((bill) => [bill.stationId, bill.stationName]));
  const station = typeof filters.station === "string" ? filters.station : "";
  const status = typeof filters.status === "string" ? filters.status : "";
  // Old links can contain both fields. A valid day takes precedence over the month.
  const date = typeof filters.date === "string" && validBillingDate(filters.date) ? filters.date : "";
  const month = !date && typeof filters.month === "string" && validBillingDate(`${filters.month}-01`) ? filters.month : "";
  const bills = billsOnDate(all, date).filter((bill) =>
    (!station || station === bill.stationId) && (!status || status === bill.status) &&
    (!month || (bill.startDate.slice(0, 7) <= month && bill.endDate.slice(0, 7) >= month)),
  );
  const params = new URLSearchParams({ station, status, month });
  if (date) params.set("date", date);
  return { bills, stations, station, status, month, date, query: params.toString(), yesterday, yesterdayDue };
}

export type LinkedBindingSnapshot = { bindingId: string; stationId: string; summary: ExternalSummary };

// The station filter comes from a claimed seat / linked account. Show only the
// background-synced summary stored for that station's approved binding.
export function linkedAccountSummary(
  stationId: string,
  bindings: ReadonlyArray<{ id: string; stationId: string; status: string; masked: string; provider?: "apihub" | "119" }>,
  snapshots: readonly LinkedBindingSnapshot[],
) {
  if (!stationId) return null;
  const binding = bindings.find(item => item.stationId === stationId && item.status === "approved");
  if (!binding) return null;
  const snapshot = snapshots.find(item =>
    item.bindingId === binding.id && item.stationId === stationId && item.summary.masked === binding.masked);
  return binding.provider === "119"
    ? { masked: binding.masked, summary: snapshot?.summary ?? null, provider: "119" as const }
    : { masked: binding.masked, summary: snapshot?.summary ?? null };
}

function sumDecimals(values: string[]) {
  const parts = values.map((value) => value.split("."));
  const scale = parts.reduce((max, [, fraction]) => Math.max(max, fraction?.length ?? 0), 2);
  const total = parts.reduce((sum, [whole, fraction = ""]) => sum + BigInt(whole + fraction.padEnd(scale, "0")), BigInt(0));
  const digits = String(total).padStart(scale + 1, "0");
  return `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

export function statementTotals(bills: Bill[], status: "verified" | "paid") {
  const rows = bills.filter((bill) => bill.status === status);
  const fen = rows.reduce((sum, bill) => sum + BigInt(bill.cnyFen ?? 0), BigInt(0));
  return { count: rows.length, cny: formatCny(fen), usdt: sumDecimals(rows.map((bill) => bill.usdt ?? "0")) };
}

type CsvValue = string | number | null;

function csvField(value: CsvValue) {
  const text = String(value ?? "").replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, " ");
  const safe = /^[\s\p{Cf}]*[=+@\-＝＋＠－]/u.test(text) ? "'" + text : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function statementCsv(bills: Bill[], locale: Locale = "zh-CN") {
  const header = locale === "en"
    ? ["Bill ID", "Start date", "End date", "Platform", "Quote", "Unit", "Unit price (CNY)", "Exchange rate (CNY/U)", "Usage", "Amount (CNY)", "U", "Status", "Receipt ID", "Entered at (UTC)", "Verified at (UTC)", "Payment recorded at (UTC)"]
    : ["账单号", "开始日", "结束日", "号台", "报价", "单位", "单价（元）", "汇率（元/U）", "用量", "人民币（元）", "U", "状态", "回执号", "录入时间（UTC）", "核定时间（UTC）", "登记付款时间（UTC）"];
  const detail = !bills.some((bill) => bill.segments?.length) ? [] : locale === "en"
    ? ["Segment #", "Metering day", "Segment start (UTC)", "Segment end (UTC)", "Start reading", "End reading", "Increment", "Segment unit price (CNY)", "Reason"]
    : ["分段序号", "计量日", "分段开始（UTC）", "分段结束（UTC）", "起始累计", "结束累计", "增量", "分段单价（元）", "原因"];
  const line = (values: CsvValue[]) => values.map(csvField).join(",");
  const rows = [line([...header, ...detail])];
  const emptyDetail = detail.map(() => null);
  const emptySummary = header.slice(1).map(() => null);
  for (const bill of bills) {
    rows.push(line([
      bill.id, bill.startDate, bill.endDate, displayContent(bill.stationName, locale),
      bill.quoteLabel && displayTier(bill.quoteLabel, locale), displayUnit(bill.unitText, locale), billPrice(bill, locale), bill.rate,
      bill.usage, bill.cnyFen === null ? null : formatCny(bill.cnyFen), bill.usdt, billStatus(bill.status, locale),
      bill.receipt, bill.createdAt, bill.verifiedAt, bill.paidAt, ...emptyDetail,
    ]));
    // Only repeat the ID: summing any legacy usage or amount column still counts each bill once.
    bill.segments?.forEach((segment, index) => {
      rows.push(line([
        bill.id, ...emptySummary, index + 1, segment.day,
        new Date(segment.startMs).toISOString(), new Date(segment.endMs).toISOString(),
        formatUnits(segment.fromUnits), formatUnits(segment.toUnits), formatUnits(segment.toUnits - segment.fromUnits),
        segment.amount, segmentReason(segment.reason, locale),
      ]));
    });
  }
  return "\ufeff" + rows.join("\r\n") + "\r\n";
}

export function billsOnDate(bills: Bill[], date: string) {
  return date ? bills.filter(bill => bill.startDate <= date && date <= bill.endDate) : bills;
}

export function unpaidOnDate(bills: Bill[], date: string) {
  const unpaid = billsOnDate(bills, date).filter(bill => bill.status === "pending" || bill.status === "verified");
  const fen = unpaid.reduce((sum, bill) => sum + BigInt(bill.cnyFen ?? 0), 0n);
  return { count: unpaid.length, cny: formatCny(fen) };
}

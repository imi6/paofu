import { formatCny, getMemberBills, type Bill } from "@/lib/billing";
import { billStatus, displayContent, displayTier, displayUnit, type Locale } from "@/lib/i18n";

export interface BillFilters {
  station?: string;
  status?: string;
  month?: string;
}

export async function getStatement(memberId: string, filters: BillFilters) {
  const all = (await getMemberBills(memberId)).filter(bill => bill.memberId === memberId);
  const stations = new Map(all.map((bill) => [bill.stationId, bill.stationName]));
  const station = typeof filters.station === "string" ? filters.station : "";
  const status = typeof filters.status === "string" ? filters.status : "";
  const month = typeof filters.month === "string" ? filters.month : "";
  const bills = all.filter((bill) =>
    (!station || station === bill.stationId) && (!status || status === bill.status) &&
    (!month || (bill.startDate.slice(0, 7) <= month && bill.endDate.slice(0, 7) >= month)),
  );
  const query = new URLSearchParams({ station, status, month }).toString();
  return { bills, stations, station, status, month, query };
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

function csvField(value: string | number | null) {
  const text = String(value ?? "").replace(/[\x00-\x1f\x7f]/g, " ");
  const safe = /^[\s\p{Cf}]*[=+@\-＝＋＠－]/u.test(text) ? "'" + text : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function statementCsv(bills: Bill[], locale: Locale = "zh-CN") {
  const rows = [
    locale === "en"
      ? ["Bill ID", "Start date", "End date", "Platform", "Quote", "Unit", "Unit price (CNY)", "Exchange rate (CNY/U)", "Usage", "Amount (CNY)", "U", "Status", "Receipt ID", "Entered at (UTC)", "Verified at (UTC)", "Payment recorded at (UTC)"]
      : ["账单号", "开始日", "结束日", "号台", "报价", "单位", "单价（元）", "汇率（元/U）", "用量", "人民币（元）", "U", "状态", "回执号", "录入时间（UTC）", "核定时间（UTC）", "登记付款时间（UTC）"],
    ...bills.map((bill) => [
      bill.id, bill.startDate, bill.endDate, displayContent(bill.stationName, locale),
      bill.quoteLabel && displayTier(bill.quoteLabel, locale), displayUnit(bill.unitText, locale), bill.amount, bill.rate,
      bill.usage, bill.cnyFen === null ? null : formatCny(bill.cnyFen), bill.usdt, billStatus(bill.status, locale),
      bill.receipt, bill.createdAt, bill.verifiedAt, bill.paidAt,
    ]),
  ];
  return "\ufeff" + rows.map((row) => row.map(csvField).join(",")).join("\r\n") + "\r\n";
}

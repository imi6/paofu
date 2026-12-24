import type { Bill } from "@/lib/billing";
import type { ExternalSummary } from "@/lib/external-summary";
import { translate, type Locale } from "@/lib/i18n";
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

export type LinkedBindingSnapshot = { bindingId: string; stationId: string; summary: ExternalSummary };

// The station filter comes from a claimed seat / linked account. Show only the
// background-synced summary stored for that station's approved binding.
export function linkedAccountSummary(
  stationId: string,
  bindings: ReadonlyArray<{ id: string; stationId: string; status: string; masked: string; provider?: "apihub" | "119" | "g1" | "kangaroo" }>,
  snapshots: readonly LinkedBindingSnapshot[],
) {
  if (!stationId) return null;
  const binding = bindings.find(item => item.stationId === stationId && item.status === "approved");
  if (!binding) return null;
  const snapshot = snapshots.find(item =>
    item.bindingId === binding.id && item.stationId === stationId && item.summary.masked === binding.masked);
  return binding.provider
    ? { masked: binding.masked, summary: snapshot?.summary ?? null, provider: binding.provider }
    : { masked: binding.masked, summary: snapshot?.summary ?? null };
}

import type { Bill } from "@/lib/billing";
import type { ExternalSummary } from "@/lib/external-summary";
import { translate, type Locale } from "@/lib/i18n";
import { addKnifeUsd, remainingKnifeUsd, wholeKnifeUsd } from "@/lib/knife-usd";
import type { MemberUnsettledSummary } from "@/lib/member-summary";
import type { MeterView } from "@/lib/usage-types";
import type { SettlementCycle } from "@/lib/types";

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
  bindings: ReadonlyArray<{ id: string; stationId: string; status: string; masked: string; accountId?: string; provider?: "apihub" | "119" | "g1" | "kangaroo" | "supper" | "tmd" | "nonoapi" | "bykey" | "hotkey" | "oai" | "8088" | "xlink" | "lk999" }>,
  snapshots: readonly LinkedBindingSnapshot[],
) {
  if (!stationId) return null;
  const binding = bindings.find(item => item.stationId === stationId && item.status === "approved");
  if (!binding) return null;
  const snapshot = snapshots.find(item =>
    item.bindingId === binding.id && item.stationId === stationId && item.summary.masked === binding.masked);
  const result: {
    masked: string;
    accountId?: string;
    summary: ExternalSummary | null;
    provider?: "apihub" | "119" | "g1" | "kangaroo" | "supper" | "tmd" | "nonoapi" | "bykey" | "hotkey" | "oai" | "8088" | "xlink" | "lk999";
  } = { masked: binding.masked, summary: snapshot?.summary ?? null };
  if (binding.accountId) result.accountId = binding.accountId;
  if (binding.provider) result.provider = binding.provider;
  return result;
}

export type BillStationOption = {
  id: string;
  name: string;
  masked: string | null;
  accountId: string | null;
  provider?: "apihub" | "119" | "g1" | "kangaroo" | "supper" | "tmd" | "nonoapi" | "bykey" | "hotkey" | "oai" | "8088" | "xlink" | "lk999";
  summary: ExternalSummary | null;
  settledUsd: string;
  availableUsd: string | null;
  withdrawableUsd: string | null;
  withdrawalEnabled: boolean;
  settlementCycle?: SettlementCycle;
};

type BillStationInput = {
  assignments: ReadonlyArray<{ stationId: string; stationName: string }>;
  bindings: ReadonlyArray<{
    id: string;
    stationId: string;
    stationName?: string;
    status: string;
    masked: string;
    accountId?: string;
    provider?: "apihub" | "119" | "g1" | "kangaroo" | "supper" | "tmd" | "nonoapi" | "bykey" | "hotkey" | "oai" | "8088" | "xlink" | "lk999";
  }>;
  snapshots: readonly LinkedBindingSnapshot[];
  settlements: ReadonlyMap<string, { settledUsd: string }>;
  withdrawalSettings?: Readonly<Record<string, boolean>>;
  stationCycles?: Readonly<Record<string, SettlementCycle>>;
};

/** Per-platform balances shown as switchable tabs on My Bills. */
export function billStationOptions(input: BillStationInput): BillStationOption[] {
  const stations = new Map<string, { id: string; name: string }>();
  for (const assignment of input.assignments) {
    if (assignment.stationId && !stations.has(assignment.stationId)) {
      stations.set(assignment.stationId, { id: assignment.stationId, name: assignment.stationName });
    }
  }
  for (const binding of input.bindings) {
    if (binding.status !== "approved" || !binding.stationId || stations.has(binding.stationId)) continue;
    stations.set(binding.stationId, { id: binding.stationId, name: binding.stationName ?? binding.stationId });
  }
  return [...stations.values()].map((station) => {
    const linked = linkedAccountSummary(station.id, input.bindings, input.snapshots);
    const settledUsd = input.settlements.get(station.id)?.settledUsd ?? "0.0000";
    const availableUsd = linked?.summary ? remainingKnifeUsd(linked.summary.totalUsd, settledUsd) : null;
    const withdrawableUsd = availableUsd ? wholeKnifeUsd(availableUsd) : null;
    return {
      ...station,
      masked: linked?.masked ?? null,
      accountId: linked?.accountId ?? null,
      ...(linked?.provider ? { provider: linked.provider } : {}),
      summary: linked?.summary ?? null,
      settledUsd,
      availableUsd,
      withdrawableUsd,
      withdrawalEnabled: input.withdrawalSettings?.[station.id] ?? true,
      ...(input.stationCycles?.[station.id] ? { settlementCycle: input.stationCycles[station.id] } : {}),
    };
  });
}

/** Sums the unsettled balance across every platform that has a linked summary. */
export function totalUnsettledUsd(options: ReadonlyArray<{ availableUsd: string | null }>): MemberUnsettledSummary | null {
  let usd: string | null = null;
  let platforms = 0;
  for (const option of options) {
    if (option.availableUsd === null) continue;
    const normalized = addKnifeUsd(option.availableUsd, "0.0000");
    if (normalized === null) return null;
    const next: string | null = usd === null ? normalized : addKnifeUsd(usd, normalized);
    if (next === null) return null;
    usd = next;
    platforms += 1;
  }
  return usd === null ? null : { usd, platforms };
}

/** Uses the requested station when it belongs to the member, otherwise the first one. */
export function selectBillStation(options: ReadonlyArray<{ id: string }>, requested: string): string {
  return options.find(option => option.id === requested)?.id ?? options[0]?.id ?? "";
}

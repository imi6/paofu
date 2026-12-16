import { localizeEvent, type Locale } from "@/lib/i18n";
import type { MarketEvent } from "@/lib/portal-types";

export type Filters = {
  kind: MarketEvent["kind"] | "";
  station: string;
  followed: boolean;
  q: string;
};

export const emptyFilters: Filters = { kind: "", station: "", followed: false, q: "" };

export function readFilters(params: Pick<URLSearchParams, "get">): Filters {
  const kind = params.get("kind");
  return {
    kind: kind === "price" || kind === "notice" ? kind : "",
    station: params.get("station") ?? "",
    followed: params.get("followed") === "1",
    q: params.get("q") ?? "",
  };
}

export function filterSuffix(filters: Filters) {
  const query = new URLSearchParams();
  if (filters.kind) query.set("kind", filters.kind);
  if (filters.station) query.set("station", filters.station);
  if (filters.followed) query.set("followed", "1");
  if (filters.q) query.set("q", filters.q);
  return query.size ? `?${query}` : "";
}

export function filterEvents(events: MarketEvent[], filters: Filters, ids: string[], locale: Locale = "zh-CN") {
  const followed = new Set(ids);
  const words = filters.q.toLowerCase().split(/\s+/).filter(Boolean);
  const counts = { "": 0, notice: 0, price: 0 };
  const visible: MarketEvent[] = [];
  for (const original of events) {
    if (filters.followed && !followed.has(original.stationId)) continue;
    if (filters.station && original.stationId !== filters.station) continue;
    const event = localizeEvent(original, locale);
    if (words.length) {
      const fields = [original.stationName, original.title, original.body, original.label, original.unit, original.before, original.after,
        original.kind === "price" ? "团队调价" : "号台公告"];
      if (locale === "en") fields.push(event.title, event.body, event.label, event.unit,
        event.kind === "price" ? "Team price changes" : "Platform notices");
      const text = fields.join(" ").toLowerCase();
      if (!words.every(word => text.includes(word))) continue;
    }
    counts[""]++;
    counts[event.kind]++;
    if (!filters.kind || filters.kind === event.kind) visible.push(event);
  }
  return { visible, counts };
}

import { displayContent, displayTier, displayUnit, localizeEvent, type Locale } from "@/lib/i18n";
import type { MarketEvent, MarketStation } from "@/lib/portal-types";

export type Filters = {
  view?: "history";
  kind: MarketEvent["kind"] | "";
  station: string;
  followed: boolean;
  q: string;
};

export const emptyFilters: Filters = { kind: "", station: "", followed: false, q: "" };

export function readFilters(params: Pick<URLSearchParams, "get">): Filters {
  const kind = params.get("kind");
  return {
    ...(params.get("view") === "history" ? { view: "history" as const } : {}),
    kind: kind === "price" || kind === "notice" ? kind : "",
    station: params.get("station") ?? "",
    followed: params.get("followed") === "1",
    q: params.get("q") ?? "",
  };
}

export function filterSuffix(filters: Filters) {
  const query = new URLSearchParams();
  if (filters.view === "history") query.set("view", "history");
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

export function filterHistory(stations: MarketStation[], filters: Filters, ids: string[], locale: Locale) {
  const followed = new Set(ids);
  const words = filters.q.toLowerCase().split(/\s+/).filter(Boolean);
  return stations.flatMap(station => {
    if (filters.station && filters.station !== station.id) return [];
    if (filters.followed && !followed.has(station.id)) return [];
    const common = [station.name, displayContent(station.name, locale), ...station.platformTags].join(" ");
    const quotes = station.quotes.filter(quote => {
      const tier = quote.label || "统一价";
      const fields = [common, tier, displayTier(tier, locale), quote.unitText, displayUnit(quote.unitText, locale)];
      const text = fields.join(" ").toLowerCase();
      return words.every(word => text.includes(word));
    });
    return quotes.length ? [{ ...station, quotes }] : [];
  });
}

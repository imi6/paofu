import { canClaim, defaults, readFilters, type Filters } from "./catalog";
import { tierCategory } from "./i18n";
import type { MarketStation } from "./portal-types";
import { validRate } from "./visit-changes";

export type SortKey = "default" | "seats" | "rate" | "updated";
export type CatalogPreferences = { filters: Filters; sortBy: SortKey };

export function primaryQuote(station: MarketStation, filters: Filters) {
  return station.quotes.find(q =>
    (!filters.tier || (q.label || "统一价") === filters.tier) &&
    (!filters.group || tierCategory(q.label, q.unitText) === filters.group) &&
    (!filters.unit || q.unitText === filters.unit)
  ) ?? station.quotes[0];
}

export function sortStations(list: MarketStation[], sortBy: SortKey, filters: Filters): MarketStation[] {
  if (sortBy === "default") return list;
  if (sortBy === "rate") {
    return list.map(station => {
      const quote = primaryQuote(station, filters);
      return { station, amount: quote && validRate(quote) ? Number(quote.amount) : -1 };
    }).sort((a, b) => b.amount - a.amount).map(row => row.station);
  }
  if (sortBy === "seats") {
    const seats = (s: MarketStation) => canClaim(s.stock) ? s.stock.available : -1;
    return [...list].sort((a, b) => seats(b) - seats(a));
  }
  return [...list].sort((a, b) => (b.publicUpdatedAt || "").localeCompare(a.publicUpdatedAt || ""));
}

const filterKeys = Object.keys(defaults) as (keyof Filters)[];
// Only public selector values belong in storage. Free-text search stays in the URL.
const savedKeys = ["view", "tier", "group", "platform", "type", "status", "account", "model", "unit", "sort"] as const;

function savedParams(raw: string): URLSearchParams {
  const params = new URLSearchParams();
  try {
    const data = JSON.parse(raw);
    if (data && typeof data === "object" && !Array.isArray(data)) {
      for (const key of savedKeys) {
        const value = data[key];
        if (typeof value === "string" && value.length <= 200) params.set(key, value);
      }
    }
  } catch { /* Ignore malformed preferences. */ }
  return params;
}

export function hasCatalogParams(params: URLSearchParams) {
  return params.has("sort") || filterKeys.some(key => params.has(key));
}

export function readCatalogPreferences(params: URLSearchParams, saved?: string | null): CatalogPreferences {
  // Even an empty explicit filter defines a complete view, not a patch over local choices.
  const source = saved && !hasCatalogParams(params) ? savedParams(saved) : params;
  const sort = source.get("sort");
  const sortBy = sort === "seats" || sort === "rate" || sort === "updated" ? sort : "default";
  return { filters: readFilters(source), sortBy };
}

export function serializeCatalogPreferences({ filters, sortBy }: CatalogPreferences): string | null {
  const data: Record<string, string> = {};
  for (const key of savedKeys) {
    const value = key === "sort" ? (sortBy === "default" ? "" : sortBy) : filters[key];
    if (value && value.length <= 200) data[key] = value;
  }
  return Object.keys(data).length ? JSON.stringify(data) : null;
}

export function catalogUrl(href: string, { filters, sortBy }: CatalogPreferences) {
  const url = new URL(href);
  for (const key of filterKeys) {
    if (filters[key]) url.searchParams.set(key, filters[key]);
    else url.searchParams.delete(key);
  }
  if (sortBy === "default") url.searchParams.delete("sort");
  else url.searchParams.set("sort", sortBy);
  return url.pathname + url.search + url.hash;
}

import "server-only";
import { cache } from "react";
import { getDatabase, getPublicAnnouncements, getPublicStations, getSiteSettings, getTodayPublicVisitorCount } from "./db";
import { getPlatformGroups } from "./platform-groups";
import { getStocks } from "./inventory";
import { getNotices, readRate, readRateTable, resolveRate } from "./market-admin";
import { getPriceHistory } from "./price-history";
import { getSiteContactLinks } from "./site-contact-links";
import { scheduleMissingStationIcons } from "./station-icons";
import type { Market, MarketStation } from "./portal-types";

export async function getRate(stationId?: string | null, method?: "instant" | "daily" | null): Promise<string> {
  return readRate(stationId, method);
}

// One public snapshot per server render. No admin log, raw inventory or member data enters it.
export const getMarket = cache(async function getMarket(): Promise<Market> {
  const stations = await getPublicStations();
  scheduleMissingStationIcons(stations);
  const [history, notices, stocks, settings, todayVisitorCount, rates, platformGroups, announcements, contactLinks] = await Promise.all([
    getPriceHistory(getDatabase(), stations), getNotices(), getStocks(),
    getSiteSettings(), getTodayPublicVisitorCount(), readRateTable(), getPlatformGroups(), getPublicAnnouncements(),
    getSiteContactLinks(),
  ]);
  const publicIds = new Set(stations.map(station => station.id));
  const events = [...history.events, ...notices]
    .filter(event => publicIds.has(event.stationId))
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  return {
    settings,
    contactLinks,
    announcements,
    todayVisitorCount,
    rate: rates.global,
    platformGroups,
    events,
    stations: stations.map((station): MarketStation => ({
      ...station,
      rate: resolveRate(rates, station.id),
      models: station.modelTags.map(name => ({ name, formats: [] })),
      stock: stocks[station.id] ?? { mode: "paused", available: 0, updatedAt: null, message: "" },
      trends: Object.fromEntries(station.quotes.map(quote => [quote.id, history.trends[quote.id] ?? []])),
    })),
  };
});

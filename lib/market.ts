import "server-only";
import { cache } from "react";
import { getDatabase, getPublicStations, getSiteSettings, getTodayPublicVisitorCount } from "./db";
import { getStocks } from "./inventory";
import { getModelDirectory, getNotices, readRate } from "./market-admin";
import { getPriceHistory } from "./price-history";
import type { Market, MarketStation } from "./portal-types";

export function getRate(): string {
  return readRate();
}

// One public snapshot per server render. No admin log, raw inventory or member data enters it.
export const getMarket = cache(function getMarket(): Market {
  const stations = getPublicStations();
  const stocks = getStocks();
  const directory = getModelDirectory();
  const history = getPriceHistory(getDatabase(), stations);
  const publicIds = new Set(stations.map(station => station.id));
  const events = [...history.events, ...getNotices()]
    .filter(event => publicIds.has(event.stationId))
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  return {
    settings: getSiteSettings(),
    todayVisitorCount: getTodayPublicVisitorCount(),
    rate: getRate(),
    events,
    stations: stations.map((station): MarketStation => {
      const models = directory[station.id];
      return {
        ...station,
        models: models?.length ? models : station.modelTags.map(name => ({ name, formats: [] })),
        stock: stocks[station.id] ?? { mode: "paused", available: 0, updatedAt: null, message: "" },
        trends: Object.fromEntries(station.quotes.map(quote => [quote.id, history.trends[quote.id] ?? []])),
      };
    }),
  };
});

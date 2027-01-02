import type { Market } from "@/lib/portal-types";
import type { PublicStation, SiteSettings } from "@/lib/types";

// Keep the initial client render and JSON refresh on the same public field list.
export function publicSettings(settings: SiteSettings): SiteSettings {
  const { siteName, introduction, announcement, cooperationText, channelUrl, contactUrl, siteUrl, updatedAt } = settings;
  return { siteName, introduction, announcement, cooperationText, channelUrl, contactUrl, siteUrl, updatedAt };
}

export function publicStation(station: PublicStation): PublicStation {
  const {
    id, name, aliases, websiteUrl, iconUrl, platformTags, serviceTypes, modelTags, modelDescription, accountTags, requirementText,
    collectionStatus, publicNote, isPinned, instantSettlement, settlementCycle, sortOrder, publicUpdatedAt, quotes,
  } = station;
  return {
    id, name, aliases, websiteUrl, iconUrl: iconUrl ?? null, platformTags, serviceTypes, modelTags, modelDescription, accountTags, requirementText,
    collectionStatus, publicNote, isPinned, instantSettlement, settlementCycle, sortOrder, publicUpdatedAt,
    quotes: quotes.map(({ id, label, amount, priceIncreased, unitText, note, sortOrder }) =>
      ({ id, label, amount, priceIncreased, unitText, note, sortOrder })),
  };
}

export function publicMarket({ stations, settings, contactLinks, events, rate, todayVisitorCount, platformGroups, announcements }: Market): Market {
  return {
    settings: publicSettings(settings),
    contactLinks: {
      telegramUrl: contactLinks?.telegramUrl ?? "",
      serviceUrl: contactLinks?.serviceUrl ?? "",
    },
    rate, todayVisitorCount,
    announcements: (announcements ?? []).map(({ id, title, content }) => ({ id, title, content })),
    platformGroups: (platformGroups ?? []).map(({ name, tags }) => ({ name, tags: [...tags] })),
    stations: stations.map(station => {
      const { mode, available, updatedAt, message } = station.stock;
      return {
        ...publicStation(station),
        stock: { mode, available, updatedAt, message },
        models: station.models.map(({ name, formats }) => ({ name, formats })),
        trends: Object.fromEntries(station.quotes.map(({ id }) => [id,
          (station.trends[id] ?? []).map(({ date, amount }) => ({ date, amount })),
        ])),
        rate: station.rate,
      };
    }),
    events: events.map(({ id, kind, stationId, stationName, title, body, publishedAt, label, unit, before, after }) =>
      ({ id, kind, stationId, stationName, title, body, publishedAt, label, unit, before, after })),
  };
}

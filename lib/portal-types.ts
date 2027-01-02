import type { PlatformGroupPreset, PublicAnnouncement, PublicStation, SiteContactLinks, SiteSettings } from "./types";

export interface MarketEvent {
  id: string;
  kind: "price" | "notice";
  stationId: string;
  stationName: string;
  title: string;
  body: string;
  publishedAt: string;
  label?: string;
  unit?: string;
  before?: string;
  after?: string;
}

/** Beijing calendar day; null means no public quote for this day. */
export interface PricePoint {
  date: string;
  amount: number | null;
}

export interface PriceBasis {
  date: string;
  amount: number;
  effectiveAt: string;
  events: MarketEvent[];
  truncated: boolean;
}

export interface Stock {
  mode: "open" | "paused" | "legacy";
  available: number;
  updatedAt: string | null;
  message: string;
}

export interface ModelItem {
  name: string;
  formats: string[];
}

export interface MarketStation extends PublicStation {
  stock: Stock;
  models: ModelItem[];
  trends: Record<string, PricePoint[]>; // keyed by quote.id
  /** Effective exchange rate (CNY per USDT) for this station. */
  rate: string;
}

export interface Market {
  platformGroups: PlatformGroupPreset[];
  stations: MarketStation[];
  events: MarketEvent[];
  settings: SiteSettings;
  contactLinks?: SiteContactLinks;
  announcements: PublicAnnouncement[];
  rate: string;
  todayVisitorCount: number;
}

export interface Member {
  id: string;
  name: string;
  telegramId: string | null;
  lastActiveAt: string;
}

export interface Assignment {
  id: string;
  stationId: string;
  stationName: string;
  code: string;
  claimedAt: string;
  credentials?: { username: string; password?: string };
}

/** Unassigned seat still in stock, for the admin inventory dialog only. */
export interface AvailableSeat {
  code: string;
  username?: string;
  password?: string;
}

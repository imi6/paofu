export type ServiceType = "coding" | "distillation";

export type CollectionStatus =
  | "unknown"
  | "collecting"
  | "paused"
  | "full";

export type PublicationStatus = "draft" | "published" | "archived";

export type SettlementCycle = "d0" | "t1";

export type PlatformGroup = "Claude" | "Gemini" | "OpenAI" | "ChatGPT" | "GCP300" | (string & {});

export interface PlatformGroupPreset {
  name: string;
  tags: string[];
}

export interface StationQuote {
  id: string;
  label: string;
  amount: string;
  priceIncreased: boolean;
  unitText: string;
  note: string;
  sortOrder: number;
}

export interface Station {
  id: string;
  name: string;
  aliases: string[];
  websiteUrl: string;
  iconUrl?: string | null;
  platformTags: PlatformGroup[];
  serviceTypes: ServiceType[];
  modelTags: string[];
  modelDescription: string;
  accountTags: string[];
  requirementText: string;
  collectionStatus: CollectionStatus;
  publicationStatus: PublicationStatus;
  publicNote: string;
  internalNote: string;
  isPinned: boolean;
  instantSettlement: boolean;
  settlementCycle: SettlementCycle;
  sortOrder: number;
  version: number;
  quotes: StationQuote[];
  createdAt: string;
  updatedAt: string;
  publicUpdatedAt: string | null;
}

export type PublicStation = Pick<
  Station,
  | "id"
  | "name"
  | "aliases"
  | "websiteUrl"
  | "iconUrl"
  | "platformTags"
  | "serviceTypes"
  | "modelTags"
  | "modelDescription"
  | "accountTags"
  | "requirementText"
  | "collectionStatus"
  | "publicNote"
  | "isPinned"
  | "instantSettlement"
  | "settlementCycle"
  | "sortOrder"
  | "quotes"
  | "publicUpdatedAt"
>;

export interface PublicAnnouncement {
  id: string;
  title: string;
  content: string;
}

export interface SiteSettings {
  siteName: string;
  introduction: string;
  announcement: string;
  cooperationText: string;
  channelUrl: string;
  contactUrl: string;
  siteUrl: string;
  updatedAt: string;
}

/** 全站右侧悬浮联系栏的额外链接；官方社群/联系咨询沿用 SiteSettings。 */
export interface SiteContactLinks {
  telegramUrl: string;
  serviceUrl: string;
}

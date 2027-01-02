import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { getDatabase, type Database } from "./mysql";
import { recordPriceHistory } from "./price-history";
import { applyStationManagedSettlementPrice } from "./settlement-pricing";
import { copyStationIcon, stationIconUrl, type StationIconSource } from "./station-icons";
import { DEFAULT_PLATFORM_GROUPS } from "./platform-groups-core";
import { getPlatformGroups } from "./platform-groups";
import { applyPriceBoundary, assertNoLiveMeters, preparePriceBoundary, type PriceBoundary } from "./usage-meters";
import { applyDueQuoteSchedules } from "./quote-schedule";
import type {
  CollectionStatus,
  PublicationStatus,
  PublicStation,
  PlatformGroup,
  ServiceType,
  SettlementCycle,
  SiteSettings,
  Station,
  StationQuote,
  PublicAnnouncement,
} from "./types";

export { getDatabase, type Database };

export interface StationInput {
  id?: string;
  version?: number;
  sourceText?: string;
  name: string;
  websiteUrl?: string;
  platformTags?: string[];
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
  instantSettlement?: boolean;
  settlementCycle?: SettlementCycle;
  sortOrder: number;
  quotes: Array<Partial<StationQuote> & Pick<StationQuote, "amount">>;
}

export interface AdminStation extends Station {
  aliasesRevision: number;
  sourceText: string;
  iconSource?: StationIconSource | null;
  /** Source website (auto icon) or explicit image URL (custom-URL icon); empty for uploaded icons. */
  iconSourceUrl?: string | null;
}

export interface ChangeLogEntry {
  id: number;
  stationId: string | null;
  stationName: string;
  action: string;
  actor: string;
  changes: Record<string, { oldValue: unknown; newValue: unknown }>;
  createdAt: string;
}

export class DataValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataValidationError";
  }
}

export class VersionConflictError extends Error {
  constructor() {
    super("这条记录已在其他页面更新，请刷新后再保存。");
    this.name = "VersionConflictError";
  }
}

const initialStations: Array<Omit<StationInput, "id" | "version" | "collectionStatus" | "publicationStatus" | "isPinned" | "sortOrder">> = [
  {
    name: "号台1",
    sourceText: "号台1｜1.9/刀｜Coding｜主OP系列+极少量F5｜要求：20x及以上！",
    serviceTypes: ["coding"],
    modelTags: ["OP", "F5"],
    modelDescription: "主OP系列+极少量F5",
    accountTags: [],
    requirementText: "20x及以上！",
    publicNote: "",
    internalNote: "核对号型和收量状态。",
    quotes: [{ amount: "1.9", unitText: "刀" }],
  },
  {
    name: "号台2",
    sourceText: "号台2｜1.9/刀｜Coding｜主OP系列+F5系列｜要求：20x及以上！",
    serviceTypes: ["coding"],
    modelTags: ["OP", "F5"],
    modelDescription: "主OP系列+F5系列",
    accountTags: [],
    requirementText: "20x及以上！",
    publicNote: "",
    internalNote: "核对号型和收量状态。",
    quotes: [{ amount: "1.9", unitText: "刀" }],
  },
  {
    name: "号台3",
    sourceText: "号台3｜2.6/刀｜蒸馏｜主F5系列｜要求：team 5x 20x及以上均可！",
    serviceTypes: ["distillation"],
    modelTags: ["F5"],
    modelDescription: "主F5系列",
    accountTags: [],
    requirementText: "team 5x 20x及以上均可！",
    publicNote: "",
    internalNote: "核对支持号型和收量状态。",
    quotes: [{ amount: "2.6", unitText: "刀" }],
  },
  {
    name: "号台4",
    sourceText: "号台4｜2.2/刀｜Coding+蒸馏｜主OP系列+F5系列｜要求：team pro 5x 20x及以上均可！",
    serviceTypes: ["coding", "distillation"],
    modelTags: ["OP", "F5"],
    modelDescription: "主OP系列+F5系列",
    accountTags: [],
    requirementText: "team pro 5x 20x及以上均可！",
    publicNote: "",
    internalNote: "核对支持号型和收量状态。",
    quotes: [{ amount: "2.2", unitText: "刀" }],
  },
  {
    name: "号台5",
    sourceText: "号台5｜2/刀｜Coding+蒸馏｜主F5系列+少OP系列｜要求：20x及以上！",
    serviceTypes: ["coding", "distillation"],
    modelTags: ["F5", "OP"],
    modelDescription: "主F5系列+少OP系列",
    accountTags: [],
    requirementText: "20x及以上！",
    publicNote: "",
    internalNote: "核对号型和收量状态。",
    quotes: [{ amount: "2", unitText: "刀" }],
  },
  {
    name: "号台6",
    sourceText: "号台6｜1.4/刀｜Coding｜主OP系列｜要求：team 5x 20x及以上均可！",
    serviceTypes: ["coding"],
    modelTags: ["OP"],
    modelDescription: "主OP系列",
    accountTags: [],
    requirementText: "team 5x 20x及以上均可！",
    publicNote: "",
    internalNote: "核对支持号型和收量状态。",
    quotes: [{ amount: "1.4", unitText: "刀" }],
  },
  {
    name: "号台7",
    sourceText: "号台7｜1.5/刀｜Coding｜主OP系列-防封可以｜要求：team pro 5x 20x及以上均可！",
    serviceTypes: ["coding"],
    modelTags: ["OP"],
    modelDescription: "主OP系列",
    accountTags: [],
    requirementText: "team pro 5x 20x及以上均可！",
    publicNote: "",
    internalNote: "核对“防封”备注和支持号型。",
    quotes: [{ amount: "1.5", unitText: "刀" }],
  },
  {
    name: "号台8",
    sourceText: "号台8｜F:3.1/刀，O:1.9｜蒸馏｜主F5+OP系列｜要求：team pro 5x 20x及以上均可！",
    serviceTypes: ["distillation"],
    modelTags: ["F5", "OP"],
    modelDescription: "主F5+OP系列",
    accountTags: [],
    requirementText: "team pro 5x 20x及以上均可！",
    publicNote: "",
    internalNote: "核对F、O报价和号型。",
    quotes: [
      { label: "F", amount: "3.1", unitText: "刀" },
      { label: "O", amount: "1.9", unitText: "刀", sortOrder: 1 },
    ],
  },
  {
    name: "号台9",
    sourceText: "号台9｜2.2（原文未注明单位）｜蒸馏｜主OP系列｜要求：team pro 5x 20x及以上均可！",
    serviceTypes: ["distillation"],
    modelTags: ["OP"],
    modelDescription: "主OP系列",
    accountTags: [],
    requirementText: "team pro 5x 20x及以上均可！",
    publicNote: "",
    internalNote: "核对报价单位和号型。",
    quotes: [{ amount: "2.2", unitText: "刀" }],
  },
  {
    name: "号台10",
    sourceText: "号台10｜1.9（原文未注明单位）｜蒸馏｜主OP系列｜要求：team pro 5x 20x及以上均可！",
    serviceTypes: ["distillation"],
    modelTags: ["OP"],
    modelDescription: "主OP系列",
    accountTags: [],
    requirementText: "team pro 5x 20x及以上均可！",
    publicNote: "",
    internalNote: "核对报价单位和号型。",
    quotes: [{ amount: "1.9", unitText: "刀" }],
  },
  {
    name: "Gemini 台子",
    sourceText: "Gemini 台子跑付 1.6/刀",
    serviceTypes: [],
    modelTags: [],
    platformTags: ["Gemini"],
    modelDescription: "Gemini（具体模型说明待确认）",
    accountTags: [],
    requirementText: "类型、模型细节及号型要求待确认。",
    publicNote: "",
    internalNote: "信息待核对。",
    quotes: [{ amount: "1.6", unitText: "刀" }],
  },
];

const defaultSettings: SiteSettings = {
  siteName: "跑付平台",
  introduction: "从报价、模型到套餐信息，先把每台内容看清楚。确认适配后，再联系沟通合作。",
  announcement: "",
  cooperationText: "我们长期收量，不是短期活动。多台号台同步收量，Coding / 蒸馏多种类型可选，报价透明。24H 随时结算，回款及时。量大支持长期稳定合作。后续持续增加号台，扩大收量规模。有号就上，有量就收。",
  channelUrl: "https://t.me/ccpaofu",
  contactUrl: "",
  siteUrl: "",
  updatedAt: "",
};

function checkChanges(result: { changes: number }, expected = 1): void {
  if (result.changes !== expected) throw new VersionConflictError();
}

/** Opt-in only: a fresh demo database starts with unpublished drafts, not a public price history. */
export async function seedInitialStations(): Promise<void> {
  const db = getDatabase();
  await db.transaction(async () => {
    // Do not resurrect deleted stations with IDs still in audit history.
    if (await db.prepare("SELECT 1 FROM stations LIMIT 1").get() ||
        await db.prepare("SELECT 1 FROM change_logs LIMIT 1").get() ||
        await db.prepare("SELECT 1 FROM site_settings LIMIT 1").get() ||
        await db.prepare("SELECT 1 FROM public_daily_visitors LIMIT 1").get()) return;

    const now = new Date().toISOString();
    for (const [index, sample] of initialStations.entries()) {
      const id = `seed-${index + 1}`;
      const station = normalizeStation({
        ...sample, collectionStatus: "unknown", publicationStatus: "draft", isPinned: false, sortOrder: (index + 1) * 10,
      });
      // READ COMMITTED does not lock an empty range. Concurrent seeders contend on seed-1.
      const inserted = await db.prepare(`
        INSERT INTO stations SET ${stationAssignments}, id = ?, created_at = ?
        ON DUPLICATE KEY UPDATE id = id
      `).run(...stationValues(station, now, null), id, now);
      if (index === 0 && inserted.changes === 0) return;
      checkChanges(inserted);
      await insertQuotes(db, id, station.quotes);
    }
  });
}

function parseArray(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function mapQuote(row: Record<string, unknown>): StationQuote {
  return {
    id: String(row.quote_id),
    label: String(row.label ?? ""),
    amount: String(row.amount),
    priceIncreased: Number(row.price_increased ?? 0) === 1,
    unitText: String(row.unit_text ?? ""),
    note: String(row.note ?? ""),
    sortOrder: Number(row.quote_sort_order ?? 0),
  };
}

function mapPublicStation(row: Record<string, unknown>): PublicStation {
  return {
    id: String(row.id),
    name: String(row.name ?? ""),
    aliases: parseArray(String(row.aliases_json ?? "[]")),
    serviceTypes: parseArray(String(row.service_types)) as ServiceType[],
    modelTags: parseArray(String(row.model_tags)),
    modelDescription: String(row.model_description ?? ""),
    websiteUrl: String(row.website_url ?? ""),
    iconUrl: row.icon_version ? stationIconUrl(String(row.id), String(row.icon_version)) : null,
    platformTags: parseArray(String(row.platform_tags)) as PlatformGroup[],
    accountTags: parseArray(String(row.account_tags)),
    requirementText: String(row.requirement_text ?? ""),
    collectionStatus: String(row.collection_status) as CollectionStatus,
    publicNote: String(row.public_note ?? ""),
    isPinned: Number(row.is_pinned) === 1,
    instantSettlement: Number(row.instant_settlement ?? 0) === 1,
    settlementCycle: row.settlement_cycle === "t1" ? "t1" : "d0",
    sortOrder: Number(row.sort_order ?? 0),
    quotes: [],
    publicUpdatedAt: row.public_updated_at ? String(row.public_updated_at) : null,
  };
}

function mapAdminStation(row: Record<string, unknown>): AdminStation {
  return {
    ...mapPublicStation(row),
    aliasesRevision: Number(row.aliases_revision ?? 0),
    iconSource: row.icon_source === "custom" || row.icon_source === "auto" ? row.icon_source : null,
    iconSourceUrl: typeof row.icon_source_url === "string" && row.icon_source_url ? row.icon_source_url : null,
    publicationStatus: String(row.publication_status) as PublicationStatus,
    internalNote: String(row.internal_note ?? ""),
    sourceText: String(row.source_text ?? ""),
    version: Number(row.version),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

const publicColumns = `s.id, s.name, s.website_url, s.platform_tags, s.service_types, s.model_tags,
  s.model_description, s.account_tags, s.requirement_text, s.collection_status, s.public_note,
  s.is_pinned, s.instant_settlement, s.sort_order, s.public_updated_at`;

// A single statement keeps publication state, aliases and quotes on the same READ COMMITTED snapshot.
async function readStations(mode: "public", id?: string): Promise<PublicStation[]>;
async function readStations(mode: "admin", id?: string): Promise<AdminStation[]>;
async function readStations(mode: "locked", id: string): Promise<AdminStation[]>;
async function readStations(mode: "public" | "admin" | "locked", id?: string): Promise<PublicStation[]> {
  await applyDueQuoteSchedules();
  const filters = [];
  if (mode === "public") filters.push("s.publication_status = 'published'");
  if (id !== undefined) filters.push("s.id = ?");
  const rows = await getDatabase().prepare(`
    SELECT ${mode === "public" ? publicColumns : "s.*, a.revision AS aliases_revision"},
      a.aliases_json, i.version AS icon_version, i.source AS icon_source, i.source_url AS icon_source_url,
      sc.cycle AS settlement_cycle,
      q.id AS quote_id, q.label, q.amount,
      q.price_increased, q.unit_text, q.note, q.sort_order AS quote_sort_order
    FROM stations s LEFT JOIN station_quotes q ON q.station_id = s.id
    LEFT JOIN station_aliases a ON a.station_id = s.id
    LEFT JOIN station_icons i ON i.station_id = s.id
    LEFT JOIN station_settlement_cycles sc ON sc.station_id = s.id
    ${filters.length ? `WHERE ${filters.join(" AND ")}` : ""}
    ORDER BY ${mode === "public" ? `CASE s.collection_status
        WHEN 'collecting' THEN 0 WHEN 'full' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END,` : ""}
      s.is_pinned DESC, s.sort_order, s.name COLLATE utf8mb4_unicode_ci, s.id, q.sort_order, q.id
    ${mode === "locked" ? "FOR UPDATE" : ""}
  `).all(...(id === undefined ? [] : [id]));
  const stations = new Map<string, PublicStation>();
  for (const row of rows) {
    const stationId = String(row.id);
    let station = stations.get(stationId);
    if (!station) {
      station = mode === "public" ? mapPublicStation(row) : mapAdminStation(row);
      stations.set(stationId, station);
    }
    if (row.quote_id !== null) station.quotes.push(mapQuote(row));
  }
  return [...stations.values()];
}

export async function getPublicStations(): Promise<PublicStation[]> {
  return readStations("public");
}

export async function getPublicStation(id: string): Promise<PublicStation | null> {
  if (typeof id !== "string") return null;
  return (await readStations("public", id))[0] ?? null;
}

export async function getAdminStations(): Promise<AdminStation[]> {
  return readStations("admin");
}

export async function getStation(id: string): Promise<AdminStation | null> {
  if (typeof id !== "string") return null;
  return (await readStations("admin", id))[0] ?? null;
}

async function lockStation(id: string, missing = "找不到这条号台记录。"): Promise<AdminStation> {
  if (typeof id !== "string") throw new DataValidationError(missing);
  const [station] = await readStations("locked", id);
  if (!station) throw new DataValidationError(missing);
  return station;
}

async function lockStations(ids: string[], missing: string): Promise<AdminStation[]> {
  const stations: AdminStation[] = [];
  // Always acquire parent and quote locks in the same order, irrespective of UI selection order.
  for (const id of [...new Set(ids)].sort()) stations.push(await lockStation(id, missing));
  return stations;
}

async function readSettings(db: Database, lock: boolean): Promise<SiteSettings> {
  if (lock) {
    // Serialize first writes even when the singleton does not exist yet. Never reset a saved value.
    const defaults = defaultSettings;
    const result = await db.prepare(`
      INSERT INTO site_settings (id, site_name, introduction, announcement, cooperation_text,
        channel_url, contact_url, site_url, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE id = id
    `).run(defaults.siteName, defaults.introduction, defaults.announcement, defaults.cooperationText,
      defaults.channelUrl, defaults.contactUrl, defaults.siteUrl, defaults.updatedAt);
    if (result.changes !== 0 && result.changes !== 1) throw new VersionConflictError();
  }
  const row = await db.prepare(`SELECT * FROM site_settings WHERE id = 1${lock ? " FOR UPDATE" : ""}`).get();
  if (!row) {
    if (lock) throw new VersionConflictError();
    return { ...defaultSettings };
  }
  return {
    siteName: String(row.site_name),
    introduction: String(row.introduction),
    announcement: String(row.announcement),
    cooperationText: String(row.cooperation_text),
    channelUrl: String(row.channel_url),
    contactUrl: String(row.contact_url),
    siteUrl: String(row.site_url),
    updatedAt: String(row.updated_at),
  };
}

export async function getSiteSettings(): Promise<SiteSettings> {
  return readSettings(getDatabase(), false);
}

// updated_at is the settings edit token; two commits in one millisecond must never share it.
function nextSettingsTime(previous: string): string {
  const last = Date.parse(previous);
  const now = Date.now();
  return new Date(last >= now ? last + 1 : now).toISOString();
}

async function touchSettings(db: Database): Promise<void> {
  const current = await readSettings(db, true);
  checkChanges(await db.prepare("UPDATE site_settings SET updated_at = ? WHERE id = 1 AND updated_at = ?")
    .run(nextSettingsTime(current.updatedAt), current.updatedAt));
}

function cleanString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string") throw new DataValidationError(`${field}格式无效。`);
  const cleaned = value.trim();
  if (cleaned.length > maxLength) throw new DataValidationError(`${field}不能超过${maxLength}个字符。`);
  return cleaned;
}

function cleanStringArray(value: unknown, field: string, maxItems = 20): string[] {
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new DataValidationError(`${field}格式无效。`);
  }
  return [...new Set(value.map((item) => cleanString(item, field, 40)).filter(Boolean))];
}

// Compare four-place quotes without losing low digits of long decimal strings.
function priceUnits(amount: string): bigint | null {
  if (amount.length > 24 || !/^\d+(?:\.\d{1,4})?$/.test(amount)) return null;
  const [whole, fraction = ""] = amount.split(".");
  const units = BigInt(whole + fraction.padEnd(4, "0"));
  return units > 0n ? units : null;
}

export function getStationPublishIssues(station: StationInput): string[] {
  const issues: string[] = [];
  if (typeof station.name !== "string" || !station.name.trim()) issues.push("请填写号台名称。");
  if (!Array.isArray(station.serviceTypes) || station.serviceTypes.length === 0) issues.push("请至少选择一种业务类型。");
  if (!Array.isArray(station.modelTags) || !station.modelTags.some((tag) => typeof tag === "string" && tag.trim())) {
    issues.push("请至少选择一个模型标签。");
  }
  if (station.collectionStatus === "unknown") issues.push("请确认当前收量状态。");

  const quotes = Array.isArray(station.quotes) ? station.quotes : [];
  if (quotes.length === 0) {
    issues.push("请至少添加一条有效报价。");
  } else {
    if (quotes.some((quote) => {
      const amount = String(quote.amount ?? "").trim();
      return amount !== "" && priceUnits(amount) === null;
    })) {
      issues.push("报价金额必须是大于0的数字，最多保留4位小数。");
    }
    if (quotes.some((quote) => !String(quote.amount ?? "").trim() || !String(quote.unitText ?? "").trim())) {
      issues.push("请补齐每条报价的金额和单位。");
    }
    if (quotes.length > 1) {
      const labels = quotes.map((quote) => String(quote.label ?? "").trim());
      if (labels.some((label) => !label) || new Set(labels).size !== labels.length) {
        issues.push("多条报价需要填写不重复的名称。");
      }
    }
  }

  return issues;
}

const defaultPlatformGroupNames = DEFAULT_PLATFORM_GROUPS.map(group => group.name);

async function loadAllowedPlatformGroups(extra: readonly string[] = []): Promise<string[]> {
  const configured = (await getPlatformGroups()).map(group => group.name);
  return [...new Set([...configured, ...extra])];
}

function normalizeStation(input: StationInput, allowedPlatformGroups: readonly string[] = defaultPlatformGroupNames) {
  const serviceTypes = cleanStringArray(input.serviceTypes, "业务类型", 2) as ServiceType[];
  if (serviceTypes.some((item) => item !== "coding" && item !== "distillation")) {
    throw new DataValidationError("业务类型无效。");
  }
  const collectionStatuses: CollectionStatus[] = ["unknown", "collecting", "paused", "full"];
  const publicationStatuses: PublicationStatus[] = ["draft", "published", "archived"];
  if (!collectionStatuses.includes(input.collectionStatus)) {
    throw new DataValidationError("收量状态无效。");
  }
  if (!publicationStatuses.includes(input.publicationStatus)) {
    throw new DataValidationError("发布状态无效。");
  }
  const settlementCycle: SettlementCycle = input.settlementCycle ?? "d0";
  if (settlementCycle !== "d0" && settlementCycle !== "t1") {
    throw new DataValidationError("结算周期无效，请选择 D+0 或 T+1。");
  }
  if (!Array.isArray(input.quotes) || input.quotes.length > 20) {
    throw new DataValidationError("报价数量无效。");
  }

  const quotes = input.quotes.map((quote, index) => {
    const amount = cleanString(quote.amount, "报价金额", 24);
    const unitText = cleanString(quote.unitText ?? "", "报价单位", 40) || "刀";
    if (amount && priceUnits(amount) === null) {
      throw new DataValidationError("报价金额必须是大于0的数字，最多保留4位小数。");
    }
    return {
      id: typeof quote.id === "string" && quote.id ? quote.id : randomUUID(),
      label: cleanString(quote.label ?? "", "报价名称", 40),
      amount,
      priceIncreased: false,
      unitText,
      note: cleanString(quote.note ?? "", "报价说明", 200),
      sortOrder: Number.isSafeInteger(quote.sortOrder) ? Number(quote.sortOrder) : index,
    };
  });

  if (input.publicationStatus === "published") {
    const issue = getStationPublishIssues({ ...input, serviceTypes, quotes })[0];
    if (issue) throw new DataValidationError(issue);
  }

  const sortOrder = Number(input.sortOrder);
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 100000) {
    throw new DataValidationError("排序值必须为0至100000之间的整数。");
  }

  return {
    ...input,
    name: cleanString(input.name, "名称", 40),
    websiteUrl: normalizeUrl(input.websiteUrl ?? "", "访问网址"),
    platformTags: normalizePlatformTags(input.platformTags ?? [], allowedPlatformGroups),
    serviceTypes,
    modelTags: cleanStringArray(input.modelTags, "模型标签"),
    modelDescription: cleanString(input.modelDescription, "模型说明", 300),
    accountTags: cleanStringArray(input.accountTags, "号型标签"),
    requirementText: cleanString(input.requirementText, "套餐", 300),
    publicNote: cleanString(input.publicNote, "公开备注", 500),
    internalNote: cleanString(input.internalNote, "内部备注", 1000),
    sourceText: cleanString(input.sourceText ?? "", "原始材料", 2000),
    isPinned: Boolean(input.isPinned),
    instantSettlement: Boolean(input.instantSettlement),
    settlementCycle,
    sortOrder,
    quotes,
  };
}

function normalizePlatformTags(value: string[], allowedGroups: readonly string[]): PlatformGroup[] {
  const platformTags = cleanStringArray(value, "平台分组", Math.max(20, allowedGroups.length));
  const allowed = new Set(allowedGroups);
  if (platformTags.some((tag) => !allowed.has(tag))) {
    throw new DataValidationError("平台分组无效，请选择已配置的平台分组。");
  }
  return platformTags;
}

function toComparable(station: StationInput): Record<string, unknown> {
  return {
    name: station.name,
    websiteUrl: station.websiteUrl ?? "",
    platformTags: station.platformTags ?? [],
    serviceTypes: station.serviceTypes,
    modelTags: station.modelTags,
    modelDescription: station.modelDescription,
    accountTags: station.accountTags,
    requirementText: station.requirementText,
    collectionStatus: station.collectionStatus,
    publicationStatus: station.publicationStatus,
    publicNote: station.publicNote,
    internalNote: station.internalNote,
    sourceText: station.sourceText ?? "",
    isPinned: station.isPinned,
    instantSettlement: station.instantSettlement ?? false,
    settlementCycle: station.settlementCycle ?? "d0",
    sortOrder: station.sortOrder,
    quotes: station.quotes?.map(({ label, amount, unitText, note, sortOrder }) => ({
      label,
      amount,
      unitText,
      note,
      sortOrder,
    })) ?? [],
  };
}

async function recordChange(
  db: Database,
  stationId: string | null,
  stationName: string,
  action: string,
  actor: string,
  changes: Record<string, { oldValue: unknown; newValue: unknown }>,
  createdAt: string,
): Promise<void> {
  checkChanges(await db.prepare(`
    INSERT INTO change_logs (station_id, station_name, \`action\`, actor, changes_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(stationId, stationName, action, actor, JSON.stringify(changes), createdAt));
}

function diffValues(oldValues: object, newValues: object) {
  const oldRecord = oldValues as Record<string, unknown>;
  const newRecord = newValues as Record<string, unknown>;
  const changes: Record<string, { oldValue: unknown; newValue: unknown }> = {};
  for (const key of Object.keys(newRecord)) {
    if (JSON.stringify(oldRecord[key]) !== JSON.stringify(newRecord[key])) {
      changes[key] = { oldValue: oldRecord[key] ?? null, newValue: newRecord[key] ?? null };
    }
  }
  return changes;
}

type NormalizedStation = ReturnType<typeof normalizeStation>;

const stationAssignments = `name = ?, website_url = ?, platform_tags = ?, service_types = ?, model_tags = ?,
  model_description = ?, account_tags = ?, requirement_text = ?, collection_status = ?, publication_status = ?,
  public_note = ?, internal_note = ?, source_text = ?, is_pinned = ?, instant_settlement = ?, sort_order = ?,
  updated_at = ?, public_updated_at = ?`;

function stationValues(station: NormalizedStation, now: string, publicUpdatedAt: string | null) {
  return [
    station.name, station.websiteUrl, JSON.stringify(station.platformTags), JSON.stringify(station.serviceTypes),
    JSON.stringify(station.modelTags), station.modelDescription, JSON.stringify(station.accountTags),
    station.requirementText, station.collectionStatus, station.publicationStatus, station.publicNote,
    station.internalNote, station.sourceText, station.isPinned ? 1 : 0, station.instantSettlement ? 1 : 0,
    station.sortOrder, now, publicUpdatedAt,
  ];
}

async function insertQuotes(db: Database, id: string, quotes: StationQuote[]): Promise<void> {
  const insert = db.prepare(`
    INSERT INTO station_quotes (id, station_id, label, amount, price_increased, unit_text, note, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const quote of quotes) {
    checkChanges(await insert.run(quote.id, id, quote.label, quote.amount, quote.priceIncreased ? 1 : 0,
      quote.unitText, quote.note, quote.sortOrder));
  }
}

const publicKeys = new Set([
  "name", "platformTags", "serviceTypes", "modelTags", "modelDescription", "accountTags", "requirementText",
  "websiteUrl", "collectionStatus", "publicationStatus", "publicNote", "isPinned", "instantSettlement", "sortOrder", "quotes",
]);

// Called inside a transaction, after taking the original station and quote locks for edits.
async function saveLockedStation(
  db: Database, normalized: NormalizedStation, current: AdminStation | null, actor: string,
  boundary: PriceBoundary = new Map(),
): Promise<AdminStation> {
  if (current && current.version !== normalized.version) throw new VersionConflictError();
  const id = current?.id ?? randomUUID();
  if (!current && normalized.sortOrder === 0) {
    // This is a display hint, not an identifier. Equal orders are resolved by name and primary key.
    const last = await db.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM stations")
      .get<{ max_order: number }>();
    normalized.sortOrder = Math.min(100000, Number(last?.max_order ?? 0) + 10);
  }

  const changes = diffValues(current ? toComparable(current) : {}, toComparable(normalized));
  if (current && Object.keys(changes).length === 0) return current;
  const visibleBefore = current?.publicationStatus === "published";
  const visibleAfter = normalized.publicationStatus === "published";
  const publicChanged = (visibleBefore || visibleAfter) && Object.keys(changes).some(key => publicKeys.has(key));
  if (current && (changes.quotes || changes.publicationStatus)) {
    await applyPriceBoundary(current, normalized.quotes, normalized.publicationStatus, boundary, actor);
  }
  const now = new Date().toISOString();
  const values = stationValues(normalized, now, publicChanged ? now : current?.publicUpdatedAt ?? null);
  if (current) {
    checkChanges(await db.prepare(`
      UPDATE stations SET ${stationAssignments}, version = version + 1 WHERE id = ? AND version = ?
    `).run(...values, id, current.version));
  } else {
    checkChanges(await db.prepare(`
      INSERT INTO stations SET ${stationAssignments}, id = ?, created_at = ?
    `).run(...values, id, now));
  }

  if (!current || changes.settlementCycle) {
    // MySQL reports 2 affected rows for ON DUPLICATE KEY UPDATE and 0 for an unchanged row.
    await db.prepare(`
      INSERT INTO station_settlement_cycles (station_id, cycle, updated_at) VALUES (?, ?, ?)
      ON DUPLICATE KEY UPDATE cycle = VALUES(cycle), updated_at = VALUES(updated_at)
    `).run(id, normalized.settlementCycle, now);
  }

  if (!current || changes.quotes || changes.publicationStatus) {
    if (current) {
      checkChanges(await db.prepare("DELETE FROM station_quotes WHERE station_id = ?").run(id), current.quotes.length);
    }
    if (visibleBefore && visibleAfter) {
      // Compare only a continuously public tier in the same unit. Equal prices retain the last direction.
      for (const quote of normalized.quotes) {
        const previous = current.quotes.find(q => q.label === quote.label && q.unitText === quote.unitText);
        if (!previous) continue;
        const before = priceUnits(previous.amount);
        const after = priceUnits(quote.amount);
        quote.priceIncreased = before !== null && after !== null && before !== after
          ? after > before : previous.priceIncreased;
      }
    }
    await insertQuotes(db, id, normalized.quotes);
  }

  // Settlement price follows the platform's managed quote; a price change records
  // per-member boundaries in the same transaction as the quote update.
  await applyStationManagedSettlementPrice(db, id, normalized.quotes, actor, now);

  await recordChange(db, id, normalized.name || current?.name || "未命名号台",
    current ? "更新号台" : "新建号台", actor, changes, now);
  const saved = await getStation(id);
  if (!saved || saved.version !== (current?.version ?? 0) + 1) throw new VersionConflictError();
  await recordPriceHistory(db, current, saved, now);
  if (publicChanged) await touchSettings(db);
  return saved;
}

export async function saveStation(
  input: StationInput, actor: string, readings: ReadonlyMap<string, string> = new Map(),
  manualRevisions?: ReadonlyMap<string, number>,
  saveAliases?: (stationId: string) => Promise<AdminStation>,
): Promise<Station> {
  const existing = input.id ? await getStation(input.id) : null;
  const allowedPlatformGroups = await loadAllowedPlatformGroups(existing?.platformTags ?? []);
  const normalized = normalizeStation(input, allowedPlatformGroups);
  const db = getDatabase();
  // No network calls while holding the station / inventory locks. Recheck all versions on commit.
  const boundary = normalized.id && normalized.publicationStatus === "published"
    ? await preparePriceBoundary(normalized.id, normalized.version, normalized.quotes, readings, manualRevisions) : new Map();
  return db.transaction(async () => {
    const current = normalized.id ? await lockStation(normalized.id) : null;
    const saved = await saveLockedStation(db, normalized, current, actor, boundary);
    // Keep the alias write atomic with creation or edits, without moving price sampling into a transaction.
    return saveAliases ? saveAliases(saved.id) : saved;
  });
}

export async function saveStationAliases(stationId: string, aliases: string[], revision: number): Promise<AdminStation> {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new VersionConflictError();
  if (!Array.isArray(aliases)) throw new DataValidationError("搜索别名格式无效。");
  const unique = new Set<string>();
  for (const value of aliases) {
    const alias = cleanString(value, "搜索别名", 40);
    if (alias) unique.add(alias);
    if (unique.size > 20) throw new DataValidationError("每个号台最多填写20个搜索别名。");
  }
  const clean = [...unique];
  const json = JSON.stringify(clean);
  const db = getDatabase();
  return db.transaction(async () => {
    // Lock the parent even on the first save, when the alias row doesn't yet exist.
    const current = await lockStation(stationId);
    if (current.aliasesRevision !== revision) throw new VersionConflictError();
    const now = new Date().toISOString();
    if (revision === 0) {
      checkChanges(await db.prepare(`
        INSERT INTO station_aliases (station_id, aliases_json, revision, updated_at) VALUES (?, ?, 1, ?)
      `).run(stationId, json, now));
    } else {
      checkChanges(await db.prepare(`
        UPDATE station_aliases SET aliases_json = ?, revision = revision + 1, updated_at = ?
        WHERE station_id = ? AND revision = ?
      `).run(json, now, stationId, revision));
    }
    return { ...current, aliases: clean, aliasesRevision: revision + 1 };
  });
}

export async function duplicateStation(id: string, actor: string): Promise<Station> {
  const configuredPlatformGroups = await loadAllowedPlatformGroups();
  const db = getDatabase();
  return db.transaction(async () => {
    const original = await lockStation(id);
    const copy = normalizeStation({
      ...original,
      id: undefined,
      version: undefined,
      name: `${original.name}（副本）`,
      collectionStatus: "unknown",
      publicationStatus: "draft",
      sortOrder: 0,
      quotes: original.quotes.map((quote) => ({ ...quote, id: randomUUID() })),
    }, [...configuredPlatformGroups, ...original.platformTags]);
    const created = await saveLockedStation(db, copy, null, actor);
    await copyStationIcon(original.id, created.id);
    return created;
  });
}

export async function updateCollectionStatus(
  ids: string[],
  status: Exclude<CollectionStatus, "unknown">,
  actor: string,
  expectedVersions: Record<string, number> = {},
): Promise<void> {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100) {
    throw new DataValidationError("请选择1至100条号台记录。");
  }
  if (!["collecting", "paused", "full"].includes(status)) {
    throw new DataValidationError("收量状态无效。");
  }

  const db = getDatabase();
  await db.transaction(async () => {
    const missing = "批量操作只能应用于已发布号台，请刷新列表后重试。";
    const stations = await lockStations(ids, missing);
    for (const station of stations) {
      const id = station.id;
      if (station.publicationStatus !== "published") throw new DataValidationError(missing);
      if (expectedVersions[id] !== undefined && station.version !== expectedVersions[id]) {
        throw new VersionConflictError();
      }
    }
    const now = new Date().toISOString();
    const update = db.prepare(`
      UPDATE stations
      SET collection_status = ?, version = version + 1, updated_at = ?, public_updated_at = ?
      WHERE id = ? AND version = ? AND publication_status = 'published'
    `);
    let publicChanged = false;
    for (const station of stations) {
      const id = station.id;
      if (station.collectionStatus === status) continue;
      checkChanges(await update.run(status, now, now, id, station.version));
      publicChanged = true;
      await recordChange(
        db,
        id,
        station.name,
        "批量更新收量状态",
        actor,
        { collectionStatus: { oldValue: station.collectionStatus, newValue: status } },
        now,
      );
    }
    if (publicChanged) await touchSettings(db);
  });
}

export async function reorderStations(orderedIds: string[], actor: string): Promise<void> {
  if (!Array.isArray(orderedIds) || orderedIds.length < 2 || orderedIds.length > 2000) {
    throw new DataValidationError("排序列表无效。");
  }
  const ids = orderedIds.map((id) => (typeof id === "string" ? id.trim() : ""));
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    throw new DataValidationError("排序列表无效。");
  }
  const db = getDatabase();
  await db.transaction(async () => {
    // Lock in primary-key order to avoid deadlocks with concurrent station edits.
    const locked = await lockStations(ids, "部分号台已不存在，请刷新列表后重试。");
    const byId = new Map(locked.map((station) => [station.id, station]));
    // Reuse the existing sort_order values of the moved stations so hidden/filtered
    // stations keep their relative position.
    const orders = locked.map((station) => station.sortOrder).sort((a, b) => a - b);
    const now = new Date().toISOString();
    for (let index = 0; index < ids.length; index += 1) {
      const station = byId.get(ids[index]);
      if (!station) throw new DataValidationError("部分号台已不存在，请刷新列表后重试。");
      const nextOrder = Math.min(100000, Math.max(0, orders[index]));
      if (station.sortOrder === nextOrder) continue;
      checkChanges(await db.prepare(
        "UPDATE stations SET sort_order = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?",
      ).run(nextOrder, now, station.id, station.version), 1);
      await recordChange(db, station.id, station.name || "未命名号台", "调整排序", actor,
        { sortOrder: { oldValue: station.sortOrder, newValue: nextOrder } }, now);
    }
  });
}

export async function updatePublicationStatus(
  ids: string[],
  publicationStatus: "draft" | "published",
  actor: string,
  expectedVersions: Record<string, number> = {},
): Promise<void> {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100) {
    throw new DataValidationError("请选择1至100条号台记录。");
  }
  if (publicationStatus !== "draft" && publicationStatus !== "published") {
    throw new DataValidationError("发布状态无效。");
  }

  const configuredPlatformGroups = await loadAllowedPlatformGroups();
  const db = getDatabase();
  await db.transaction(async () => {
    const missing = "已归档号台无法上线或下线，请先恢复为草稿。";
    const stations = await lockStations(ids, missing);
    const requiredCurrentStatus = publicationStatus === "published" ? "draft" : "published";
    for (const station of stations) {
      const id = station.id;
      if (station.publicationStatus === "archived") throw new DataValidationError(missing);
      if (station.publicationStatus !== requiredCurrentStatus) {
        throw new DataValidationError(
          publicationStatus === "published"
            ? "上线只适用于草稿号台，请刷新列表后重试。"
            : "下线只适用于已发布号台，请刷新列表后重试。",
        );
      }
      if (expectedVersions[id] !== undefined && station.version !== expectedVersions[id]) {
        throw new VersionConflictError();
      }
      if (publicationStatus === "draft") await assertNoLiveMeters(id);
      if (publicationStatus === "published") {
        try {
          normalizeStation(
            { ...station, publicationStatus: "published" },
            [...configuredPlatformGroups, ...station.platformTags],
          );
        } catch (error) {
          if (error instanceof DataValidationError) {
            throw new DataValidationError(station.name + "：" + error.message);
          }
          throw error;
        }
      }
    }

    const now = new Date().toISOString();
    const update = db.prepare(`
      UPDATE stations SET publication_status = ?, version = version + 1, updated_at = ?, public_updated_at = ?
      WHERE id = ? AND version = ? AND publication_status = ?
    `);
    const reset = db.prepare("UPDATE station_quotes SET price_increased = 0 WHERE station_id = ? AND price_increased = 1");
    for (const station of stations) {
      checkChanges(await update.run(publicationStatus, now, now, station.id, station.version, requiredCurrentStatus));
      checkChanges(await reset.run(station.id), station.quotes.filter(quote => quote.priceIncreased).length);
      await recordPriceHistory(db, station, { ...station, publicationStatus }, now);
      await recordChange(
        db,
        station.id,
        station.name,
        publicationStatus === "published" ? "批量上线号台" : "批量下线号台",
        actor,
        {
          publicationStatus: {
            oldValue: station.publicationStatus,
            newValue: publicationStatus,
          },
        },
        now,
      );
    }

    await touchSettings(db);
  });
}

export async function archiveStation(id: string, expectedVersion: number, actor: string): Promise<Station> {
  const configuredPlatformGroups = await loadAllowedPlatformGroups();
  const db = getDatabase();
  return db.transaction(async () => {
    const station = await lockStation(id);
    const archived = normalizeStation(
      { ...station, version: expectedVersion, publicationStatus: "archived" },
      [...configuredPlatformGroups, ...station.platformTags],
    );
    return saveLockedStation(db, archived, station, actor);
  });
}

export async function deleteStations(
  ids: string[],
  expectedVersions: Record<string, number>,
  actor: string,
): Promise<void> {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100) {
    throw new DataValidationError("请选择1至100条号台记录删除。");
  }

  const db = getDatabase();
  await db.transaction(async () => {
    const stations = await lockStations(ids, "有号台已不存在，请刷新列表后重试。");
    for (const station of stations) {
      const expectedVersion = expectedVersions[station.id];
      if (!Number.isSafeInteger(expectedVersion) || station.version !== expectedVersion) {
        throw new VersionConflictError();
      }
      await assertNoLiveMeters(station.id);
    }

    const now = new Date().toISOString();
    const removeStation = db.prepare("DELETE FROM stations WHERE id = ? AND version = ?");
    for (const station of stations) {
      await recordChange(
        db,
        station.id,
        station.name,
        "删除号台",
        actor,
        {
          station: { oldValue: station, newValue: null },
        },
        now,
      );
      await recordPriceHistory(db, station, null, now);
      checkChanges(await removeStation.run(station.id, station.version));
    }

    if (stations.some((station) => station.publicationStatus === "published")) {
      await touchSettings(db);
    }
  });
}

export function normalizeUrl(value: unknown, field: string): string {
  const urlText = cleanString(value, field, 500);
  if (!urlText) return "";
  try {
    const url = new URL(urlText);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("protocol");
    return url.toString();
  } catch {
    throw new DataValidationError(`${field}必须是有效的HTTP或HTTPS链接。`);
  }
}

function siteBasicsFields(input: Omit<SiteSettings, "announcement">) {
  // Pick allowed fields explicitly: callers may still pass a full settings object at runtime.
  return {
    siteName: cleanString(input.siteName, "站点名称", 40),
    introduction: cleanString(input.introduction, "站点介绍", 300),
    cooperationText: cleanString(input.cooperationText, "合作说明", 1000),
    channelUrl: normalizeUrl(input.channelUrl, "频道链接"),
    contactUrl: normalizeUrl(input.contactUrl, "联系链接"),
    siteUrl: normalizeUrl(input.siteUrl, "站点链接"),
  };
}

function siteAnnouncementFields(announcement: string) {
  return { announcement: cleanString(announcement, "公告", 300) };
}

export async function saveSiteSettings(input: SiteSettings, actor: string): Promise<SiteSettings> {
  return saveSettingsFields(input.updatedAt, {
    ...siteBasicsFields(input),
    ...siteAnnouncementFields(input.announcement),
  }, actor);
}

export async function saveSiteBasics(input: Omit<SiteSettings, "announcement">, actor: string): Promise<SiteSettings> {
  return saveSettingsFields(input.updatedAt, siteBasicsFields(input), actor);
}

export async function saveSiteAnnouncement(announcement: string, updatedAt: string, actor: string): Promise<SiteSettings> {
  return saveSettingsFields(updatedAt, siteAnnouncementFields(announcement), actor);
}

export interface SiteAnnouncement {
  id: string;
  title: string;
  content: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export const LEGACY_ANNOUNCEMENT_ID = "__legacy__";

function fallbackAnnouncementTitle(content: string): string {
  const first = content.split("\n")[0]?.trim() || content.trim();
  return first.slice(0, 80);
}

function mapSiteAnnouncement(row: Record<string, unknown>): SiteAnnouncement {
  const content = String(row.content);
  const rawTitle = typeof row.title === "string" ? row.title.trim() : "";
  return {
    id: String(row.id),
    title: rawTitle || fallbackAnnouncementTitle(content),
    content,
    sortOrder: Number(row.sort_order),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

async function readSiteAnnouncementRows(db: Database): Promise<SiteAnnouncement[]> {
  const rows = await db.prepare(`
    SELECT a.id, COALESCE(t.title, '') AS title, a.content, a.sort_order, a.created_at, a.updated_at
    FROM site_announcements a
    LEFT JOIN site_announcement_titles t ON t.announcement_id = a.id
    ORDER BY a.sort_order DESC, a.created_at DESC, a.id DESC
  `).all();
  return rows.map(mapSiteAnnouncement);
}

export async function getSiteAnnouncements(): Promise<SiteAnnouncement[]> {
  const db = getDatabase();
  const rows = await readSiteAnnouncementRows(db);
  if (rows.length) return rows;
  const settings = await readSettings(db, false);
  const legacy = settings.announcement.trim();
  if (!legacy) return [];
  return [{
    id: LEGACY_ANNOUNCEMENT_ID,
    title: fallbackAnnouncementTitle(legacy),
    content: legacy,
    sortOrder: 0,
    createdAt: settings.updatedAt,
    updatedAt: settings.updatedAt,
  }];
}

export async function getPublicAnnouncements(): Promise<PublicAnnouncement[]> {
  const rows = await getSiteAnnouncements();
  return rows.map(({ id, title, content }) => ({ id, title, content }));
}

async function syncSiteAnnouncementSetting(db: Database, now: string): Promise<void> {
  await readSettings(db, true);
  const rows = await readSiteAnnouncementRows(db);
  const combined = rows.map(row => row.content.trim()).filter(Boolean).join("\n");
  await db.prepare(`UPDATE site_settings SET announcement = ?, updated_at = ? WHERE id = 1`).run(combined, now);
}

async function importLegacyAnnouncement(db: Database, now: string): Promise<void> {
  const existing = await db.prepare(`SELECT COUNT(*) AS total FROM site_announcements`).get<{ total: number | string }>();
  if (Number(existing?.total ?? 0) > 0) return;
  const settings = await readSettings(db, false);
  const legacy = settings.announcement.trim();
  if (!legacy) return;
  const legacyId = `announcement-${randomUUID()}`;
  await db.prepare(`
    INSERT INTO site_announcements (id, content, sort_order, created_at, updated_at)
    VALUES (?, ?, 0, ?, ?)
  `).run(legacyId, legacy.slice(0, 300), now, now);
  await db.prepare(`
    INSERT INTO site_announcement_titles (announcement_id, title, updated_at) VALUES (?, ?, ?)
    ON DUPLICATE KEY UPDATE title = VALUES(title), updated_at = VALUES(updated_at)
  `).run(legacyId, fallbackAnnouncementTitle(legacy), now);
}

async function upsertAnnouncementTitle(db: Database, id: string, title: string, now: string): Promise<void> {
  await db.prepare(`
    INSERT INTO site_announcement_titles (announcement_id, title, updated_at) VALUES (?, ?, ?)
    ON DUPLICATE KEY UPDATE title = VALUES(title), updated_at = VALUES(updated_at)
  `).run(id, title, now);
}

export async function saveSiteAnnouncementRow(id: string | null, title: string, content: string, actor: string): Promise<SiteAnnouncement> {
  const cleanedTitle = cleanString(title, "公告标题", 80);
  if (!cleanedTitle) throw new DataValidationError("请填写公告标题。");
  const cleaned = cleanString(content, "公告内容", 300);
  if (!cleaned) throw new DataValidationError("请填写公告内容。");
  const db = getDatabase();
  const now = new Date().toISOString();
  return db.transaction(async () => {
    if (!id || id === LEGACY_ANNOUNCEMENT_ID) {
      await importLegacyAnnouncement(db, now);
      const nextId = `announcement-${randomUUID()}`;
      const order = await db.prepare(`SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order FROM site_announcements`).get<{ next_order: number | string }>();
      await db.prepare(`
        INSERT INTO site_announcements (id, content, sort_order, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(nextId, cleaned, Number(order?.next_order ?? 1), now, now);
      await upsertAnnouncementTitle(db, nextId, cleanedTitle, now);
      await syncSiteAnnouncementSetting(db, now);
      await recordChange(db, null, "站点设置", "新增首页公告", actor,
        { announcement: { oldValue: "", newValue: `${cleanedTitle}\n${cleaned}` } }, now);
      const saved = await db.prepare(`
        SELECT a.id, COALESCE(t.title, '') AS title, a.content, a.sort_order, a.created_at, a.updated_at
        FROM site_announcements a LEFT JOIN site_announcement_titles t ON t.announcement_id = a.id
        WHERE a.id = ?
      `).get(nextId);
      if (!saved) throw new DataValidationError("公告保存失败。");
      return mapSiteAnnouncement(saved);
    }
    const current = await db.prepare(`
      SELECT a.id, a.content, COALESCE(t.title, '') AS title
      FROM site_announcements a LEFT JOIN site_announcement_titles t ON t.announcement_id = a.id
      WHERE a.id = ? FOR UPDATE
    `).get<{ id: string; content: string; title: string }>(id);
    if (!current) throw new DataValidationError("公告不存在，请刷新页面。");
    const currentTitle = current.title.trim() || fallbackAnnouncementTitle(current.content);
    if (current.content === cleaned && currentTitle === cleanedTitle) {
      const saved = await db.prepare(`
        SELECT a.id, COALESCE(t.title, '') AS title, a.content, a.sort_order, a.created_at, a.updated_at
        FROM site_announcements a LEFT JOIN site_announcement_titles t ON t.announcement_id = a.id
        WHERE a.id = ?
      `).get(id);
      return mapSiteAnnouncement(saved as Record<string, unknown>);
    }
    await db.prepare(`UPDATE site_announcements SET content = ?, updated_at = ? WHERE id = ?`).run(cleaned, now, id);
    await upsertAnnouncementTitle(db, id, cleanedTitle, now);
    await syncSiteAnnouncementSetting(db, now);
    await recordChange(db, null, "站点设置", "更新首页公告", actor,
      { announcement: { oldValue: `${currentTitle}\n${current.content}`, newValue: `${cleanedTitle}\n${cleaned}` } }, now);
    const saved = await db.prepare(`
      SELECT a.id, COALESCE(t.title, '') AS title, a.content, a.sort_order, a.created_at, a.updated_at
      FROM site_announcements a LEFT JOIN site_announcement_titles t ON t.announcement_id = a.id
      WHERE a.id = ?
    `).get(id);
    if (!saved) throw new DataValidationError("公告保存失败。");
    return mapSiteAnnouncement(saved);
  });
}

export async function deleteSiteAnnouncement(id: string, actor: string): Promise<void> {
  if (typeof id !== "string" || !id) throw new DataValidationError("公告不存在，请刷新页面。");
  const db = getDatabase();
  const now = new Date().toISOString();
  await db.transaction(async () => {
    if (id === LEGACY_ANNOUNCEMENT_ID) {
      await readSettings(db, true);
      const settings = await readSettings(db, false);
      await db.prepare(`UPDATE site_settings SET announcement = '', updated_at = ? WHERE id = 1`).run(now);
      if (settings.announcement) {
        await recordChange(db, null, "站点设置", "删除首页公告", actor,
          { announcement: { oldValue: settings.announcement, newValue: "" } }, now);
      }
      return;
    }
    const current = await db.prepare(`SELECT id, content FROM site_announcements WHERE id = ? FOR UPDATE`).get<{ id: string; content: string }>(id);
    if (!current) throw new DataValidationError("公告不存在，请刷新页面。");
    await db.prepare(`DELETE FROM site_announcements WHERE id = ?`).run(id);
    await syncSiteAnnouncementSetting(db, now);
    await recordChange(db, null, "站点设置", "删除首页公告", actor,
      { announcement: { oldValue: current.content, newValue: "" } }, now);
  });
}

async function saveSettingsFields(
  expected: string,
  fields: Partial<Omit<SiteSettings, "updatedAt">>,
  actor: string,
): Promise<SiteSettings> {
  const db = getDatabase();
  return db.transaction(async () => {
    const current = await readSettings(db, true);
    if (current.updatedAt !== expected) throw new VersionConflictError();
    const changes = diffValues(current, fields);
    if (Object.keys(changes).length === 0) return current;
    const next = { ...current, ...fields, updatedAt: nextSettingsTime(current.updatedAt) };
    checkChanges(await db.prepare(`
      UPDATE site_settings SET site_name=?, introduction=?, announcement=?, cooperation_text=?,
        channel_url=?, contact_url=?, site_url=?, updated_at=? WHERE id=1 AND updated_at=?
    `).run(
      next.siteName,
      next.introduction,
      next.announcement,
      next.cooperationText,
      next.channelUrl,
      next.contactUrl,
      next.siteUrl,
      next.updatedAt,
      expected,
    ));
    await recordChange(db, null, "站点设置", "更新站点设置", actor, changes, next.updatedAt);
    return next;
  });
}

export async function getRecentChanges(limit = 100): Promise<ChangeLogEntry[]> {
  const count = Number.isFinite(limit) ? Math.max(1, Math.min(500, Math.trunc(limit))) : 100;
  const rows = await getDatabase().prepare(`
    SELECT * FROM change_logs ORDER BY created_at DESC, id DESC LIMIT ?
  `).all(String(count));
  return rows.map((row) => {
    let changes: ChangeLogEntry["changes"] = {};
    try {
      changes = JSON.parse(String(row.changes_json)) as ChangeLogEntry["changes"];
    } catch {
      changes = {};
    }
    return {
      id: Number(row.id),
      stationId: row.station_id ? String(row.station_id) : null,
      stationName: String(row.station_name),
      action: String(row.action),
      actor: String(row.actor),
      changes,
      createdAt: String(row.created_at),
    };
  });
}

function getChinaDateKey(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const day = Number(parts.find((part) => part.type === "day")?.value);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export async function recordPublicVisitor(visitorId: string): Promise<void> {
  const visitorHash = createHash("sha256").update(visitorId).digest("hex");
  const db = getDatabase();
  const now = new Date();
  const cleanupBefore = getChinaDateKey(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000));
  await db.transaction(async () => {
    const result = await db.prepare(`
      INSERT INTO public_daily_visitors (visit_date, visitor_hash, first_seen_at)
      VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE first_seen_at = first_seen_at
    `).run(getChinaDateKey(now), visitorHash, now.toISOString());
    if (result.changes !== 0 && result.changes !== 1) throw new VersionConflictError();
    await db.prepare("DELETE FROM public_daily_visitors WHERE visit_date < ?").run(cleanupBefore);
  });
}

export async function getTodayPublicVisitorCount(): Promise<number> {
  const row = await getDatabase().prepare(`
    SELECT COUNT(*) AS total FROM public_daily_visitors WHERE visit_date = ?
  `).get<{ total: number }>(getChinaDateKey());
  return row?.total ?? 0;
}

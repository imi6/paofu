import "server-only";

import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type {
  CollectionStatus,
  PublicationStatus,
  PublicStation,
  PlatformGroup,
  ServiceType,
  SiteSettings,
  Station,
  StationQuote,
  TodayPublicAccessLog,
} from "./types";

type SqliteDatabase = InstanceType<typeof Database>;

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
  sortOrder: number;
  quotes: Array<Partial<StationQuote> & Pick<StationQuote, "amount">>;
}

export interface AdminStation extends Station {
  sourceText: string;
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

let database: SqliteDatabase | undefined;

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

const legacySeedInternalNotes = [
  ["seed-1", "待确认实际号型标签与当前收量状态。", "核对号型和收量状态。"],
  ["seed-2", "待确认实际号型标签与当前收量状态。", "核对号型和收量状态。"],
  ["seed-3", "待确认team、5x、20x标签的实际支持范围及当前收量状态。", "核对支持号型和收量状态。"],
  ["seed-4", "待确认team、pro、5x、20x标签的实际支持范围及当前收量状态。", "核对支持号型和收量状态。"],
  ["seed-5", "待确认实际号型标签与当前收量状态。", "核对号型和收量状态。"],
  ["seed-6", "待确认team、5x、20x标签的实际支持范围及当前收量状态。", "核对支持号型和收量状态。"],
  ["seed-7", "原始备注“防封可以”，待确认是否公开及准确措辞。待确认team、pro、5x、20x标签的实际支持范围及当前收量状态。", "核对“防封”备注和支持号型。"],
  ["seed-8", "待确认F、O的含义、O档单位及号型标签的实际支持范围。", "核对F、O报价和号型。"],
  ["seed-9", "待确认报价单位、号型标签的实际支持范围及当前收量状态。", "核对报价单位和号型。"],
  ["seed-10", "待确认报价单位、号型标签的实际支持范围及当前收量状态。", "核对报价单位和号型。"],
  ["seed-11", "待补充业务类型、具体模型、号型要求及当前收量状态。", "信息待核对。"],
] as const;

function shortenLegacySeedNotes(db: SqliteDatabase): void {
  const update = db.prepare(`
    UPDATE stations
    SET internal_note = ?, version = version + 1, updated_at = ?
    WHERE id = ? AND internal_note = ?
  `);
  const now = new Date().toISOString();

  db.transaction(() => {
    for (const [id, oldNote, newNote] of legacySeedInternalNotes) {
      update.run(newNote, now, id, oldNote);
    }
  })();
}

function migrateGeminiSeedPlatformTag(db: SqliteDatabase): void {
  const now = new Date().toISOString();
  const result = db.prepare(`
    UPDATE stations
    SET platform_tags = '["Gemini"]', model_tags = '[]', version = version + 1,
      updated_at = ?, public_updated_at = CASE
        WHEN publication_status = 'published' THEN ?
        ELSE public_updated_at
      END
    WHERE id = 'seed-11' AND platform_tags = '[]' AND model_tags = '["Gemini"]'
  `).run(now, now);

  if (result.changes > 0) {
    db.prepare("UPDATE site_settings SET updated_at = ? WHERE id = 1").run(now);
  }
}

function fillDefaultQuoteUnits(db: SqliteDatabase): void {
  const fillUnits = db.transaction(() => {
    const stations = db.prepare(`
      SELECT DISTINCT stations.id, stations.publication_status
      FROM stations
      INNER JOIN station_quotes ON station_quotes.station_id = stations.id
      WHERE TRIM(station_quotes.unit_text) = ''
    `).all() as Array<{ id: string; publication_status: PublicationStatus }>;

    if (stations.length === 0) return;

    const now = new Date().toISOString();
    const updateQuotes = db.prepare(
      "UPDATE station_quotes SET unit_text = '刀' WHERE station_id = ? AND TRIM(unit_text) = ''",
    );
    const updateStation = db.prepare(`
      UPDATE stations
      SET version = version + 1, updated_at = ?,
        public_updated_at = CASE WHEN publication_status = 'published' THEN ? ELSE public_updated_at END
      WHERE id = ?
    `);

    for (const station of stations) {
      updateQuotes.run(station.id);
      updateStation.run(now, now, station.id);
    }

    if (stations.some((station) => station.publication_status === "published")) {
      db.prepare("UPDATE site_settings SET updated_at = ? WHERE id = 1").run(now);
    }
  });

  fillUnits.immediate();
}

function seedInitialStations(db: SqliteDatabase): void {
  const count = (db.prepare("SELECT COUNT(*) AS count FROM stations").get() as { count: number }).count;
  if (count > 0) return;

  const insertStation = db.prepare(`
    INSERT INTO stations (
      id, name, service_types, model_tags, model_description, account_tags, requirement_text,
      platform_tags, collection_status, publication_status, public_note, internal_note, source_text,
      is_pinned, sort_order, version, created_at, updated_at, public_updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unknown', 'draft', ?, ?, ?, 0, ?, 1, ?, ?, NULL)
  `);
  const insertQuote = db.prepare(`
    INSERT INTO station_quotes (id, station_id, label, amount, unit_text, note, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const now = new Date().toISOString();

  db.transaction(() => {
    for (const [index, station] of initialStations.entries()) {
      const id = `seed-${index + 1}`;
      insertStation.run(
        id,
        station.name,
        JSON.stringify(station.serviceTypes),
        JSON.stringify(station.modelTags),
        station.modelDescription,
        JSON.stringify(station.accountTags),
        station.requirementText,
        JSON.stringify(station.platformTags ?? []),
        station.publicNote,
        station.internalNote,
        station.sourceText,
        (index + 1) * 10,
        now,
        now,
      );
      station.quotes.forEach((quote, quoteIndex) => {
        insertQuote.run(
          randomUUID(),
          id,
          quote.label ?? "",
          quote.amount,
          quote.unitText ?? "",
          quote.note ?? "",
          quote.sortOrder ?? quoteIndex,
        );
      });
    }
  })();
}

function backfillPriceIncreaseFlags(db: SqliteDatabase): void {
  const history = db.prepare(`
    SELECT station_id, changes_json FROM change_logs
    WHERE station_id IS NOT NULL
    ORDER BY id DESC
  `).all() as Array<{ station_id: string; changes_json: string }>;
  const latestPriceChanges = new Map<string, boolean>();

  for (const entry of history) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(entry.changes_json);
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) continue;

    const quoteChange = (parsed as Record<string, unknown>).quotes;
    if (typeof quoteChange !== "object" || quoteChange === null || Array.isArray(quoteChange)) continue;
    const oldValue = (quoteChange as Record<string, unknown>).oldValue;
    const newValue = (quoteChange as Record<string, unknown>).newValue;
    const oldQuotes = Array.isArray(oldValue) ? oldValue : [];
    const newQuotes = Array.isArray(newValue) ? newValue : [];
    const getLabel = (quote: unknown) => {
      if (typeof quote !== "object" || quote === null || Array.isArray(quote)) return "";
      const label = (quote as Record<string, unknown>).label;
      return typeof label === "string" ? label.trim().toLocaleLowerCase("zh-CN") : "";
    };
    const getAmount = (quote: unknown) => {
      if (typeof quote !== "object" || quote === null || Array.isArray(quote)) return Number.NaN;
      const amount = (quote as Record<string, unknown>).amount;
      return typeof amount === "string" || typeof amount === "number" ? Number(amount) : Number.NaN;
    };

    for (const newQuote of newQuotes) {
      const label = getLabel(newQuote);
      const key = `${entry.station_id}\u0000${label}`;
      if (latestPriceChanges.has(key)) continue;
      const oldQuote = oldQuotes.find((candidate) => getLabel(candidate) === label);
      if (!oldQuote) {
        latestPriceChanges.set(key, false);
        continue;
      }
      const oldAmount = getAmount(oldQuote);
      const newAmount = getAmount(newQuote);
      if (Number.isFinite(oldAmount) && Number.isFinite(newAmount) && oldAmount !== newAmount) {
        latestPriceChanges.set(key, newAmount > oldAmount);
      }
    }

    for (const oldQuote of oldQuotes) {
      const label = getLabel(oldQuote);
      if (!newQuotes.some((candidate) => getLabel(candidate) === label)) {
        const key = `${entry.station_id}\u0000${label}`;
        if (!latestPriceChanges.has(key)) latestPriceChanges.set(key, false);
      }
    }
  }

  const quoteRows = db.prepare(
    "SELECT id, station_id, label FROM station_quotes",
  ).all() as Array<{ id: string; station_id: string; label: string }>;
  const update = db.prepare("UPDATE station_quotes SET price_increased = ? WHERE id = ?");
  for (const quote of quoteRows) {
    const key = `${quote.station_id}\u0000${quote.label.trim().toLocaleLowerCase("zh-CN")}`;
    update.run(latestPriceChanges.get(key) ? 1 : 0, quote.id);
  }
}

function getDatabase(): SqliteDatabase {
  if (database) return database;

  const filename = process.env.DATABASE_PATH || path.join(process.cwd(), "data", "ccmax.sqlite");
  mkdirSync(path.dirname(filename), { recursive: true });

  database = new Database(filename);
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  database.exec(`
    CREATE TABLE IF NOT EXISTS stations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      service_types TEXT NOT NULL DEFAULT '[]',
      model_tags TEXT NOT NULL DEFAULT '[]',
      platform_tags TEXT NOT NULL DEFAULT '[]',
      model_description TEXT NOT NULL DEFAULT '',
      account_tags TEXT NOT NULL DEFAULT '[]',
      requirement_text TEXT NOT NULL DEFAULT '',
      collection_status TEXT NOT NULL DEFAULT 'unknown',
      publication_status TEXT NOT NULL DEFAULT 'draft',
      public_note TEXT NOT NULL DEFAULT '',
      internal_note TEXT NOT NULL DEFAULT '',
      source_text TEXT NOT NULL DEFAULT '',
      website_url TEXT NOT NULL DEFAULT '',
      is_pinned INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      public_updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS station_quotes (
      id TEXT PRIMARY KEY,
      station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT '',
      amount TEXT NOT NULL,
      price_increased INTEGER NOT NULL DEFAULT 0,
      unit_text TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_stations_public_order
      ON stations(publication_status, collection_status, sort_order);
    CREATE INDEX IF NOT EXISTS idx_quotes_station_order
      ON station_quotes(station_id, sort_order);

    CREATE TABLE IF NOT EXISTS site_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      site_name TEXT NOT NULL,
      introduction TEXT NOT NULL,
      announcement TEXT NOT NULL,
      cooperation_text TEXT NOT NULL,
      channel_url TEXT NOT NULL,
      contact_url TEXT NOT NULL,
      site_url TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS change_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      station_id TEXT,
      station_name TEXT NOT NULL,
      action TEXT NOT NULL,
      actor TEXT NOT NULL,
      changes_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_change_logs_created
      ON change_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS public_access_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      page_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_public_access_logs_created
      ON public_access_logs(created_at DESC);
  `);

  const quoteColumns = database.prepare("PRAGMA table_info(station_quotes)").all() as Array<{ name: string }>;
  if (!quoteColumns.some((column) => column.name === "price_increased")) {
    database.exec("ALTER TABLE station_quotes ADD COLUMN price_increased INTEGER NOT NULL DEFAULT 0");
    backfillPriceIncreaseFlags(database);
  }

  database.prepare(`
    INSERT OR IGNORE INTO site_settings (
      id, site_name, introduction, announcement, cooperation_text,
      channel_url, contact_url, site_url, updated_at
    ) VALUES (1, ?, ?, '', ?, ?, '', '', '')
  `).run(
    "跑付平台",
    "从报价、模型到套餐信息，先把每台内容看清楚。确认适配后，再联系沟通合作。",
    "我们长期收量，不是短期活动。多台号台同步收量，Coding / 蒸馏多种类型可选，报价透明。24H 随时结算，回款及时。量大支持长期稳定合作。后续持续增加号台，扩大收量规模。有号就上，有量就收。",
    "https://t.me/ccpaofu",
  );

  database.prepare(
    "UPDATE site_settings SET site_name = ?, updated_at = ? WHERE id = 1 AND site_name IN (?, ?, ?)",
  ).run("跑付平台", new Date().toISOString(), "CCMAX", "CCMAX + Gemini", "CCMAX + Gemini 跑付");

  database.prepare(
    "UPDATE site_settings SET introduction = ?, updated_at = ? WHERE id = 1 AND introduction IN (?, ?)",
  ).run(
    "从报价、模型到套餐信息，先把每台内容看清楚。确认适配后，再联系沟通合作。",
    new Date().toISOString(),
    "长期收量，多号台可选。查看当前报价与要求，选择合适的号台。",
    "从报价、模型到号型要求，先把每台信息看清楚。确认适配后，再联系沟通合作。",
  );

  database.prepare(
    "UPDATE site_settings SET cooperation_text = ?, updated_at = ? WHERE id = 1 AND cooperation_text = ?",
  ).run(
    "我们长期收量，不是短期活动。多台号台同步收量，Coding / 蒸馏多种类型可选，报价透明。24H 随时结算，回款及时。量大支持长期稳定合作。后续持续增加号台，扩大收量规模。有号就上，有量就收。",
    new Date().toISOString(),
    "长期收量，Coding 与蒸馏多种类型可选。24H 随时结账，回款及时。",
  );

  database.prepare(`
    UPDATE site_settings
    SET cooperation_text = REPLACE(cooperation_text, '24H 随时结账', '24H 随时结算'),
      updated_at = ?
    WHERE id = 1 AND INSTR(cooperation_text, '24H 随时结账') > 0
  `).run(new Date().toISOString());

  const stationColumns = database.prepare("PRAGMA table_info(stations)").all() as Array<{ name: string }>;
  if (!stationColumns.some((column) => column.name === "source_text")) {
    database.exec("ALTER TABLE stations ADD COLUMN source_text TEXT NOT NULL DEFAULT ''");
  }
  if (!stationColumns.some((column) => column.name === "website_url")) {
    database.exec("ALTER TABLE stations ADD COLUMN website_url TEXT NOT NULL DEFAULT ''");
  }
  if (!stationColumns.some((column) => column.name === "platform_tags")) {
    database.exec("ALTER TABLE stations ADD COLUMN platform_tags TEXT NOT NULL DEFAULT '[]'");
  }
  seedInitialStations(database);
  fillDefaultQuoteUnits(database);
  shortenLegacySeedNotes(database);
  migrateGeminiSeedPlatformTag(database);

  return database;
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
    id: String(row.id),
    label: String(row.label ?? ""),
    amount: String(row.amount),
    priceIncreased: Number(row.price_increased ?? 0) === 1,
    unitText: String(row.unit_text ?? ""),
    note: String(row.note ?? ""),
    sortOrder: Number(row.sort_order ?? 0),
  };
}

function mapStation(row: Record<string, unknown>, quotes: StationQuote[], exposeInternal = true): AdminStation {
  return {
    id: String(row.id),
    name: String(row.name ?? ""),
    serviceTypes: parseArray(String(row.service_types)) as ServiceType[],
    modelTags: parseArray(String(row.model_tags)),
    modelDescription: String(row.model_description ?? ""),
    websiteUrl: String(row.website_url ?? ""),
    platformTags: parseArray(String(row.platform_tags)) as PlatformGroup[],
    accountTags: parseArray(String(row.account_tags)),
    requirementText: String(row.requirement_text ?? ""),
    collectionStatus: String(row.collection_status) as CollectionStatus,
    publicationStatus: String(row.publication_status) as PublicationStatus,
    publicNote: String(row.public_note ?? ""),
    internalNote: exposeInternal ? String(row.internal_note ?? "") : "",
    sourceText: exposeInternal ? String(row.source_text ?? "") : "",
    isPinned: Number(row.is_pinned) === 1,
    sortOrder: Number(row.sort_order ?? 0),
    version: Number(row.version ?? 1),
    quotes,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    publicUpdatedAt: row.public_updated_at ? String(row.public_updated_at) : null,
  };
}

function listStations(publicOnly: boolean): AdminStation[] {
  const db = getDatabase();
  const condition = publicOnly ? "WHERE publication_status = 'published'" : "";
  const selectedColumns = publicOnly
    ? "id, name, website_url, platform_tags, service_types, model_tags, model_description, account_tags, requirement_text, collection_status, publication_status, public_note, is_pinned, sort_order, version, created_at, updated_at, public_updated_at"
    : "*";
  const rows = db.prepare(`
    SELECT ${selectedColumns} FROM stations ${condition}
    ORDER BY
      CASE collection_status
        WHEN 'collecting' THEN 0
        WHEN 'full' THEN 1
        WHEN 'paused' THEN 2
        ELSE 3
      END,
      is_pinned DESC, sort_order ASC, name COLLATE NOCASE ASC, id ASC
  `).all() as Array<Record<string, unknown>>;

  const quoteCondition = publicOnly
    ? "WHERE station_id IN (SELECT id FROM stations WHERE publication_status = 'published')"
    : "";
  const quoteRows = db.prepare(`
    SELECT * FROM station_quotes ${quoteCondition} ORDER BY sort_order ASC, id ASC
  `).all() as Array<Record<string, unknown>>;
  const quotesByStation = new Map<string, StationQuote[]>();

  for (const row of quoteRows) {
    const stationId = String(row.station_id);
    const quotes = quotesByStation.get(stationId) ?? [];
    quotes.push(mapQuote(row));
    quotesByStation.set(stationId, quotes);
  }

  return rows.map((row) => mapStation(row, quotesByStation.get(String(row.id)) ?? []));
}

function toPublicStation(station: AdminStation): PublicStation {
  return {
    id: station.id,
    name: station.name,
    websiteUrl: station.websiteUrl,
    platformTags: station.platformTags,
    serviceTypes: station.serviceTypes,
    modelTags: station.modelTags,
    modelDescription: station.modelDescription,
    accountTags: station.accountTags,
    requirementText: station.requirementText,
    collectionStatus: station.collectionStatus,
    publicNote: station.publicNote,
    isPinned: station.isPinned,
    sortOrder: station.sortOrder,
    quotes: station.quotes,
    publicUpdatedAt: station.publicUpdatedAt,
  };
}

export function getPublicStations(): PublicStation[] {
  return listStations(true).map(toPublicStation);
}

export function getPublicStation(id: string): PublicStation | null {
  const db = getDatabase();
  const row = db.prepare(`
    SELECT id, name, website_url, platform_tags, service_types, model_tags, model_description, account_tags,
      requirement_text, collection_status, publication_status, public_note, is_pinned,
      sort_order, version, created_at, updated_at, public_updated_at
    FROM stations WHERE id = ? AND publication_status = 'published'
  `).get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  const quoteRows = db.prepare(
    "SELECT * FROM station_quotes WHERE station_id = ? ORDER BY sort_order ASC, id ASC",
  ).all(id) as Array<Record<string, unknown>>;
  return toPublicStation(mapStation(row, quoteRows.map(mapQuote)));
}

export function getAdminStations(): AdminStation[] {
  return listStations(false);
}

export function getStation(id: string): AdminStation | null {
  const db = getDatabase();
  const row = db.prepare("SELECT * FROM stations WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  const quoteRows = db.prepare(
    "SELECT * FROM station_quotes WHERE station_id = ? ORDER BY sort_order ASC, id ASC",
  ).all(id) as Array<Record<string, unknown>>;
  return mapStation(row, quoteRows.map(mapQuote));
}

export function getSiteSettings(): SiteSettings {
  const row = getDatabase().prepare("SELECT * FROM site_settings WHERE id = 1").get() as Record<string, unknown>;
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
      return amount !== "" && (!/^\d+(?:\.\d{1,4})?$/.test(amount) || Number(amount) <= 0);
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

function normalizeStation(input: StationInput): StationInput {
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
  if (!Array.isArray(input.quotes) || input.quotes.length > 20) {
    throw new DataValidationError("报价数量无效。");
  }

  const quotes = input.quotes.map((quote, index) => {
    const amount = cleanString(quote.amount, "报价金额", 24);
    const unitText = cleanString(quote.unitText ?? "", "报价单位", 40) || "刀";
    if (amount && (!/^\d+(?:\.\d{1,4})?$/.test(amount) || Number(amount) <= 0)) {
      throw new DataValidationError("报价金额必须是大于0的数字，最多保留4位小数。");
    }
    return {
      id: typeof quote.id === "string" && quote.id ? quote.id : randomUUID(),
      label: cleanString(quote.label ?? "", "报价名称", 40),
      amount,
      unitText,
      note: cleanString(quote.note ?? "", "报价说明", 200),
      sortOrder: Number.isInteger(quote.sortOrder) ? Number(quote.sortOrder) : index,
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
    platformTags: normalizePlatformTags(input.platformTags ?? []),
    serviceTypes,
    modelTags: cleanStringArray(input.modelTags, "模型标签"),
    modelDescription: cleanString(input.modelDescription, "模型说明", 300),
    accountTags: cleanStringArray(input.accountTags, "号型标签"),
    requirementText: cleanString(input.requirementText, "套餐", 300),
    publicNote: cleanString(input.publicNote, "公开备注", 500),
    internalNote: cleanString(input.internalNote, "内部备注", 1000),
    sourceText: cleanString(input.sourceText ?? "", "原始材料", 2000),
    isPinned: Boolean(input.isPinned),
    sortOrder,
    quotes,
  };
}

function normalizePlatformTags(value: string[]): PlatformGroup[] {
  const allowedGroups: PlatformGroup[] = ["Claude", "Gemini", "OpenAI"];
  const platformTags = cleanStringArray(value, "平台分组", allowedGroups.length);
  if (platformTags.some((tag) => !allowedGroups.includes(tag as PlatformGroup))) {
    throw new DataValidationError("平台分组无效，请选择Claude、Gemini或OpenAI。");
  }
  return platformTags as PlatformGroup[];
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

function recordChange(
  db: SqliteDatabase,
  stationId: string | null,
  stationName: string,
  action: string,
  actor: string,
  changes: Record<string, { oldValue: unknown; newValue: unknown }>,
  createdAt: string,
): void {
  db.prepare(`
    INSERT INTO change_logs (station_id, station_name, action, actor, changes_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(stationId, stationName, action, actor, JSON.stringify(changes), createdAt);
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

export function saveStation(input: StationInput, actor: string): Station {
  const normalized = normalizeStation(input);
  const db = getDatabase();
  const now = new Date().toISOString();

  const save = db.transaction(() => {
    const current = normalized.id ? getStation(normalized.id) : null;
    if (normalized.id && !current) throw new DataValidationError("找不到这条号台记录。");
    if (current && current.version !== normalized.version) throw new VersionConflictError();

    const id = current?.id ?? randomUUID();
    const oldValues = current ? toComparable(current) : {};
    const quotesWithPriceTrend = (normalized.quotes ?? []).map((quote) => {
      const normalizedLabel = (quote.label ?? "").trim().toLocaleLowerCase("zh-CN");
      const previousQuote = current?.quotes.find(
        (currentQuote) => currentQuote.label.trim().toLocaleLowerCase("zh-CN") === normalizedLabel,
      ) ?? (current?.quotes.length === normalized.quotes.length ? current.quotes[(normalized.quotes ?? []).indexOf(quote)] : undefined);
      const previousAmount = Number(previousQuote?.amount);
      const amount = Number(quote.amount);
      const hasComparableAmounts = Boolean(previousQuote?.amount.trim() && quote.amount.trim());
      const priceIncreased = hasComparableAmounts && amount > previousAmount
        ? true
        : hasComparableAmounts && amount < previousAmount
          ? false
          : previousQuote?.priceIncreased ?? false;
      return { ...quote, priceIncreased };
    });
    const newValues = toComparable({ ...normalized, quotes: quotesWithPriceTrend });
    const changes = diffValues(oldValues, newValues);
    if (current && Object.keys(changes).length === 0) return current;

    const quotesChanged = JSON.stringify(current?.quotes.map(({ label, amount, unitText, note, sortOrder }) => ({ label, amount, unitText, note, sortOrder })) ?? []) !==
      JSON.stringify(quotesWithPriceTrend.map(({ label, amount, unitText, note, sortOrder }) => ({ label, amount, unitText, note, sortOrder })));
    const publicKeys = new Set([
      "name", "platformTags", "serviceTypes", "modelTags", "modelDescription", "accountTags", "requirementText",
      "websiteUrl", "collectionStatus", "publicationStatus", "publicNote", "isPinned", "sortOrder", "quotes",
    ]);
    const visibleBefore = current?.publicationStatus === "published";
    const visibleAfter = normalized.publicationStatus === "published";
    const publicChanged = (visibleBefore || visibleAfter) &&
      (!current || Object.keys(changes).some((key) => publicKeys.has(key)));
    const publicUpdatedAt = publicChanged ? now : current?.publicUpdatedAt ?? null;
    const version = current ? current.version + 1 : 1;
    const maxSortOrder = current ? normalized.sortOrder : Number(
      (db.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max FROM stations").get() as { max: number }).max,
    ) + 10;
    const sortOrder = current ? normalized.sortOrder : (normalized.sortOrder || maxSortOrder);

    db.prepare(`
      INSERT INTO stations (
        id, name, website_url, platform_tags, service_types, model_tags, model_description, account_tags, requirement_text,
        collection_status, publication_status, public_note, internal_note, source_text, is_pinned,
        sort_order, version, created_at, updated_at, public_updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name=excluded.name, website_url=excluded.website_url, platform_tags=excluded.platform_tags,
        service_types=excluded.service_types, model_tags=excluded.model_tags,
        model_description=excluded.model_description, account_tags=excluded.account_tags,
        requirement_text=excluded.requirement_text, collection_status=excluded.collection_status,
        publication_status=excluded.publication_status, public_note=excluded.public_note,
        internal_note=excluded.internal_note, source_text=excluded.source_text, is_pinned=excluded.is_pinned,
        sort_order=excluded.sort_order, version=excluded.version, updated_at=excluded.updated_at,
        public_updated_at=excluded.public_updated_at
    `).run(
      id,
      normalized.name,
      normalized.websiteUrl,
      JSON.stringify(normalized.platformTags),
      JSON.stringify(normalized.serviceTypes),
      JSON.stringify(normalized.modelTags),
      normalized.modelDescription,
      JSON.stringify(normalized.accountTags),
      normalized.requirementText,
      normalized.collectionStatus,
      normalized.publicationStatus,
      normalized.publicNote,
      normalized.internalNote,
      cleanString(normalized.sourceText ?? "", "原始材料", 2000),
      normalized.isPinned ? 1 : 0,
      sortOrder,
      version,
      current?.createdAt ?? now,
      now,
      publicUpdatedAt,
    );

    if (publicChanged) {
      db.prepare("UPDATE site_settings SET updated_at = ? WHERE id = 1").run(now);
    }

    if (quotesChanged || !current) {
      db.prepare("DELETE FROM station_quotes WHERE station_id = ?").run(id);
      const insertQuote = db.prepare(`
        INSERT INTO station_quotes (id, station_id, label, amount, price_increased, unit_text, note, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const quote of quotesWithPriceTrend) {
        insertQuote.run(quote.id || randomUUID(), id, quote.label, quote.amount, quote.priceIncreased ? 1 : 0, quote.unitText, quote.note, quote.sortOrder);
      }
    }

    recordChange(
      db,
      id,
      normalized.name || current?.name || "未命名号台",
      current ? "更新号台" : "新建号台",
      actor,
      changes,
      now,
    );
    return getStation(id) as Station;
  });

  return save();
}

export function duplicateStation(id: string, actor: string): Station {
  const original = getStation(id);
  if (!original) throw new DataValidationError("找不到这条号台记录。");
  return saveStation({
    ...original,
    id: undefined,
    version: undefined,
    name: `${original.name}（副本）`,
    collectionStatus: "unknown",
    publicationStatus: "draft",
    sortOrder: 0,
    quotes: original.quotes.map((quote) => ({ ...quote, id: randomUUID() })),
  }, actor);
}

export function updateCollectionStatus(
  ids: string[],
  status: Exclude<CollectionStatus, "unknown">,
  actor: string,
  expectedVersions: Record<string, number> = {},
): void {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100) {
    throw new DataValidationError("请选择1至100条号台记录。");
  }
  if (!["collecting", "paused", "full"].includes(status)) {
    throw new DataValidationError("收量状态无效。");
  }

  const db = getDatabase();
  const now = new Date().toISOString();
  db.transaction(() => {
    const uniqueIds = [...new Set(ids)];
    for (const id of uniqueIds) {
      const station = getStation(id);
      if (!station || station.publicationStatus !== "published") {
        throw new DataValidationError("批量操作只能应用于已发布号台，请刷新列表后重试。");
      }
      if (expectedVersions[id] !== undefined && station.version !== expectedVersions[id]) {
        throw new VersionConflictError();
      }
    }
    const update = db.prepare(`
      UPDATE stations
      SET collection_status = ?, version = version + 1, updated_at = ?, public_updated_at = ?
      WHERE id = ?
    `);
    let publicChanged = false;
    for (const id of uniqueIds) {
      const station = getStation(id) as Station;
      if (station.collectionStatus === status) continue;
      update.run(status, now, now, id);
      publicChanged = true;
      recordChange(
        db,
        id,
        station.name,
        "批量更新收量状态",
        actor,
        { collectionStatus: { oldValue: station.collectionStatus, newValue: status } },
        now,
      );
    }
    if (publicChanged) db.prepare("UPDATE site_settings SET updated_at = ? WHERE id = 1").run(now);
  })();
}

export function updatePublicationStatus(
  ids: string[],
  publicationStatus: "draft" | "published",
  actor: string,
  expectedVersions: Record<string, number> = {},
): void {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100) {
    throw new DataValidationError("请选择1至100条号台记录。");
  }
  if (publicationStatus !== "draft" && publicationStatus !== "published") {
    throw new DataValidationError("发布状态无效。");
  }

  const db = getDatabase();
  const now = new Date().toISOString();
  db.transaction(() => {
    const uniqueIds = [...new Set(ids)];
    const stations = uniqueIds.map((id) => {
      const station = getStation(id);
      if (!station || station.publicationStatus === "archived") {
        throw new DataValidationError("已归档号台无法上线或下线，请先恢复为草稿。");
      }
      const requiredCurrentStatus = publicationStatus === "published" ? "draft" : "published";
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
      if (publicationStatus === "published") {
        try {
          normalizeStation({ ...station, publicationStatus: "published" });
        } catch (error) {
          if (error instanceof DataValidationError) {
            throw new DataValidationError(station.name + "：" + error.message);
          }
          throw error;
        }
      }
      return station;
    });

    const update = db.prepare(
      "UPDATE stations SET publication_status = ?, version = version + 1, updated_at = ?, public_updated_at = ? WHERE id = ?",
    );
    for (const station of stations) {
      if (station.publicationStatus === publicationStatus) continue;
      update.run(publicationStatus, now, now, station.id);
      recordChange(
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

    if (stations.some((station) => station.publicationStatus !== publicationStatus)) {
      db.prepare("UPDATE site_settings SET updated_at = ? WHERE id = 1").run(now);
    }
  })();
}

export function archiveStation(id: string, expectedVersion: number, actor: string): Station {
  const station = getStation(id);
  if (!station) throw new DataValidationError("找不到这条号台记录。");
  return saveStation({
    ...station,
    version: expectedVersion,
    publicationStatus: "archived",
  }, actor);
}

export function deleteStations(
  ids: string[],
  expectedVersions: Record<string, number>,
  actor: string,
): void {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100) {
    throw new DataValidationError("请选择1至100条号台记录删除。");
  }

  const uniqueIds = [...new Set(ids)];
  const db = getDatabase();
  const now = new Date().toISOString();

  const removeStations = db.transaction(() => {
    const stations = uniqueIds.map((id) => {
      const station = getStation(id);
      const expectedVersion = expectedVersions[id];
      if (!station) throw new DataValidationError("有号台已不存在，请刷新列表后重试。");
      if (!Number.isSafeInteger(expectedVersion) || station.version !== expectedVersion) {
        throw new VersionConflictError();
      }
      return station;
    });

    const removeStation = db.prepare("DELETE FROM stations WHERE id = ? AND version = ?");
    for (const station of stations) {
      recordChange(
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
      const result = removeStation.run(station.id, station.version);
      if (result.changes !== 1) throw new VersionConflictError();
    }

    if (stations.some((station) => station.publicationStatus === "published")) {
      db.prepare("UPDATE site_settings SET updated_at = ? WHERE id = 1").run(now);
    }
  });
  removeStations.immediate();
}

function normalizeUrl(value: unknown, field: string): string {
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

export function saveSiteSettings(input: SiteSettings, actor: string): SiteSettings {
  const current = getSiteSettings();
  const next = {
    siteName: cleanString(input.siteName, "站点名称", 40),
    introduction: cleanString(input.introduction, "站点介绍", 300),
    announcement: cleanString(input.announcement, "公告", 300),
    cooperationText: cleanString(input.cooperationText, "合作说明", 1000),
    channelUrl: normalizeUrl(input.channelUrl, "频道链接"),
    contactUrl: normalizeUrl(input.contactUrl, "联系链接"),
    siteUrl: normalizeUrl(input.siteUrl, "站点链接"),
    updatedAt: new Date().toISOString(),
  };
  const changes = diffValues(current, next);
  delete changes.updatedAt;
  if (Object.keys(changes).length === 0) return current;

  const db = getDatabase();
  db.transaction(() => {
    db.prepare(`
      UPDATE site_settings SET site_name=?, introduction=?, announcement=?, cooperation_text=?,
        channel_url=?, contact_url=?, site_url=?, updated_at=? WHERE id=1
    `).run(
      next.siteName,
      next.introduction,
      next.announcement,
      next.cooperationText,
      next.channelUrl,
      next.contactUrl,
      next.siteUrl,
      next.updatedAt,
    );
    recordChange(db, null, "站点设置", "更新站点设置", actor, changes, next.updatedAt);
  })();
  return next;
}

export function getRecentChanges(limit = 100): ChangeLogEntry[] {
  const rows = getDatabase().prepare(`
    SELECT * FROM change_logs ORDER BY created_at DESC, id DESC LIMIT ?
  `).all(Math.max(1, Math.min(500, Math.trunc(limit)))) as Array<Record<string, unknown>>;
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

function getChinaDayBounds(now = new Date()): { start: string; end: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const day = Number(parts.find((part) => part.type === "day")?.value);
  const startDate = new Date(Date.UTC(year, month - 1, day) - 8 * 60 * 60 * 1000);
  const endDate = new Date(startDate.getTime() + 24 * 60 * 60 * 1000);
  return { start: startDate.toISOString(), end: endDate.toISOString() };
}

export function recordPublicPageVisit(pathname: string): boolean {
  if (typeof pathname !== "string" || pathname.length > 300 || pathname.includes("?")) return false;

  let pageName: string;
  if (pathname === "/") {
    pageName = "首页";
  } else {
    const stationMatch = pathname.match(/^\/stations\/([^/]+)\/?$/);
    if (!stationMatch) return false;

    let stationId: string;
    try {
      stationId = decodeURIComponent(stationMatch[1]);
    } catch {
      return false;
    }

    const station = getDatabase().prepare(`
      SELECT name FROM stations
      WHERE id = ? AND publication_status = 'published'
    `).get(stationId) as { name: string } | undefined;
    if (!station) return false;
    pageName = `${station.name}详情`;
  }

  const db = getDatabase();
  const now = new Date();
  const cleanupBefore = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const saveVisit = db.transaction(() => {
    db.prepare("INSERT INTO public_access_logs (page_name, created_at) VALUES (?, ?)")
      .run(pageName, now.toISOString());
    db.prepare("DELETE FROM public_access_logs WHERE created_at < ?").run(cleanupBefore);
  });
  saveVisit.immediate();
  return true;
}

export function getTodayPublicAccessLog(limit = 10): TodayPublicAccessLog {
  const db = getDatabase();
  const { start, end } = getChinaDayBounds();
  const total = (db.prepare(`
    SELECT COUNT(*) AS total FROM public_access_logs
    WHERE created_at >= ? AND created_at < ?
  `).get(start, end) as { total: number }).total;
  const entries = db.prepare(`
    SELECT id, page_name, created_at FROM public_access_logs
    WHERE created_at >= ? AND created_at < ?
    ORDER BY created_at DESC, id DESC LIMIT ?
  `).all(start, end, Math.max(1, Math.min(50, Math.trunc(limit)))) as Array<Record<string, unknown>>;

  return {
    total,
    entries: entries.map((entry) => ({
      id: Number(entry.id),
      pageName: String(entry.page_name),
      createdAt: String(entry.created_at),
    })),
  };
}

import "server-only";

import { randomUUID } from "node:crypto";
import { DataValidationError, getDatabase, VersionConflictError } from "./db";

export type GuideMode = "native" | "link";
export type GuidePublicationStatus = "draft" | "published";

export interface GuideStep {
  id: string;
  title: string;
  body: string;
  imageUrl: string;
  sortOrder: number;
}

export interface Guide {
  id: string;
  title: string;
  platform: string;
  model: string;
  summary: string;
  content: string;
  mode: GuideMode;
  externalUrl: string;
  stationId: string | null;
  stationName: string | null;
  publicationStatus: GuidePublicationStatus;
  sortOrder: number;
  version: number;
  createdAt: string;
  updatedAt: string;
  steps: GuideStep[];
}

export interface GuideStepInput {
  title?: string;
  body?: string;
  imageUrl?: string;
}

export interface GuideInput {
  id?: string;
  version?: number;
  title: string;
  platform?: string;
  model?: string;
  summary?: string;
  content?: string;
  mode: GuideMode;
  externalUrl?: string;
  stationId?: string | null;
  publicationStatus: GuidePublicationStatus;
  sortOrder?: number;
  steps?: GuideStepInput[];
}

export interface DefaultGuide {
  id: string;
  title: string;
  platform: string;
  model: string;
  summary: string;
  externalUrl: string;
  sortOrder: number;
}

export const DEFAULT_GUIDES: readonly DefaultGuide[] = [
  {
    id: "default-cloud-gemini",
    title: "Cloud · Gemini 图文教程",
    platform: "cloud",
    model: "Gemini",
    summary: "Google Cloud 平台 Gemini 模型开号与使用图文教程。",
    externalUrl: "https://run.xuegaogx.cc/#/guide/cloud?model=Gemini",
    sortOrder: 10,
  },
  {
    id: "default-g1",
    title: "G1 图文教程",
    platform: "g1",
    model: "",
    summary: "G1 平台图文使用教程。",
    externalUrl: "https://run.xuegaogx.cc/#/guide/g1",
    sortOrder: 20,
  },
  {
    id: "default-never",
    title: "Never 图文教程",
    platform: "never",
    model: "",
    summary: "Never 平台图文使用教程。",
    externalUrl: "https://run.xuegaogx.cc/#/guide/never",
    sortOrder: 30,
  },
  {
    id: "default-ccgateway",
    title: "CC Gateway 图文教程",
    platform: "ccgateway",
    model: "",
    summary: "CC Gateway 平台图文使用教程。",
    externalUrl: "https://run.xuegaogx.cc/#/guide/ccgateway",
    sortOrder: 40,
  },
  {
    id: "default-tmdapi",
    title: "TMD API 图文教程",
    platform: "tmdapi",
    model: "",
    summary: "TMD API 平台图文使用教程。",
    externalUrl: "https://run.xuegaogx.cc/#/guide/tmdapi",
    sortOrder: 50,
  },
  {
    id: "default-p8088",
    title: "8088 图文教程",
    platform: "p8088",
    model: "",
    summary: "8088 平台图文使用教程。",
    externalUrl: "https://run.xuegaogx.cc/#/guide/p8088",
    sortOrder: 60,
  },
  {
    id: "default-nono-gcp300",
    title: "Nono · GCP300 图文教程",
    platform: "nono",
    model: "GCP300",
    summary: "Nono 平台 GCP300 图文使用教程。",
    externalUrl: "https://run.xuegaogx.cc/#/guide/nono?model=GCP300",
    sortOrder: 70,
  },
  {
    id: "default-hotkey",
    title: "Hotkey 图文教程",
    platform: "hotkey",
    model: "",
    summary: "Hotkey 平台图文使用教程。",
    externalUrl: "https://run.xuegaogx.cc/#/guide/hotkey",
    sortOrder: 80,
  },
];

export function isSafeHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isSafeGuideImageUrl(value: string): boolean {
  if (value.startsWith("/")) return !value.startsWith("//") && !/[\r\n]/.test(value);
  return isSafeHttpUrl(value);
}

export interface ValidatedGuide {
  id?: string;
  version?: number;
  title: string;
  platform: string;
  model: string;
  summary: string;
  content: string;
  mode: GuideMode;
  externalUrl: string;
  stationId: string | null;
  publicationStatus: GuidePublicationStatus;
  sortOrder: number;
  steps: Array<{ title: string; body: string; imageUrl: string; sortOrder: number }>;
}

function text(value: unknown, max: number, label: string): string {
  if (value == null) return "";
  if (typeof value !== "string") throw new DataValidationError(`${label}格式不正确。`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new DataValidationError(`${label}不能超过 ${max} 个字符。`);
  return trimmed;
}

export function validateGuideInput(input: GuideInput): ValidatedGuide {
  const title = text(input.title, 160, "教程标题");
  if (!title) throw new DataValidationError("请填写教程标题。");
  const platform = text(input.platform, 64, "平台标识").toLowerCase();
  if (platform && !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(platform)) {
    throw new DataValidationError("平台标识只能包含小写字母、数字、连字符和下划线。");
  }
  const model = text(input.model, 64, "模型名称");
  const summary = text(input.summary, 500, "教程简介");
  const content = text(input.content, 20000, "教程正文");
  if (input.mode !== "native" && input.mode !== "link") throw new DataValidationError("教程类型不正确。");
  if (input.publicationStatus !== "draft" && input.publicationStatus !== "published") {
    throw new DataValidationError("发布状态不正确。");
  }
  const externalUrl = text(input.externalUrl, 1024, "外部链接");
  if (input.mode === "link" && !externalUrl) throw new DataValidationError("外链教程需要填写外部教程链接。");
  if (externalUrl && !isSafeHttpUrl(externalUrl)) {
    throw new DataValidationError("教程链接必须是有效的 http 或 https 地址。");
  }
  const rawSteps = input.steps ?? [];
  if (!Array.isArray(rawSteps)) throw new DataValidationError("教程步骤格式不正确。");
  if (rawSteps.length > 60) throw new DataValidationError("教程步骤不能超过 60 个。");
  const steps = rawSteps.map((step, index) => {
    const stepTitle = text(step?.title, 200, `第 ${index + 1} 步标题`);
    const body = text(step?.body, 5000, `第 ${index + 1} 步正文`);
    const imageUrl = text(step?.imageUrl, 1024, `第 ${index + 1} 步图片地址`);
    if (imageUrl && !isSafeGuideImageUrl(imageUrl)) {
      throw new DataValidationError(`第 ${index + 1} 步图片地址必须是有效的 http/https 地址或以 / 开头的站内路径。`);
    }
    if (!stepTitle && !body && !imageUrl) return null;
    if (!body && !imageUrl) throw new DataValidationError(`第 ${index + 1} 步缺少正文或图片，请补充正文或图片。`);
    return { title: stepTitle, body, imageUrl, sortOrder: index };
  }).filter((step): step is NonNullable<typeof step> => step !== null);
  if (input.mode === "native" && steps.length === 0) throw new DataValidationError("图文教程至少需要填写一个步骤，请填写第 1 步的正文或图片。");
  const stationId = text(input.stationId, 128, "绑定号台") || null;
  const sortOrder = input.sortOrder == null ? 0 : Number(input.sortOrder);
  if (!Number.isFinite(sortOrder) || Math.abs(sortOrder) > 1_000_000) throw new DataValidationError("排序值不正确。");
  return {
    id: input.id ? text(input.id, 128, "教程编号") : undefined,
    version: input.version,
    title,
    platform,
    model,
    summary,
    content,
    mode: input.mode,
    externalUrl,
    stationId,
    publicationStatus: input.publicationStatus,
    sortOrder: Math.trunc(sortOrder),
    steps,
  };
}

interface GuideRow {
  id: string;
  title: string;
  platform: string;
  model: string;
  summary: string;
  content: string;
  mode: string;
  external_url: string;
  station_id: string | null;
  station_name?: string | null;
  publication_status: string;
  sort_order: number | string;
  version: number | string;
  created_at: string;
  updated_at: string;
  step_count?: number | string;
}

interface StepRow {
  id: string;
  guide_id: string;
  title: string;
  body: string;
  image_url: string;
  sort_order: number | string;
}

function mapStep(row: StepRow): GuideStep {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    imageUrl: row.image_url,
    sortOrder: Number(row.sort_order),
  };
}

function mapGuide(row: GuideRow, steps: GuideStep[] = []): Guide {
  return {
    id: row.id,
    title: row.title,
    platform: row.platform,
    model: row.model,
    summary: row.summary,
    content: row.content,
    mode: row.mode === "link" ? "link" : "native",
    externalUrl: row.external_url,
    stationId: row.station_id ?? null,
    stationName: row.station_name ?? null,
    publicationStatus: row.publication_status === "published" ? "published" : "draft",
    sortOrder: Number(row.sort_order),
    version: Number(row.version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    steps,
  };
}

async function readSteps(guideIds: string[]): Promise<Map<string, GuideStep[]>> {
  const map = new Map<string, GuideStep[]>();
  if (!guideIds.length) return map;
  const placeholders = guideIds.map(() => "?").join(", ");
  const rows = await getDatabase().prepare(`
    SELECT id, guide_id, title, body, image_url, sort_order
    FROM station_guide_steps WHERE guide_id IN (${placeholders})
    ORDER BY sort_order ASC, created_at ASC, id ASC
  `).all<StepRow>(...guideIds);
  for (const row of rows) {
    const list = map.get(row.guide_id) ?? [];
    list.push(mapStep(row));
    map.set(row.guide_id, list);
  }
  return map;
}

const PUBLIC_FILTER = `
  g.publication_status = 'published'
  AND (g.station_id IS NULL OR s.publication_status = 'published')
`;

export async function getPublicGuides(): Promise<Guide[]> {
  const rows = await getDatabase().prepare(`
    SELECT g.*, s.name AS station_name
    FROM station_guides g LEFT JOIN stations s ON s.id = g.station_id
    WHERE ${PUBLIC_FILTER}
    ORDER BY g.sort_order ASC, g.created_at ASC, g.id ASC
  `).all<GuideRow>();
  const steps = await readSteps(rows.map(row => row.id));
  return rows.map(row => mapGuide(row, steps.get(row.id) ?? []));
}

export async function getPublicGuide(id: string): Promise<Guide | null> {
  if (typeof id !== "string" || !id) return null;
  const row = await getDatabase().prepare(`
    SELECT g.*, s.name AS station_name
    FROM station_guides g LEFT JOIN stations s ON s.id = g.station_id
    WHERE g.id = ? AND ${PUBLIC_FILTER}
  `).get<GuideRow>(id);
  if (!row) return null;
  const steps = await readSteps([row.id]);
  return mapGuide(row, steps.get(row.id) ?? []);
}

export async function getPublicGuidesForStation(stationId: string): Promise<Guide[]> {
  if (typeof stationId !== "string" || !stationId) return [];
  const rows = await getDatabase().prepare(`
    SELECT g.*, s.name AS station_name
    FROM station_guides g JOIN stations s ON s.id = g.station_id
    WHERE g.station_id = ? AND g.publication_status = 'published' AND s.publication_status = 'published'
    ORDER BY g.sort_order ASC, g.created_at ASC, g.id ASC
  `).all<GuideRow>(stationId);
  const steps = await readSteps(rows.map(row => row.id));
  return rows.map(row => mapGuide(row, steps.get(row.id) ?? []));
}

export async function getAdminGuides(): Promise<Guide[]> {
  const rows = await getDatabase().prepare(`
    SELECT g.*, s.name AS station_name,
      (SELECT COUNT(*) FROM station_guide_steps st WHERE st.guide_id = g.id) AS step_count
    FROM station_guides g LEFT JOIN stations s ON s.id = g.station_id
    ORDER BY g.sort_order ASC, g.created_at ASC, g.id ASC
  `).all<GuideRow>();
  const steps = await readSteps(rows.map(row => row.id));
  return rows.map(row => mapGuide(row, steps.get(row.id) ?? []));
}

export async function getAdminGuide(id: string): Promise<Guide | null> {
  if (typeof id !== "string" || !id) return null;
  const row = await getDatabase().prepare(`
    SELECT g.*, s.name AS station_name
    FROM station_guides g LEFT JOIN stations s ON s.id = g.station_id
    WHERE g.id = ?
  `).get<GuideRow>(id);
  if (!row) return null;
  const steps = await readSteps([row.id]);
  return mapGuide(row, steps.get(row.id) ?? []);
}

export async function saveGuide(input: GuideInput, actor: string): Promise<Guide> {
  const value = validateGuideInput(input);
  const db = getDatabase();
  const now = new Date().toISOString();
  return db.transaction(async () => {
    if (value.stationId) {
      const station = await db.prepare(`SELECT id FROM stations WHERE id = ?`).get(value.stationId);
      if (!station) throw new DataValidationError("找不到要绑定的号台。");
    }
    let id = value.id;
    if (id) {
      const current = await db.prepare(`SELECT id, version FROM station_guides WHERE id = ? FOR UPDATE`).get<{ id: string; version: number | string }>(id);
      if (!current) throw new DataValidationError("找不到这条教程记录。");
      if (value.version != null && Number(current.version) !== Number(value.version)) throw new VersionConflictError();
      const result = await db.prepare(`
        UPDATE station_guides SET title = ?, platform = ?, model = ?, summary = ?, content = ?,
          mode = ?, external_url = ?, station_id = ?, publication_status = ?, sort_order = ?,
          version = version + 1, updated_at = ?
        WHERE id = ? AND version = ?
      `).run(value.title, value.platform, value.model, value.summary, value.content,
        value.mode, value.externalUrl, value.stationId, value.publicationStatus, value.sortOrder,
        now, id, Number(current.version));
      if (result.changes !== 1) throw new VersionConflictError();
    } else {
      id = `guide-${randomUUID()}`;
      await db.prepare(`
        INSERT INTO station_guides (id, title, platform, model, summary, content, mode, external_url,
          station_id, publication_status, sort_order, version, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(id, value.title, value.platform, value.model, value.summary, value.content,
        value.mode, value.externalUrl, value.stationId, value.publicationStatus, value.sortOrder, now, now);
    }
    await db.prepare(`DELETE FROM station_guide_steps WHERE guide_id = ?`).run(id);
    for (const step of value.steps) {
      await db.prepare(`
        INSERT INTO station_guide_steps (id, guide_id, title, body, image_url, sort_order, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(`step-${randomUUID()}`, id, step.title, step.body, step.imageUrl, step.sortOrder, now, now);
    }
    const saved = await getAdminGuide(id);
    if (!saved) throw new DataValidationError("教程保存失败。");
    void actor;
    return saved;
  });
}

export async function deleteGuide(id: string): Promise<void> {
  if (typeof id !== "string" || !id) throw new DataValidationError("找不到这条教程记录。");
  const result = await getDatabase().prepare(`DELETE FROM station_guides WHERE id = ?`).run(id);
  if (result.changes !== 1) throw new DataValidationError("找不到这条教程记录。");
}

export async function bindGuideStation(id: string, stationId: string | null, version?: number): Promise<Guide> {
  if (typeof id !== "string" || !id) throw new DataValidationError("找不到这条教程记录。");
  const db = getDatabase();
  const target = stationId?.trim() || null;
  const now = new Date().toISOString();
  return db.transaction(async () => {
    if (target) {
      const station = await db.prepare(`SELECT id FROM stations WHERE id = ?`).get(target);
      if (!station) throw new DataValidationError("找不到要绑定的号台。");
    }
    const current = await db.prepare(`SELECT id, version FROM station_guides WHERE id = ? FOR UPDATE`).get<{ id: string; version: number | string }>(id);
    if (!current) throw new DataValidationError("找不到这条教程记录。");
    if (version != null && Number(current.version) !== Number(version)) throw new VersionConflictError();
    const result = await db.prepare(`
      UPDATE station_guides SET station_id = ?, version = version + 1, updated_at = ?
      WHERE id = ? AND version = ?
    `).run(target, now, id, Number(current.version));
    if (result.changes !== 1) throw new VersionConflictError();
    const saved = await getAdminGuide(id);
    if (!saved) throw new DataValidationError("教程保存失败。");
    return saved;
  });
}

export async function importDefaultGuides(): Promise<number> {
  const db = getDatabase();
  const now = new Date().toISOString();
  return db.transaction(async () => {
    let created = 0;
    for (const guide of DEFAULT_GUIDES) {
      const result = await db.prepare(`
        INSERT INTO station_guides (id, title, platform, model, summary, content, mode, external_url,
          station_id, publication_status, sort_order, version, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, '', 'link', ?, NULL, 'published', ?, 1, ?, ?)
        ON DUPLICATE KEY UPDATE id = id
      `).run(guide.id, guide.title, guide.platform, guide.model, guide.summary, guide.externalUrl, guide.sortOrder, now, now);
      if (result.changes === 1) created += 1;
    }
    return created;
  });
}

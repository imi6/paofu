import "server-only";

import { getDatabase } from "./mysql";
import {
  partnerContactMethods,
  partnerTracks,
  type PartnerContactMethod,
  type PartnerTrack,
} from "./partner-application-options";

export { partnerContactMethods, partnerTracks, type PartnerContactMethod, type PartnerTrack };

export interface PartnerApplicationInput {
  teamName: string;
  contactMethod: string;
  contactAccount: string;
  tracks: string[];
  details: string;
}

export interface PartnerApplication {
  id: number;
  teamName: string;
  contactMethod: PartnerContactMethod;
  contactAccount: string;
  tracks: PartnerTrack[];
  details: string;
  createdAt: string;
}

export class PartnerApplicationError extends Error {
  readonly zh: string;
  readonly en: string;
  constructor(zh: string, en: string) {
    super(zh);
    this.name = "PartnerApplicationError";
    this.zh = zh;
    this.en = en;
  }
}

const contactMethodIds = new Set<string>(partnerContactMethods.map(item => item.id));
const trackIds = new Set<string>(partnerTracks.map(item => item.id));

function cleanField(value: unknown, zhLabel: string, enLabel: string, maxLength: number, multiline = false): string {
  if (typeof value !== "string") throw new PartnerApplicationError(`请填写${zhLabel}。`, `Enter ${enLabel}.`);
  const normalized = value.replace(/\r\n?/g, "\n").trim();
  const cleaned = multiline
    ? normalized.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    : normalized.replace(/[\u0000-\u001f\u007f]/g, " ");
  if (!cleaned) throw new PartnerApplicationError(`请填写${zhLabel}。`, `Enter ${enLabel}.`);
  if (cleaned.includes("<")) {
    throw new PartnerApplicationError(`${zhLabel}不能包含 < 字符。`, `${enLabel} must not contain the < character.`);
  }
  if (cleaned.length > maxLength) {
    throw new PartnerApplicationError(`${zhLabel}不能超过 ${maxLength} 个字符。`, `${enLabel} must be at most ${maxLength} characters.`);
  }
  return cleaned;
}

export function validatePartnerApplication(input: PartnerApplicationInput) {
  const teamName = cleanField(input.teamName, "称呼或团队名", "your name or team", 80);
  if (typeof input.contactMethod !== "string" || !contactMethodIds.has(input.contactMethod)) {
    throw new PartnerApplicationError("请选择联系方式。", "Choose a contact method.");
  }
  const contactAccount = cleanField(input.contactAccount, "联系账号", "a contact account", 120);
  if (!Array.isArray(input.tracks) || input.tracks.length === 0) {
    throw new PartnerApplicationError("请至少选择一个主营赛道。", "Select at least one track.");
  }
  const tracks = [...new Set(input.tracks)];
  if (tracks.some(track => typeof track !== "string" || !trackIds.has(track))) {
    throw new PartnerApplicationError("主营赛道无效，请重新选择。", "Invalid track. Choose again.");
  }
  const details = cleanField(input.details, "台子信息", "platform details", 2000, true);
  return {
    teamName,
    contactMethod: input.contactMethod as PartnerContactMethod,
    contactAccount,
    tracks: tracks as PartnerTrack[],
    details,
  };
}

export async function createPartnerApplication(input: PartnerApplicationInput): Promise<PartnerApplication> {
  const value = validatePartnerApplication(input);
  const createdAt = new Date().toISOString();
  const result = await getDatabase().prepare(`INSERT INTO partner_applications
    (team_name, contact_method, contact_account, tracks, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`)
    .run(value.teamName, value.contactMethod, value.contactAccount, value.tracks.join(","), value.details, createdAt);
  return { id: Number(result.lastInsertRowid), ...value, createdAt };
}

export async function listPartnerApplications(limit = 200): Promise<PartnerApplication[]> {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(500, Math.trunc(limit))) : 200;
  const rows = await getDatabase().prepare(`SELECT id, team_name AS teamName, contact_method AS contactMethod,
    contact_account AS contactAccount, tracks, details, created_at AS createdAt
    FROM partner_applications ORDER BY created_at DESC, id DESC LIMIT ?`).all<{
      id: number | string;
      teamName: string;
      contactMethod: string;
      contactAccount: string;
      tracks: string;
      details: string;
      createdAt: string;
    }>(safeLimit);
  return rows.map(row => ({
    id: Number(row.id),
    teamName: row.teamName,
    contactMethod: row.contactMethod as PartnerContactMethod,
    contactAccount: row.contactAccount,
    tracks: row.tracks.split(",").filter((track): track is PartnerTrack => trackIds.has(track)),
    details: row.details,
    createdAt: row.createdAt,
  }));
}

function parseApplicationIds(values: unknown[]): number[] {
  const ids = new Set<number>();
  for (const value of values) {
    const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
    if (!/^[1-9]\d{0,15}$/.test(text)) continue;
    const id = Number(text);
    if (!Number.isSafeInteger(id)) continue;
    ids.add(id);
    if (ids.size >= 500) break;
  }
  return [...ids];
}

/** Admin single/batch delete. Returns the number of removed rows. */
export async function deletePartnerApplications(ids: unknown[]): Promise<number> {
  const parsed = parseApplicationIds(ids);
  if (!parsed.length) return 0;
  const marks = parsed.map(() => "?").join(", ");
  const result = await getDatabase().prepare(`DELETE FROM partner_applications WHERE id IN (${marks})`)
    .run(...parsed);
  return result.changes;
}

/** Admin cleanup for obvious probe/test rows: SEC-TEST-*, ArtexProbe-* or any field containing "<". */
export async function deletePartnerTestApplications(): Promise<number> {
  const result = await getDatabase().prepare(`DELETE FROM partner_applications
    WHERE team_name LIKE 'SEC-TEST-%' OR team_name LIKE 'ArtexProbe-%'
      OR team_name LIKE '%<%' OR contact_account LIKE '%<%' OR details LIKE '%<%'`).run();
  return result.changes;
}

export function partnerContactMethodLabel(method: string, english: boolean): string {
  const found = partnerContactMethods.find(item => item.id === method);
  return found ? (english ? found.en : found.zh) : method;
}

export function partnerTrackLabel(track: string, english: boolean): string {
  const found = partnerTracks.find(item => item.id === track);
  return found ? (english ? found.en : found.zh) : track;
}

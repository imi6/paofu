import "server-only";

import { DataValidationError } from "./db";
import { getDatabase } from "./mysql";

export const SYNC_INTERVAL_MIN_MINUTES = 1;
export const SYNC_INTERVAL_MAX_MINUTES = 1440;

const defaultSeconds: Record<string, number> = {
  apihub: 300,
  bykey: 300,
  "119": 300,
  g1: 300,
  kangaroo: 300,
  supper: 300,
  tmd: 300,
  nonoapi: 300,
  hotkey: 1200,
  oai: 1200,
  "8088": 1200,
  xlink: 1200,
  lk999: 1200,
  "hotkey-accounts": 1200,
};

export function defaultSyncIntervalSeconds(provider: string): number {
  return defaultSeconds[provider] ?? 300;
}

/** Saved per-provider overrides in seconds; providers without an override are absent. */
export async function readSupplierSyncIntervals(): Promise<Record<string, number>> {
  const rows = await getDatabase().prepare(
    "SELECT provider, interval_seconds AS seconds FROM supplier_sync_intervals",
  ).all<{ provider: string; seconds: number | string }>();
  const result: Record<string, number> = {};
  for (const row of rows) {
    const seconds = Number(row.seconds);
    if (Number.isInteger(seconds) && seconds >= 60 && seconds <= 86_400) result[row.provider] = seconds;
  }
  return result;
}

export async function getSupplierSyncIntervalSeconds(provider: string): Promise<number> {
  const row = await getDatabase().prepare(
    "SELECT interval_seconds AS seconds FROM supplier_sync_intervals WHERE provider = ?",
  ).get<{ seconds: number | string }>(provider);
  const seconds = Number(row?.seconds);
  return Number.isInteger(seconds) && seconds >= 60 && seconds <= 86_400 ? seconds : defaultSyncIntervalSeconds(provider);
}

export async function getSupplierSyncIntervalMs(provider: string): Promise<number> {
  return (await getSupplierSyncIntervalSeconds(provider)) * 1000;
}

/** Saves intervals for the given providers. Input values are minutes as strings. */
export async function saveSupplierSyncIntervals(input: Record<string, string>, actor = "管理员"): Promise<void> {
  const entries: Array<[string, number]> = [];
  for (const [provider, raw] of Object.entries(input)) {
    if (!/^[a-z0-9-]{1,32}$/.test(provider)) throw new DataValidationError("供应商标识无效。");
    const text = raw.trim();
    if (text === "") continue;
    if (!/^\d{1,4}$/.test(text)) throw new DataValidationError("同步间隔必须是 1–1440 的整数分钟。");
    const minutes = Number(text);
    if (minutes < SYNC_INTERVAL_MIN_MINUTES || minutes > SYNC_INTERVAL_MAX_MINUTES) {
      throw new DataValidationError("同步间隔必须是 1–1440 的整数分钟。");
    }
    entries.push([provider, minutes * 60]);
  }
  if (!entries.length) return;
  const who = actor.trim().slice(0, 128) || "管理员";
  const now = new Date().toISOString();
  const db = getDatabase();
  await db.transaction(async () => {
    for (const [provider, seconds] of entries) {
      await db.prepare(`
        INSERT INTO supplier_sync_intervals (provider, interval_seconds, updated_at, updated_by)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE interval_seconds = VALUES(interval_seconds),
          updated_at = VALUES(updated_at), updated_by = VALUES(updated_by)
      `).run(provider, seconds, now, who);
    }
  });
}

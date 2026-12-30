import "server-only";

import { beijingDateKey } from "./member-summary";
import { getDatabase } from "./mysql";

export const DEFAULT_WITHDRAWAL_DAILY_LIMIT = 1;
export const MAX_WITHDRAWAL_DAILY_LIMIT = 99;

export class WithdrawalDailyLimitError extends Error {
  readonly limit: number;
  constructor(limit: number) {
    super("withdrawal daily limit reached");
    this.name = "WithdrawalDailyLimitError";
    this.limit = limit;
  }
}

export function normalizeWithdrawalDailyLimit(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_WITHDRAWAL_DAILY_LIMIT) {
    return DEFAULT_WITHDRAWAL_DAILY_LIMIT;
  }
  return parsed;
}

/** Natural-day bounds in Beijing time (00:00–23:59:59.999, UTC+8), as ISO strings matching created_at. */
export function beijingDayBounds(now: Date = new Date()): { start: string; end: string } {
  const today = beijingDateKey(now);
  const tomorrow = beijingDateKey(now, 1);
  return {
    start: new Date(`${today}T00:00:00.000+08:00`).toISOString(),
    end: new Date(`${tomorrow}T00:00:00.000+08:00`).toISOString(),
  };
}

export async function getWithdrawalDailyLimit(): Promise<number> {
  const row = await getDatabase().prepare(
    "SELECT daily_limit AS dailyLimit FROM withdrawal_daily_settings WHERE id=1",
  ).get<{ dailyLimit: number | string }>();
  if (!row) return DEFAULT_WITHDRAWAL_DAILY_LIMIT;
  return normalizeWithdrawalDailyLimit(Number(row.dailyLimit));
}

export async function saveWithdrawalDailyLimit(value: unknown): Promise<number> {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_WITHDRAWAL_DAILY_LIMIT) {
    throw new RangeError("提现次数限制必须是 1–99 的整数。");
  }
  await getDatabase().prepare(`INSERT INTO withdrawal_daily_settings (id, daily_limit, updated_at)
    VALUES (1, ?, ?)
    ON DUPLICATE KEY UPDATE daily_limit=VALUES(daily_limit), updated_at=VALUES(updated_at)`)
    .run(parsed, new Date().toISOString());
  return parsed;
}

/** Per-station override from station_withdrawal_settings; null means use the global default. */
export async function getStationWithdrawalDailyLimit(stationId: string): Promise<number | null> {
  const row = await getDatabase().prepare(
    "SELECT daily_limit AS dailyLimit FROM station_withdrawal_settings WHERE station_id=?",
  ).get<{ dailyLimit: number | string | null }>(stationId);
  if (!row || row.dailyLimit === null || row.dailyLimit === undefined) return null;
  return normalizeWithdrawalDailyLimit(Number(row.dailyLimit));
}

/** Resolves the effective daily limit for one station (station override, else global default). */
export async function resolveStationWithdrawalDailyLimit(stationId: string): Promise<number> {
  const stationLimit = await getStationWithdrawalDailyLimit(stationId);
  return stationLimit ?? getWithdrawalDailyLimit();
}

export async function countMemberWithdrawalsToday(
  memberId: string,
  stationId: string,
  now: Date = new Date(),
): Promise<number> {
  const { start, end } = beijingDayBounds(now);
  const row = await getDatabase().prepare(`SELECT COUNT(*) AS total FROM member_withdrawal_requests
    WHERE member_id=? AND station_id=? AND created_at>=? AND created_at<?`)
    .get<{ total: number | string }>(memberId, stationId, start, end);
  return Number(row?.total ?? 0);
}

export type WithdrawalQuota = { limit: number; used: number; remaining: number };

export async function getMemberWithdrawalQuota(
  memberId: string,
  stationId: string,
  now: Date = new Date(),
): Promise<WithdrawalQuota> {
  const [limit, used] = await Promise.all([
    resolveStationWithdrawalDailyLimit(stationId),
    countMemberWithdrawalsToday(memberId, stationId, now),
  ]);
  return { limit, used, remaining: Math.max(0, limit - used) };
}

/** Per-station quotas for every station the member can withdraw from. */
export async function getMemberWithdrawalQuotas(
  memberId: string,
  stationIds: readonly string[],
  now: Date = new Date(),
): Promise<Record<string, WithdrawalQuota>> {
  if (!stationIds.length) return {};
  const db = getDatabase();
  const { start, end } = beijingDayBounds(now);
  const [globalLimit, settingRows, countRows] = await Promise.all([
    getWithdrawalDailyLimit(),
    db.prepare("SELECT station_id AS stationId, daily_limit AS dailyLimit FROM station_withdrawal_settings")
      .all<{ stationId: string; dailyLimit: number | string | null }>(),
    db.prepare(`SELECT station_id AS stationId, COUNT(*) AS total FROM member_withdrawal_requests
      WHERE member_id=? AND created_at>=? AND created_at<? GROUP BY station_id`)
      .all<{ stationId: string; total: number | string }>(memberId, start, end),
  ]);
  const stationLimits = new Map(settingRows.map(row => [row.stationId, row.dailyLimit]));
  const usedByStation = new Map(countRows.map(row => [row.stationId, Number(row.total)]));
  const quotas: Record<string, WithdrawalQuota> = {};
  for (const stationId of stationIds) {
    const rawLimit = stationLimits.get(stationId);
    const limit = rawLimit === null || rawLimit === undefined
      ? globalLimit : normalizeWithdrawalDailyLimit(Number(rawLimit));
    const used = usedByStation.get(stationId) ?? 0;
    quotas[stationId] = { limit, used, remaining: Math.max(0, limit - used) };
  }
  return quotas;
}

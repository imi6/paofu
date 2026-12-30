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

export async function countMemberWithdrawalsToday(memberId: string, now: Date = new Date()): Promise<number> {
  const { start, end } = beijingDayBounds(now);
  const row = await getDatabase().prepare(`SELECT COUNT(*) AS total FROM member_withdrawal_requests
    WHERE member_id=? AND created_at>=? AND created_at<?`).get<{ total: number | string }>(memberId, start, end);
  return Number(row?.total ?? 0);
}

export async function getMemberWithdrawalQuota(memberId: string, now: Date = new Date()): Promise<{
  limit: number;
  used: number;
  remaining: number;
}> {
  const [limit, used] = await Promise.all([
    getWithdrawalDailyLimit(),
    countMemberWithdrawalsToday(memberId, now),
  ]);
  return { limit, used, remaining: Math.max(0, limit - used) };
}

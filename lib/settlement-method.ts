import "server-only";
import { DataValidationError } from "./db";
import { getDatabase } from "./mysql";
import { normalizeSettlementMethod, type SettlementMethod } from "./market-admin";

export type { SettlementMethod };

/** A member's choice stays valid for 7 days, after which they must choose again. */
export const SETTLEMENT_METHOD_TTL_DAYS = 7;
const TTL_MS = SETTLEMENT_METHOD_TTL_DAYS * 24 * 60 * 60 * 1000;

function activeChoice(method: unknown, updatedAt: unknown, now = Date.now()): { method: SettlementMethod; expiresAt: string } | null {
  const normalized = normalizeSettlementMethod(method);
  const chosenAt = typeof updatedAt === "string" ? Date.parse(updatedAt) : NaN;
  if (!normalized || !Number.isFinite(chosenAt)) return null;
  const expiresAt = chosenAt + TTL_MS;
  if (expiresAt <= now) return null;
  return { method: normalized, expiresAt: new Date(expiresAt).toISOString() };
}

export async function getMemberSettlementMethodState(memberId: string): Promise<{ method: SettlementMethod | null; expiresAt: string | null }> {
  const row = await getDatabase().prepare(
    "SELECT method, updated_at AS updatedAt FROM member_settlement_methods WHERE member_id = ?",
  ).get<{ method: string; updatedAt: string }>(memberId);
  const active = activeChoice(row?.method, row?.updatedAt);
  return active ?? { method: null, expiresAt: null };
}

/** Returns null when the member has not chosen or the 7-day choice has expired. */
export async function getMemberSettlementMethod(memberId: string): Promise<SettlementMethod | null> {
  return (await getMemberSettlementMethodState(memberId)).method;
}

export async function getMemberSettlementMethods(memberIds: readonly string[]): Promise<Map<string, SettlementMethod>> {
  const ids = [...new Set(memberIds)];
  const result = new Map<string, SettlementMethod>();
  if (!ids.length) return result;
  const rows = await getDatabase().prepare(
    `SELECT member_id AS memberId, method, updated_at AS updatedAt FROM member_settlement_methods WHERE member_id IN (${ids.map(() => "?").join(",")})`,
  ).all<{ memberId: string; method: string; updatedAt: string }>(...ids);
  for (const row of rows) {
    const active = activeChoice(row.method, row.updatedAt);
    if (active) result.set(row.memberId, active.method);
  }
  return result;
}

export async function setMemberSettlementMethod(memberId: string, value: unknown): Promise<SettlementMethod> {
  const method = normalizeSettlementMethod(value);
  if (!memberId || !method) throw new DataValidationError("结算方式无效。");
  const db = getDatabase();
  await db.transaction(async () => {
    const row = await db.prepare(
      "SELECT method, updated_at AS updatedAt FROM member_settlement_methods WHERE member_id = ? FOR UPDATE",
    ).get<{ method: string; updatedAt: string }>(memberId);
    if (activeChoice(row?.method, row?.updatedAt)) {
      throw new DataValidationError("结算方式选择后 7 天内不可修改，到期后可重新选择。");
    }
    await db.prepare(`
      INSERT INTO member_settlement_methods (member_id, method, updated_at)
      VALUES (?, ?, ?)
      ON DUPLICATE KEY UPDATE method = VALUES(method), updated_at = VALUES(updated_at)
    `).run(memberId, method, new Date().toISOString());
  });
  return method;
}

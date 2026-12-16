import "server-only";

import { randomUUID } from "node:crypto";
import { DataValidationError } from "./db";
import { getDatabase } from "./mysql";
import { claimOpeningSeat } from "./inventory";
import { queueTelegramNotification } from "@/lib/telegram-notifications";

export type Opening = {
  id: string;
  memberId: string;
  stationId: string;
  stationName: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  reviewedAt: string | null;
};

const fields = `id, member_id AS memberId, station_id AS stationId, station_name AS stationName,
  status, created_at AS createdAt, reviewed_at AS reviewedAt`;

function validateId(id: string) {
  if (typeof id !== "string" || !id || id.length > 128 || /[\s\0]/.test(id)) {
    throw new DataValidationError("无效的编号。");
  }
}

// Lock both forms of Telegram identity until submission or approval has committed.
async function lockApplicant(memberId: string) {
  const applicant = await getDatabase().prepare(`
    SELECT COALESCE(m.telegram_id, l.telegram_id) AS telegramId
    FROM members m LEFT JOIN member_telegram_links l ON l.member_id = m.id
    WHERE m.id = ? FOR UPDATE
  `).get<{ telegramId: string | null }>(memberId);
  if (!applicant?.telegramId) throw new DataValidationError("请先通过 Telegram 确认会员身份。");
}

/** memberId comes from the confirmed Telegram member, never callback data. */
export async function submitOpening(memberId: string, stationId: string): Promise<Opening> {
  validateId(memberId);
  validateId(stationId);
  const db = getDatabase();
  return await db.transaction(async () => {
    await lockApplicant(memberId);
    // All changes to stock take this parent lock first. An application checks
    // availability under the lock but neither consumes nor reserves a seat.
    const station = await db.prepare(`
      SELECT name FROM stations WHERE id = ? AND publication_status = 'published' FOR UPDATE
    `).get<{ name: string }>(stationId);
    const existing = await db.prepare(`
      SELECT id FROM inventory_seats WHERE member_id = ? AND claimed_station_id = ?
    `).get(memberId, stationId);
    if (existing) throw new DataValidationError("该会员已领取此号台的席位。");
    if (!station || !await db.prepare(`
      SELECT 1 FROM station_inventory i WHERE i.station_id = ? AND i.mode = 'open'
        AND EXISTS (SELECT 1 FROM inventory_seats WHERE available_station_id = i.station_id)
    `).get(stationId)) {
      throw new DataValidationError("该线路暂不可申请，请重新选择。");
    }
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    try {
      await db.prepare(`
        INSERT INTO opening_requests (id, member_id, station_id, station_name, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, memberId, stationId, station.name, createdAt);
    } catch (error) {
      if ((error as { code?: string }).code !== "ER_DUP_ENTRY") throw error;
      throw new DataValidationError("已提交此号台的开户申请，请勿重复申请。");
    }
    return { id, memberId, stationId, stationName: station.name, status: "pending", createdAt, reviewedAt: null };
  });
}

export async function getOpenings(memberId: string): Promise<Opening[]> {
  validateId(memberId);
  return await getDatabase().prepare(`
    SELECT ${fields} FROM opening_requests WHERE member_id = ? ORDER BY created_at DESC, seq DESC
  `).all<Opening>(memberId);
}

export async function reviewOpening(id: string, approve: boolean): Promise<void> {
  validateId(id);
  if (typeof approve !== "boolean") throw new DataValidationError("审核操作无效。");
  const db = getDatabase();
  await db.transaction(async () => {
    // Read the identity first so submission and approval both lock the applicant
    // before the active-request key. Recheck all three IDs in the locking write.
    const opening = await db.prepare(`
      SELECT member_id AS memberId, station_id AS stationId
      FROM opening_requests WHERE id = ? AND status = 'pending'
    `).get<Pick<Opening, "memberId" | "stationId">>(id);
    if (!opening) throw new DataValidationError("申请不存在或已审核。");
    const { memberId, stationId } = opening;
    if (approve) await lockApplicant(memberId);
    const decision = await db.prepare(`
      UPDATE opening_requests SET status = ?, reviewed_at = ?
      WHERE id = ? AND status = 'pending' AND member_id = ? AND station_id = ?
    `).run(approve ? "approved" : "rejected", new Date().toISOString(), id, memberId, stationId);
    if (decision.changes !== 1) throw new DataValidationError("申请不存在或已审核。");
    if (approve) await claimOpeningSeat(memberId, stationId);
    await queueTelegramNotification(memberId, approve ? "opening-approved" : "opening-rejected", id);
  });
}

export async function getAdminOpenings(page: number, status: Opening["status"] | "all") {
  const size = 50;
  const offset = (page - 1) * size;
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(offset)) {
    throw new DataValidationError("页码无效。");
  }
  const filter = status === "all" ? "" : "WHERE status = ?";
  const rows = await getDatabase().prepare(`
    SELECT ${fields} FROM opening_requests ${filter} ORDER BY created_at DESC, seq DESC LIMIT ? OFFSET ?
  `).all<Opening>(...(status === "all" ? [] : [status]), String(size + 1), String(offset));
  return { records: rows.slice(0, size), hasMore: rows.length > size };
}

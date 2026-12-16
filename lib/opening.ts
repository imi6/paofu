import "server-only";

import { randomUUID } from "node:crypto";
import { DataValidationError, getDatabase } from "./db";
import { claimSeat, getAssignments } from "./inventory";
import { memberById } from "./members";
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
let initialized: ReturnType<typeof getDatabase> | undefined;

function openingDatabase() {
  const db = getDatabase();
  if (initialized === db) return db;
  // Keep the original platform name even after edits or deletion. Requests do not reserve seats.
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS opening_requests (
        id TEXT NOT NULL PRIMARY KEY,
        member_id TEXT NOT NULL,
        station_id TEXT NOT NULL,
        station_name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        created_at TEXT NOT NULL,
        reviewed_at TEXT,
        CHECK ((status = 'pending') = (reviewed_at IS NULL))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_opening_active
        ON opening_requests(member_id, station_id) WHERE status <> 'rejected';
      CREATE INDEX IF NOT EXISTS idx_opening_member ON opening_requests(member_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_opening_status ON opening_requests(status, created_at);
      CREATE INDEX IF NOT EXISTS idx_opening_created ON opening_requests(created_at);
    `);
  }).immediate();
  if (!db.inTransaction) initialized = db;
  return db;
}

function validateId(id: string) {
  if (typeof id !== "string" || !id || id.length > 128 || /[\s\0]/.test(id)) {
    throw new DataValidationError("无效的编号。");
  }
}

function checkApplicant(memberId: string, stationId: string) {
  if (!memberById(memberId)?.telegramId) {
    throw new DataValidationError("请先通过 Telegram 确认会员身份。");
  }
  // claimSeat returns the old receipt on retries, including claims made outside the queue.
  if (getAssignments(memberId).some((seat) => seat.stationId === stationId)) {
    throw new DataValidationError("该会员已领取此号台的席位。");
  }
}

/** memberId comes from the confirmed Telegram member, never callback data. */
export function submitOpening(memberId: string, stationId: string): Opening {
  validateId(memberId);
  validateId(stationId);
  const db = openingDatabase();
  return db.transaction(() => {
    checkApplicant(memberId, stationId);
    const station = db.prepare(`
      SELECT s.name FROM stations s JOIN station_inventory i ON i.station_id = s.id
      WHERE s.id = ? AND s.publication_status = 'published' AND i.mode = 'open'
        AND EXISTS (SELECT 1 FROM inventory_seats WHERE available_station_id = s.id)
    `).get(stationId) as { name: string } | undefined;
    if (!station) throw new DataValidationError("该线路暂不可申请，请重新选择。");
    const opening = db.prepare(`
      INSERT INTO opening_requests (id, member_id, station_id, station_name, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(member_id, station_id) WHERE status <> 'rejected' DO NOTHING
      RETURNING ${fields}
    `).get(randomUUID(), memberId, stationId, station.name, new Date().toISOString()) as Opening | undefined;
    if (!opening) throw new DataValidationError("已提交此号台的开户申请，请勿重复申请。");
    return opening;
  }).immediate();
}

export function getOpenings(memberId: string): Opening[] {
  validateId(memberId);
  return openingDatabase().prepare(`
    SELECT ${fields} FROM opening_requests WHERE member_id = ? ORDER BY created_at DESC, rowid DESC
  `).all(memberId) as Opening[];
}

export function reviewOpening(id: string, approve: boolean): void {
  validateId(id);
  if (typeof approve !== "boolean") throw new DataValidationError("审核操作无效。");
  const db = openingDatabase();
  db.transaction(() => {
    const opening = db.prepare(`
      UPDATE opening_requests SET status = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'
      RETURNING member_id AS memberId, station_id AS stationId
    `).get(approve ? "approved" : "rejected", new Date().toISOString(), id) as Pick<Opening, "memberId" | "stationId"> | undefined;
    if (!opening) throw new DataValidationError("申请不存在或已审核。");
    const { memberId, stationId } = opening;
    if (approve) {
      checkApplicant(memberId, stationId);
      claimSeat(memberId, stationId);
    }
    queueTelegramNotification(memberId, approve ? "opening-approved" : "opening-rejected", id);
  }).immediate();
}

export function getAdminOpenings(page: number, status: Opening["status"] | "all") {
  const size = 50;
  const offset = (page - 1) * size;
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(offset)) {
    throw new DataValidationError("页码无效。");
  }
  const filter = status === "all" ? "" : "WHERE status = ?";
  const rows = openingDatabase().prepare(`
    SELECT ${fields} FROM opening_requests ${filter} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?
  `).all(...(status === "all" ? [] : [status]), size + 1, offset) as Opening[];
  return { records: rows.slice(0, size), hasMore: rows.length > size };
}

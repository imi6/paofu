import "server-only";

import { DataValidationError, type AdminStation } from "./db";
import { getDatabase } from "./mysql";
import type { Assignment, Stock } from "./portal-types";

export interface InventoryStation extends Stock {
  id: string;
  name: string;
  publicationStatus: AdminStation["publicationStatus"];
  revision: number;
}

export interface InventoryInput {
  stationId: string;
  revision: number;
  mode: string;
  message: string;
  codes: string;
}

interface AllocationRecord extends Assignment {
  memberId: string;
}

const stockFields = `
  COALESCE(i.mode, 'paused') AS mode, COALESCE(i.message, '') AS message,
  i.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM inventory_seats WHERE available_station_id = s.id) AS available
`;

export async function getStocks(): Promise<Record<string, Stock>> {
  const rows = await getDatabase().prepare(`
    SELECT s.id, ${stockFields}
    FROM stations s LEFT JOIN station_inventory i ON i.station_id = s.id
    WHERE s.publication_status = 'published'
  `).all<Stock & { id: string }>();
  return Object.fromEntries(rows.map(({ id, ...stock }) => [id, stock] as const));
}

/** Unassigned seats at published stations. Pausing does not discard stock. */
export async function inventoryCount(): Promise<number> {
  const row = await getDatabase().prepare(`
    SELECT COUNT(*) AS total FROM stations s
    JOIN inventory_seats seat ON seat.available_station_id = s.id
    WHERE s.publication_status = 'published'
  `).get<{ total: number }>();
  return row?.total ?? 0;
}

export async function getAdminInventory(): Promise<InventoryStation[]> {
  return await getDatabase().prepare(`
    SELECT s.id, s.name, s.publication_status AS publicationStatus,
      COALESCE(i.revision, 0) AS revision, ${stockFields}
    FROM stations s LEFT JOIN station_inventory i ON i.station_id = s.id
    ORDER BY s.is_pinned DESC, s.sort_order, s.name COLLATE utf8mb4_0900_as_ci, s.id
  `).all<InventoryStation>();
}

function validateId(value: string, label: string): void {
  if (typeof value !== "string" || !value || value.length > 128 || /\s/.test(value) || value.includes("\0")) {
    throw new DataValidationError(`${label}无效。`);
  }
}

// Seat identifiers are public labels, not a field for third-party credentials.
const credentialPattern = /@|:\/\/|(?:^|[^A-Za-z0-9])(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AKIA[A-Z0-9]{16}|password|passwd|api[-_ ]?key|(?:access[-_ ]?)?token|secret)|(?:密码|密钥|账号)\s*[:=：]/i;

function parseCodes(text: string): string[] {
  if (typeof text !== "string" || text.length > 17000) {
    throw new DataValidationError("编号列表过长，请分批录入。");
  }
  const codes: string[] = [];
  for (const [index, line] of text.split(/\r\n?|\n/).entries()) {
    const code = line.trim();
    if (!code) continue;
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(code) || !/[A-Za-z0-9]/.test(code) || credentialPattern.test(code)) {
      throw new DataValidationError(`第 ${index + 1} 行不是有效的本站席位编号，请勿填写账号、密码或密钥。`);
    }
    codes.push(code);
  }
  if (codes.length > 500) throw new DataValidationError("每次最多录入 500 个编号。");
  return codes;
}

// Lock the parent first: even a station with no inventory row serializes first saves,
// claims and station deletion. A missing row cannot serve as a lock at READ COMMITTED.
async function lockStation(stationId: string) {
  const db = getDatabase();
  const station = await db.prepare(`
    SELECT name, publication_status AS publicationStatus FROM stations WHERE id = ? FOR UPDATE
  `).get<Pick<InventoryStation, "name" | "publicationStatus">>(stationId);
  if (!station) return undefined;
  const stock = await db.prepare(`
    SELECT mode, revision FROM station_inventory WHERE station_id = ? FOR UPDATE
  `).get<Pick<InventoryStation, "mode" | "revision">>(stationId);
  return { ...station, mode: stock?.mode ?? "paused", revision: stock?.revision ?? 0 };
}

async function insertBatch(stationId: string, codes: string[], now: string) {
  if (!codes.length) return;
  const db = getDatabase();
  // Insert in input order so the auto-increment key remains the FIFO tiebreaker.
  try {
    await db.prepare(`
      INSERT INTO inventory_seats (available_station_id, code, added_at)
      VALUES ${codes.map(() => "(?, ?, ?)").join(", ")}
    `).run(...codes.flatMap(code => [stationId, code, now]));
  } catch (error) {
    if ((error as { code?: string }).code !== "ER_DUP_ENTRY") throw error;
    // InnoDB rolled back the entire INSERT. Report the first conflict without
    // exposing a raw database error or relying on its localized message.
    const saved = await db.prepare(`
      SELECT code FROM inventory_seats WHERE code IN (${codes.map(() => "?").join(", ")})
    `).all<{ code: string }>(...codes);
    const seen = new Set(saved.map(row => row.code.toLowerCase()));
    const index = codes.findIndex(code => {
      const key = code.toLowerCase();
      if (seen.has(key)) return true;
      seen.add(key);
      return false;
    });
    throw new DataValidationError(`${index < 0 ? "" : `第 ${index + 1} 个`}编号重复或已录入，本次更改未保存。`);
  }
}

/** Save the settings and the entire batch together, or roll them both back. */
export async function saveInventory(input: InventoryInput): Promise<number> {
  const { stationId, revision, mode } = input;
  validateId(stationId, "号台");
  if (mode !== "open" && mode !== "paused" && mode !== "legacy") {
    throw new DataValidationError("请选择有效的领取模式。");
  }
  if (typeof input.message !== "string" || input.message.length > 200 || input.message.includes("\0")) {
    throw new DataValidationError("公开说明不能超过 200 个字符。");
  }
  const message = input.message.trim();
  if (credentialPattern.test(message)) throw new DataValidationError("公开说明中请勿填写外站账号、密码或密钥。");
  const codes = parseCodes(input.codes);
  const db = getDatabase();
  const save = async () => {
    const current = await lockStation(stationId);
    if (!current) throw new DataValidationError("号台不存在，请刷新后重试。");
    if (!Number.isSafeInteger(revision) || current.revision !== revision) {
      throw new DataValidationError("库存设置已变更，请刷新后重新核对。");
    }
    const now = new Date().toISOString();
    await db.prepare(`
      INSERT INTO station_inventory (station_id, mode, message, updated_at) VALUES (?, ?, ?, ?) AS incoming
      ON DUPLICATE KEY UPDATE mode = incoming.mode, message = incoming.message,
        updated_at = incoming.updated_at, revision = station_inventory.revision + 1
    `).run(stationId, mode, message, now);
    await insertBatch(stationId, codes, now);
    return codes.length;
  };
  try {
    return await db.transaction(save);
  } catch (error) {
    // Different stations may import overlapping codes in opposite FIFO order.
    // Retry only a whole transaction, never a savepoint in a deadlock victim.
    if (db.inTransaction || (error as { code?: string }).code !== "ER_LOCK_DEADLOCK") throw error;
    return await db.transaction(save);
  }
}

const assignmentFields = `
  CAST(id AS CHAR) AS id, claimed_station_id AS stationId,
  claimed_station_name AS stationName, code, claimed_at AS claimedAt
`;

export async function getAssignments(memberId: string): Promise<Assignment[]> {
  validateId(memberId, "会员");
  return await getDatabase().prepare(`
    SELECT ${assignmentFields} FROM inventory_seats
    WHERE member_id = ? ORDER BY claimed_at DESC, inventory_seats.id DESC
  `).all<Assignment>(memberId);
}

export async function getAllocationHistory(page: number): Promise<{ records: AllocationRecord[]; hasMore: boolean }> {
  const size = 50;
  const offset = (page - 1) * size;
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(offset)) {
    throw new DataValidationError("页码无效。");
  }
  const rows = await getDatabase().prepare(`
    SELECT ${assignmentFields}, member_id AS memberId FROM inventory_seats
    WHERE claimed_at IS NOT NULL ORDER BY claimed_at DESC, inventory_seats.id DESC LIMIT ? OFFSET ?
  `).all<AllocationRecord>(String(size + 1), String(offset));
  return { records: rows.slice(0, size), hasMore: rows.length > size };
}

async function allocateSeat(memberId: string, stationId: string, allowRetry: boolean): Promise<Assignment> {
  validateId(memberId, "会员");
  validateId(stationId, "号台");
  const db = getDatabase();
  return await db.transaction(async () => {
    const station = await lockStation(stationId);
    // Receipts survive both sell-out and deletion. Only a direct claim may reuse one.
    const existing = await db.prepare(`
      SELECT ${assignmentFields} FROM inventory_seats WHERE member_id = ? AND claimed_station_id = ? FOR UPDATE
    `).get<Assignment>(memberId, stationId);
    if (existing) {
      if (allowRetry) return existing;
      throw new DataValidationError("该会员已领取此号台的席位。");
    }
    if (station?.publicationStatus !== "published") throw new DataValidationError("该号台不存在或尚未发布。");
    if (station.mode !== "open") throw new DataValidationError("该号台暂不开放领取。");

    const seat = await db.prepare(`
      SELECT CAST(id AS CHAR) AS id, code FROM inventory_seats
      WHERE available_station_id = ? ORDER BY inventory_seats.id LIMIT 1 FOR UPDATE
    `).get<Pick<Assignment, "id" | "code">>(stationId);
    if (!seat) throw new DataValidationError("该号台暂无可领取的席位。");
    const now = new Date().toISOString();
    const result = await db.prepare(`
      UPDATE inventory_seats SET member_id = ?, claimed_station_name = ?, claimed_at = ?,
        claimed_station_id = ?, available_station_id = NULL
      WHERE id = ? AND available_station_id = ? AND member_id IS NULL
    `).run(memberId, station.name, now, stationId, seat.id, stationId);
    if (result.changes !== 1) throw new DataValidationError("该号台暂无可领取的席位。");
    await db.prepare("UPDATE station_inventory SET updated_at = ? WHERE station_id = ?").run(now, stationId);
    return { id: seat.id, stationId, stationName: station.name, code: seat.code, claimedAt: now };
  });
}

/** memberId must come from the authenticated member session, never form input. */
export async function claimSeat(memberId: string, stationId: string): Promise<Assignment> {
  return await allocateSeat(memberId, stationId, true);
}

/** An approval must allocate a new seat, not accept a racing direct claim as its own. */
export async function claimOpeningSeat(memberId: string, stationId: string): Promise<Assignment> {
  return await allocateSeat(memberId, stationId, false);
}

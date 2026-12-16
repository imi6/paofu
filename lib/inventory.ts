import "server-only";

import { DataValidationError, getDatabase, type AdminStation } from "./db";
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

let initialized: ReturnType<typeof getDatabase> | undefined;

function inventoryDatabase() {
  const db = getDatabase();
  if (initialized === db) return db;

  // Only free seats reference the live station. Claiming replaces that link with
  // a snapshot, so deleting a station removes its stock but never its history.
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS station_inventory (
        station_id TEXT NOT NULL PRIMARY KEY REFERENCES stations(id) ON DELETE CASCADE,
        mode TEXT NOT NULL DEFAULT 'paused' CHECK (mode IN ('open', 'paused', 'legacy')),
        message TEXT NOT NULL DEFAULT '' CHECK (length(message) <= 200),
        revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS inventory_seats (
        id INTEGER PRIMARY KEY,
        code TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (
          length(code) BETWEEN 1 AND 32 AND instr(code, char(0)) = 0
          AND code NOT GLOB '*[^A-Za-z0-9_-]*' AND code GLOB '*[A-Za-z0-9]*'
        ),
        added_at TEXT NOT NULL,
        available_station_id TEXT REFERENCES station_inventory(station_id) ON DELETE CASCADE,
        member_id TEXT,
        claimed_station_id TEXT,
        claimed_station_name TEXT,
        claimed_at TEXT,
        CHECK (
          (available_station_id IS NOT NULL AND member_id IS NULL AND claimed_station_id IS NULL
            AND claimed_station_name IS NULL AND claimed_at IS NULL)
          OR
          (available_station_id IS NULL AND member_id IS NOT NULL AND length(trim(member_id)) > 0
            AND claimed_station_id IS NOT NULL AND claimed_station_name IS NOT NULL AND claimed_at IS NOT NULL)
        )
      );
      CREATE INDEX IF NOT EXISTS idx_inventory_available
        ON inventory_seats(available_station_id) WHERE available_station_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_member_station
        ON inventory_seats(member_id, claimed_station_id) WHERE member_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_inventory_history
        ON inventory_seats(claimed_at DESC, id DESC) WHERE claimed_at IS NOT NULL;
    `);
  }).immediate();
  if (!db.inTransaction) initialized = db;
  return db;
}

const stockFields = `
  COALESCE(i.mode, 'paused') AS mode, COALESCE(i.message, '') AS message,
  i.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM inventory_seats WHERE available_station_id = s.id) AS available
`;

export function getStocks(): Record<string, Stock> {
  const rows = inventoryDatabase().prepare(`
    SELECT s.id, ${stockFields}
    FROM stations s LEFT JOIN station_inventory i ON i.station_id = s.id
    WHERE s.publication_status = 'published'
  `).all() as Array<Stock & { id: string }>;
  return Object.fromEntries(rows.map(({ id, ...stock }) => [id, stock] as const));
}

/** Unassigned seats at published stations. Pausing does not discard stock. */
export function inventoryCount(): number {
  const row = inventoryDatabase().prepare(`
    SELECT COUNT(*) AS total FROM stations s
    JOIN inventory_seats seat ON seat.available_station_id = s.id
    WHERE s.publication_status = 'published'
  `).get() as { total: number };
  return row.total;
}

export function getAdminInventory(): InventoryStation[] {
  return inventoryDatabase().prepare(`
    SELECT s.id, s.name, s.publication_status AS publicationStatus,
      COALESCE(i.revision, 0) AS revision, ${stockFields}
    FROM stations s LEFT JOIN station_inventory i ON i.station_id = s.id
    ORDER BY s.is_pinned DESC, s.sort_order, s.name COLLATE NOCASE, s.id
  `).all() as InventoryStation[];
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

/** Save the settings and the entire batch together, or roll them both back. */
export function saveInventory(input: InventoryInput): number {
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
  const db = inventoryDatabase();
  return db.transaction(() => {
    const current = db.prepare(`
      SELECT COALESCE(i.revision, 0) AS revision
      FROM stations s LEFT JOIN station_inventory i ON i.station_id = s.id WHERE s.id = ?
    `).get(stationId) as { revision: number } | undefined;
    if (!current) throw new DataValidationError("号台不存在，请刷新后重试。");
    if (current.revision !== revision) throw new DataValidationError("库存设置已变更，请刷新后重新核对。");

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO station_inventory (station_id, mode, message, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(station_id) DO UPDATE SET mode = excluded.mode, message = excluded.message,
        updated_at = excluded.updated_at, revision = station_inventory.revision + 1
    `).run(stationId, mode, message, now);
    const insert = db.prepare(`
      INSERT INTO inventory_seats (available_station_id, code, added_at) VALUES (?, ?, ?)
      ON CONFLICT(code) DO NOTHING
    `);
    for (const [index, code] of codes.entries()) {
      if (!insert.run(stationId, code, now).changes) {
        throw new DataValidationError(`第 ${index + 1} 个编号重复或已录入，本次更改未保存。`);
      }
    }
    return codes.length;
  }).immediate();
}

const assignmentFields = `
  CAST(id AS TEXT) AS id, claimed_station_id AS stationId,
  claimed_station_name AS stationName, code, claimed_at AS claimedAt
`;

export function getAssignments(memberId: string): Assignment[] {
  validateId(memberId, "会员");
  return inventoryDatabase().prepare(`
    SELECT ${assignmentFields} FROM inventory_seats
    WHERE member_id = ? ORDER BY claimed_at DESC, inventory_seats.id DESC
  `).all(memberId) as Assignment[];
}

export function getAllocationHistory(page: number): { records: AllocationRecord[]; hasMore: boolean } {
  const size = 50;
  const offset = (page - 1) * size;
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(offset)) {
    throw new DataValidationError("页码无效。");
  }
  const rows = inventoryDatabase().prepare(`
    SELECT ${assignmentFields}, member_id AS memberId FROM inventory_seats
    WHERE claimed_at IS NOT NULL ORDER BY claimed_at DESC, inventory_seats.id DESC LIMIT ? OFFSET ?
  `).all(size + 1, offset) as AllocationRecord[];
  return { records: rows.slice(0, size), hasMore: rows.length > size };
}

/** memberId must come from the authenticated member session, never form input. */
export function claimSeat(memberId: string, stationId: string): Assignment {
  validateId(memberId, "会员");
  validateId(stationId, "号台");
  const db = inventoryDatabase();
  return db.transaction(() => {
    // A retry reads the original receipt even after the last seat was taken.
    const existing = db.prepare(`
      SELECT ${assignmentFields} FROM inventory_seats WHERE member_id = ? AND claimed_station_id = ?
    `).get(memberId, stationId) as Assignment | undefined;
    if (existing) return existing;

    const station = db.prepare(`
      SELECT s.name, COALESCE(i.mode, 'paused') AS mode
      FROM stations s LEFT JOIN station_inventory i ON i.station_id = s.id
      WHERE s.id = ? AND s.publication_status = 'published'
    `).get(stationId) as { name: string; mode: Stock["mode"] } | undefined;
    if (!station) throw new DataValidationError("该号台不存在或尚未发布。");
    if (station.mode !== "open") throw new DataValidationError("该号台暂不开放领取。");

    const now = new Date().toISOString();
    const assignment = db.prepare(`
      UPDATE inventory_seats SET member_id = ?, claimed_station_name = ?, claimed_at = ?,
        claimed_station_id = available_station_id, available_station_id = NULL
      WHERE id = (SELECT id FROM inventory_seats WHERE available_station_id = ? ORDER BY id LIMIT 1)
      RETURNING ${assignmentFields}
    `).get(memberId, station.name, now, stationId) as Assignment | undefined;
    if (!assignment) throw new DataValidationError("该号台暂无可领取的席位。");
    db.prepare("UPDATE station_inventory SET updated_at = ? WHERE station_id = ?").run(now, stationId);
    return assignment;
  }).immediate();
}

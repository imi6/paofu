import "server-only";
import { DataValidationError } from "./db";
import { canonicalKnifeUsd } from "./knife-usd";
import { getDatabase } from "./mysql";

export type SeatSettlement = { settledUsd: string; updatedAt: string };

const invalid = "已结算刀数无效。";

function checkId(value: unknown) {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && !/[\s\0]/.test(value);
}

function readSettled(value: unknown): string {
  const settled = typeof value === "string" ? canonicalKnifeUsd(value) : null;
  if (!settled) throw new Error("Invalid seat settlement record");
  return settled;
}

/** Saves the admin-recorded cumulative settled knife USD for one claimed seat. */
export async function saveSeatSettlement(memberId: string, stationId: string, value: unknown): Promise<string> {
  if (!checkId(memberId) || !checkId(stationId)) throw new DataValidationError(invalid);
  if (typeof value !== "string") throw new DataValidationError(invalid);
  const settledUsd = canonicalKnifeUsd(value);
  if (!settledUsd) throw new DataValidationError(invalid);
  const db = getDatabase();
  await db.transaction(async () => {
    if (!await db.prepare("SELECT id FROM members WHERE id=? FOR UPDATE").get(memberId)) {
      throw new DataValidationError(invalid);
    }
    const seat = await db.prepare(`SELECT 1 FROM inventory_seats
      WHERE member_id=? AND claimed_station_id=? FOR UPDATE`).get(memberId, stationId);
    if (!seat) throw new DataValidationError(invalid);
    await db.prepare(`INSERT INTO member_seat_settlements (member_id, station_id, settled_usd, updated_at)
      VALUES (?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE settled_usd=VALUES(settled_usd), updated_at=VALUES(updated_at)`)
      .run(memberId, stationId, settledUsd, new Date().toISOString());
  });
  return settledUsd;
}

export async function getSeatSettlement(memberId: string, stationId: string): Promise<SeatSettlement | null> {
  if (!checkId(memberId) || !checkId(stationId)) return null;
  const row = await getDatabase().prepare(`SELECT settled_usd, updated_at FROM member_seat_settlements
    WHERE member_id=? AND station_id=?`).get<{ settled_usd: string; updated_at: string }>(memberId, stationId);
  return row ? { settledUsd: readSettled(row.settled_usd), updatedAt: row.updated_at } : null;
}

/** Seat settlements grouped by member, using one batch query for the whole page. */
export async function getMemberSeatSettlementsForMembers(
  memberIds: string[],
): Promise<Map<string, Map<string, SeatSettlement>>> {
  const ids = [...new Set(memberIds)];
  for (const id of ids) if (!checkId(id)) throw new DataValidationError(invalid);
  const result = new Map<string, Map<string, SeatSettlement>>();
  const batchSize = 1000;
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize);
    if (!batch.length) continue;
    const rows = await getDatabase().prepare(`SELECT member_id, station_id, settled_usd, updated_at
      FROM member_seat_settlements WHERE member_id IN (${batch.map(() => "?").join(", ")})
      ORDER BY member_id, station_id`).all<{
      member_id: string; station_id: string; settled_usd: string; updated_at: string;
    }>(...batch);
    for (const row of rows) {
      let seats = result.get(row.member_id);
      if (!seats) {
        seats = new Map<string, SeatSettlement>();
        result.set(row.member_id, seats);
      }
      seats.set(row.station_id, { settledUsd: readSettled(row.settled_usd), updatedAt: row.updated_at });
    }
  }
  return result;
}

export async function getMemberSeatSettlements(memberId: string): Promise<Map<string, SeatSettlement>> {
  if (!checkId(memberId)) throw new DataValidationError(invalid);
  const rows = await getDatabase().prepare(`SELECT station_id, settled_usd, updated_at
    FROM member_seat_settlements WHERE member_id=? ORDER BY station_id`).all<{
      station_id: string; settled_usd: string; updated_at: string;
    }>(memberId);
  return new Map(rows.map(row => [row.station_id, {
    settledUsd: readSettled(row.settled_usd),
    updatedAt: row.updated_at,
  }]));
}

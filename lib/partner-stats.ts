import "server-only";
import { getDatabase } from "./mysql";
import { getSettlementUTotal } from "./settlement-u";
import { getSupplierVolumeTotal } from "./supplier-volume";

/** Includes assigned and free seats, but not those at hidden or deleted stations. */
export async function registeredSeatCount(): Promise<number> {
  const row = await getDatabase().prepare(`
    SELECT COUNT(*) AS total FROM inventory_seats seat
    JOIN stations s ON s.id = COALESCE(seat.available_station_id, seat.claimed_station_id)
    WHERE s.publication_status = 'published'
  `).get<{ total: number }>();
  return row?.total ?? 0;
}

export interface CommunityStats {
  members: number;
  seatsTotal: number;
  seatsClaimed: number;
  seatsFree: number;
  stationsPublished: number;
  stationsCollecting: number;
  volumeTotalUsd: string;
  settlementTotalUsd: string;
  updatedAt: string;
}

/** Community seat counts cover all inventory, not just published stations. */
export async function communityStats(): Promise<CommunityStats> {
  const [row, volume, settlement] = await Promise.all([
    getDatabase().prepare(`
      SELECT (SELECT COUNT(*) FROM members) AS members,
             (SELECT COUNT(*) FROM inventory_seats WHERE member_id IS NOT NULL) AS seatsClaimed,
             (SELECT COUNT(*) FROM inventory_seats WHERE available_station_id IS NOT NULL) AS seatsFree,
             COUNT(*) AS stationsPublished,
             COUNT(CASE WHEN collection_status = 'collecting' THEN 1 END) AS stationsCollecting
      FROM stations
      WHERE publication_status = 'published'
    `).get<Omit<CommunityStats, "seatsTotal" | "updatedAt" | "volumeTotalUsd" | "settlementTotalUsd">>(),
    getSupplierVolumeTotal(),
    getSettlementUTotal(),
  ]);
  if (!row) throw new Error("Community statistics unavailable");

  const seatsClaimed = Number(row.seatsClaimed);
  const seatsFree = Number(row.seatsFree);
  return {
    members: Number(row.members),
    seatsTotal: seatsClaimed + seatsFree,
    seatsClaimed,
    seatsFree,
    stationsPublished: Number(row.stationsPublished),
    stationsCollecting: Number(row.stationsCollecting),
    volumeTotalUsd: volume.totalUsd,
    settlementTotalUsd: settlement.totalUsd,
    updatedAt: new Date().toISOString(),
  };
}

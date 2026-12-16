import "server-only";
import { getDatabase } from "./mysql";

/** Includes assigned and free seats, but not those at hidden or deleted stations. */
export async function registeredSeatCount(): Promise<number> {
  const row = await getDatabase().prepare(`
    SELECT COUNT(*) AS total FROM inventory_seats seat
    JOIN stations s ON s.id = COALESCE(seat.available_station_id, seat.claimed_station_id)
    WHERE s.publication_status = 'published'
  `).get<{ total: number }>();
  return row?.total ?? 0;
}

import "server-only";
import { getDatabase } from "./db";
import { getStocks } from "./inventory";

/** Includes assigned and free seats, but not those at hidden or deleted stations. */
export function registeredSeatCount(): number {
  // Inventory tables are initialized lazily, including for a new database.
  getStocks();
  return (getDatabase().prepare(`
    SELECT COUNT(*) AS total FROM inventory_seats seat
    JOIN stations s ON s.id = COALESCE(seat.available_station_id, seat.claimed_station_id)
    WHERE s.publication_status = 'published'
  `).get() as { total: number }).total;
}

import "server-only";
import { DataValidationError } from "./db";
import { getBindingSnapshotsForMembers, type BindingSnapshot } from "./external-snapshots";
import { canonicalKnifeUsd } from "./knife-usd";
import { getDatabase, type Database } from "./mysql";
import { applyDueQuoteSchedules } from "./quote-schedule";
import {
  canonicalSettlementPrice,
  formatUsdUnits,
  parseUsdUnits,
  stationManagedSettlementPrice,
  type ManagedQuotePrice,
  type SettlementTier,
} from "./settlement-pricing-math";

export type StationSettlementPrice = {
  stationId: string;
  priceCny: string;
  updatedAt: string;
  updatedBy: string;
};

export type SettlementPriceStation = {
  id: string;
  name: string;
  priceCny: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
};

const invalid = "结算单价无效。";

function checkId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && !/[\s\0]/.test(value);
}

function readPrice(value: unknown): string {
  const price = canonicalSettlementPrice(value);
  if (!price) throw new Error("Invalid settlement price");
  return price;
}

function readUsd(value: unknown): string {
  const usd = typeof value === "string" ? canonicalKnifeUsd(value) : null;
  if (!usd) throw new Error("Invalid settlement tier amount");
  return usd;
}

type StationQuoteRow = {
  stationId: string;
  amount: string;
  unitText: string;
  label: string;
  sortOrder: number;
  id: string;
};

async function readStationQuotePrices(db: Database, stationIds?: string[]): Promise<Map<string, string>> {
  await applyDueQuoteSchedules();
  const ids = stationIds ? [...new Set(stationIds)].filter(checkId) : null;
  const rows = ids
    ? ids.length ? await db.prepare(`SELECT station_id AS stationId, amount, unit_text AS unitText,
        label, sort_order AS sortOrder, id FROM station_quotes
        WHERE station_id IN (${ids.map(() => "?").join(", ")}) ORDER BY station_id, sort_order, id`)
      .all<StationQuoteRow>(...ids) : []
    : await db.prepare(`SELECT station_id AS stationId, amount, unit_text AS unitText,
        label, sort_order AS sortOrder, id FROM station_quotes ORDER BY station_id, sort_order, id`)
      .all<StationQuoteRow>();
  const grouped = new Map<string, ManagedQuotePrice[]>();
  for (const row of rows) {
    if (!checkId(row.stationId)) continue;
    const list = grouped.get(row.stationId) ?? [];
    list.push(row);
    grouped.set(row.stationId, list);
  }
  const prices = new Map<string, string>();
  for (const [stationId, quotes] of grouped) {
    const price = stationManagedSettlementPrice(quotes);
    if (price) prices.set(stationId, price);
  }
  return prices;
}

/** Current settlement price (CNY per 1 USD quota) for one platform, following its managed quote. */
export async function getStationSettlementPrice(stationId: string): Promise<StationSettlementPrice | null> {
  if (!checkId(stationId)) return null;
  const db = getDatabase();
  const row = await db.prepare(`SELECT station_id AS stationId, price_cny AS priceCny,
    updated_at AS updatedAt, updated_by AS updatedBy FROM station_settlement_prices WHERE station_id=?`)
    .get<StationSettlementPrice>(stationId);
  const managed = (await readStationQuotePrices(db, [stationId])).get(stationId) ?? null;
  if (managed) {
    return { stationId, priceCny: managed, updatedAt: row?.updatedAt ?? "", updatedBy: row?.updatedBy ?? "" };
  }
  if (!row) return null;
  return { stationId: row.stationId, priceCny: readPrice(row.priceCny), updatedAt: row.updatedAt, updatedBy: row.updatedBy };
}

export async function getStationSettlementPrices(): Promise<Map<string, StationSettlementPrice>> {
  const db = getDatabase();
  const rows = await db.prepare(`SELECT station_id AS stationId, price_cny AS priceCny,
    updated_at AS updatedAt, updated_by AS updatedBy FROM station_settlement_prices`).all<StationSettlementPrice>();
  const stored = new Map(rows.filter(row => checkId(row.stationId)).map(row => [row.stationId, {
    stationId: row.stationId, priceCny: readPrice(row.priceCny), updatedAt: row.updatedAt, updatedBy: row.updatedBy,
  }]));
  const managed = await readStationQuotePrices(db);
  for (const [stationId, priceCny] of managed) {
    const row = stored.get(stationId);
    stored.set(stationId, { stationId, priceCny, updatedAt: row?.updatedAt ?? "", updatedBy: row?.updatedBy ?? "" });
  }
  return stored;
}

/** Platforms that either already have a settlement price or have claimed seats. */
export async function listSettlementPriceStations(): Promise<SettlementPriceStation[]> {
  const db = getDatabase();
  const rows = await db.prepare(`SELECT s.id, s.name, p.price_cny AS priceCny,
      p.updated_at AS updatedAt, p.updated_by AS updatedBy
    FROM stations s
    LEFT JOIN station_settlement_prices p ON p.station_id=s.id
    WHERE p.station_id IS NOT NULL OR EXISTS (
      SELECT 1 FROM inventory_seats i WHERE i.claimed_station_id=s.id AND i.member_id IS NOT NULL
    )
    ORDER BY s.sort_order, s.name, s.id`).all<{
      id: string; name: string; priceCny: string | null; updatedAt: string | null; updatedBy: string | null;
    }>();
  const managed = await readStationQuotePrices(db, rows.map(row => row.id));
  return rows.filter(row => checkId(row.id)).map(row => {
    const stored = row.priceCny === null ? null : readPrice(row.priceCny);
    return {
      id: row.id,
      name: row.name ?? row.id,
      priceCny: managed.get(row.id) ?? stored,
      updatedAt: row.updatedAt ?? null,
      updatedBy: row.updatedBy ?? null,
    };
  });
}

export async function getMemberSettlementTiers(memberId: string, stationId: string): Promise<SettlementTier[]> {
  if (!checkId(memberId) || !checkId(stationId)) return [];
  const rows = await getDatabase().prepare(`SELECT from_usd AS fromUsd, price_cny AS priceCny
    FROM member_settlement_price_tiers WHERE member_id=? AND station_id=?`)
    .all<{ fromUsd: string; priceCny: string }>(memberId, stationId);
  return rows.map(row => ({ fromUsd: readUsd(row.fromUsd), priceCny: readPrice(row.priceCny) }))
    .sort((a, b) => {
      const left = parseUsdUnits(a.fromUsd)!;
      const right = parseUsdUnits(b.fromUsd)!;
      return left < right ? -1 : left > right ? 1 : 0;
    });
}

/** Settlement tiers grouped by member and platform for admin lists. */
export async function getMemberSettlementTiersForMembers(
  memberIds: string[],
): Promise<Map<string, Map<string, SettlementTier[]>>> {
  const ids = [...new Set(memberIds)];
  for (const id of ids) if (!checkId(id)) throw new DataValidationError(invalid);
  const result = new Map<string, Map<string, SettlementTier[]>>();
  const batchSize = 1000;
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize);
    if (!batch.length) continue;
    const rows = await getDatabase().prepare(`SELECT member_id, station_id, from_usd, price_cny
      FROM member_settlement_price_tiers WHERE member_id IN (${batch.map(() => "?").join(", ")})`)
      .all<{ member_id: string; station_id: string; from_usd: string; price_cny: string }>(...batch);
    for (const row of rows) {
      let stations = result.get(row.member_id);
      if (!stations) {
        stations = new Map<string, SettlementTier[]>();
        result.set(row.member_id, stations);
      }
      const list = stations.get(row.station_id) ?? [];
      list.push({ fromUsd: readUsd(row.from_usd), priceCny: readPrice(row.price_cny) });
      stations.set(row.station_id, list);
    }
  }
  for (const stations of result.values()) {
    for (const tiers of stations.values()) {
      tiers.sort((a, b) => {
        const left = parseUsdUnits(a.fromUsd)!;
        const right = parseUsdUnits(b.fromUsd)!;
        return left < right ? -1 : left > right ? 1 : 0;
      });
    }
  }
  return result;
}

export type SettlementPriceChange = { priceCny: string | null; changed: boolean; boundaryCount: number };

function readActor(actor: unknown): string {
  const updatedBy = typeof actor === "string" ? actor.trim() : "";
  if (!updatedBy || updatedBy.length > 128 || /[\u0000-\u001f\u007f]/.test(updatedBy)) throw new DataValidationError(invalid);
  return updatedBy;
}

/**
 * Applies a settlement price inside an existing transaction. Changing an
 * existing price captures each claimed-seat member's current linked-account
 * total as a boundary: quota up to that total keeps its previous price, quota
 * above it uses the new price. Already-settled quota is never repriced.
 */
async function applyStationSettlementPrice(
  db: Database,
  stationId: string,
  priceCny: string,
  updatedBy: string,
  at?: string,
): Promise<SettlementPriceChange> {
  const station = await db.prepare("SELECT id FROM stations WHERE id=? FOR UPDATE").get<{ id: string }>(stationId);
  if (!station) throw new DataValidationError(invalid);
  const currentRow = await db.prepare(`SELECT price_cny FROM station_settlement_prices
    WHERE station_id=? FOR UPDATE`).get<{ price_cny: string }>(stationId);
  const currentPrice = currentRow ? readPrice(currentRow.price_cny) : null;
  if (currentPrice === priceCny) return { priceCny, changed: false, boundaryCount: 0 };
  const now = at ?? new Date().toISOString();

  let boundaryCount = 0;
  if (currentPrice !== null) {
    const seats = await db.prepare(`SELECT DISTINCT member_id AS memberId FROM inventory_seats
      WHERE claimed_station_id=? AND member_id IS NOT NULL FOR UPDATE`).all<{ memberId: string }>(stationId);
    const memberIds = [...new Set(seats.map(row => row.memberId).filter(checkId))];
    const snapshotsByMember: Map<string, BindingSnapshot[]> =
      memberIds.length ? await getBindingSnapshotsForMembers(memberIds) : new Map();
    for (const memberId of memberIds) {
      const snapshot = (snapshotsByMember.get(memberId) ?? []).find(item => item.stationId === stationId);
      if (!snapshot) continue;
      const totalUsd = canonicalKnifeUsd(snapshot.summary.totalUsd);
      const boundary = totalUsd ? parseUsdUnits(totalUsd) : null;
      if (boundary === null) continue;
      const existing = await db.prepare(`SELECT from_usd AS fromUsd, price_cny AS priceCny
        FROM member_settlement_price_tiers WHERE member_id=? AND station_id=?`)
        .all<{ fromUsd: string; priceCny: string }>(memberId, stationId);
      const sorted = existing.map(row => ({
        fromUsd: readUsd(row.fromUsd),
        from: parseUsdUnits(readUsd(row.fromUsd))!,
        priceCny: readPrice(row.priceCny),
      })).sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
      const last = sorted.at(-1);
      if (!last) {
        if (boundary > 0n) {
          await insertTier(db, memberId, stationId, "0.0000", currentPrice, now);
          await insertTier(db, memberId, stationId, formatUsdUnits(boundary), priceCny, now);
        } else {
          await insertTier(db, memberId, stationId, "0.0000", priceCny, now);
        }
      } else if (boundary <= last.from) {
        await db.prepare(`UPDATE member_settlement_price_tiers SET price_cny=?, created_at=?
          WHERE member_id=? AND station_id=? AND from_usd=?`)
          .run(priceCny, now, memberId, stationId, last.fromUsd);
      } else {
        await insertTier(db, memberId, stationId, formatUsdUnits(boundary), priceCny, now);
      }
      boundaryCount++;
    }
  }

  await db.prepare(`INSERT INTO station_settlement_prices (station_id, price_cny, updated_at, updated_by)
    VALUES (?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE price_cny=VALUES(price_cny), updated_at=VALUES(updated_at), updated_by=VALUES(updated_by)`)
    .run(stationId, priceCny, now, updatedBy);
  return { priceCny, changed: true, boundaryCount };
}

/** Explicitly sets a platform settlement price (kept for administrative tooling/tests). */
export async function setStationSettlementPrice(
  stationId: string,
  value: unknown,
  actor: string,
): Promise<{ priceCny: string; changed: boolean; boundaryCount: number }> {
  if (!checkId(stationId)) throw new DataValidationError(invalid);
  const priceCny = canonicalSettlementPrice(value);
  if (!priceCny) throw new DataValidationError(invalid);
  const updatedBy = readActor(actor);
  const db = getDatabase();
  const result = await db.transaction(() => applyStationSettlementPrice(db, stationId, priceCny, updatedBy));
  return { ...result, priceCny };
}

/**
 * Keeps the settlement price in sync with the platform's managed quote inside
 * the station write transaction. Returns null when no USD/刀 quote is set.
 */
export async function applyStationManagedSettlementPrice(
  db: Database,
  stationId: string,
  quotes: readonly ManagedQuotePrice[],
  actor: string,
  at?: string,
): Promise<SettlementPriceChange> {
  if (!checkId(stationId)) throw new DataValidationError(invalid);
  const priceCny = stationManagedSettlementPrice(quotes);
  if (!priceCny) return { priceCny: null, changed: false, boundaryCount: 0 };
  return applyStationSettlementPrice(db, stationId, priceCny, readActor(actor), at);
}

async function insertTier(db: Database, memberId: string, stationId: string, fromUsd: string, priceCny: string, createdAt: string) {
  await db.prepare(`INSERT INTO member_settlement_price_tiers
    (member_id, station_id, from_usd, price_cny, created_at) VALUES (?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE price_cny=VALUES(price_cny), created_at=VALUES(created_at)`)
    .run(memberId, stationId, fromUsd, priceCny, createdAt);
}

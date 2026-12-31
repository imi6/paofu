import "server-only";
import { fingerprint } from "./field-vault.cjs";
import { getDatabase } from "./mysql";

export const SUPPLIER_VOLUME_PROVIDERS = [
  "apihub", "bykey", "119", "g1", "kangaroo", "supper", "tmd", "nonoapi", "8088", "xlink", "lk999",
] as const;

export type SupplierVolumeProvider = (typeof SUPPLIER_VOLUME_PROVIDERS)[number];

const usdPattern = /^\d{1,12}\.\d{4}$/;
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

export function parseSupplierVolumeUnits(value: string): bigint | null {
  if (!usdPattern.test(value)) return null;
  const [whole, fraction] = value.split(".");
  return BigInt(whole) * 10_000n + BigInt(fraction);
}

export function formatSupplierVolumeUnits(units: bigint): string {
  const safe = units < 0n ? 0n : units;
  return `${safe / 10_000n}.${String(safe % 10_000n).padStart(4, "0")}`;
}

export type SupplierVolumeState = {
  accountHash: string;
  lastTotalUnits: string;
  accumulatedUnits: string;
  lastFetchedAt: string;
};

/**
 * Keeps a monotonic lifetime total per supplier account:
 * - first snapshot seeds the total with the current upstream total;
 * - the same account only adds growth above its high-water mark;
 * - a new account (username hash changed) adds its current total, so swaps never reset the total.
 * Returns null for stale snapshots older than or equal to the last processed one.
 */
export function nextSupplierVolume(
  state: SupplierVolumeState | null,
  input: { accountHash: string; totalUsd: string; fetchedAt: string },
) {
  const nextUnits = parseSupplierVolumeUnits(input.totalUsd);
  if (nextUnits === null || !timestampPattern.test(input.fetchedAt) || !input.accountHash) {
    throw new TypeError("Invalid supplier volume snapshot");
  }
  if (state && state.lastFetchedAt >= input.fetchedAt) return null;
  if (!state) {
    return {
      accountHash: input.accountHash,
      lastTotalUnits: nextUnits,
      accumulatedUnits: nextUnits,
      lastFetchedAt: input.fetchedAt,
    };
  }
  const last = BigInt(state.lastTotalUnits);
  const accumulated = BigInt(state.accumulatedUnits);
  if (state.accountHash !== input.accountHash) {
    return {
      accountHash: input.accountHash,
      lastTotalUnits: nextUnits,
      accumulatedUnits: accumulated + nextUnits,
      lastFetchedAt: input.fetchedAt,
    };
  }
  if (nextUnits > last) {
    return {
      accountHash: state.accountHash,
      lastTotalUnits: nextUnits,
      accumulatedUnits: accumulated + (nextUnits - last),
      lastFetchedAt: input.fetchedAt,
    };
  }
  // Same account with a lower/equal upstream total: keep the high-water mark.
  return {
    accountHash: state.accountHash,
    lastTotalUnits: last,
    accumulatedUnits: accumulated,
    lastFetchedAt: input.fetchedAt,
  };
}

type VolumeRow = {
  accountHash: string;
  lastTotalUnits: string | number;
  accumulatedUnits: string | number;
  lastFetchedAt: string;
};

/** Persists one validated upstream snapshot into the lifetime supplier volume total. */
export async function recordSupplierVolumeSnapshot(
  provider: SupplierVolumeProvider,
  username: string,
  totalUsd: string,
  fetchedAt: string,
): Promise<void> {
  if (!SUPPLIER_VOLUME_PROVIDERS.includes(provider)) throw new TypeError("Invalid supplier provider");
  if (typeof username !== "string" || !username) throw new TypeError("Invalid supplier account");
  if (parseSupplierVolumeUnits(totalUsd) === null || !timestampPattern.test(fetchedAt)) {
    throw new TypeError("Invalid supplier volume snapshot");
  }
  const accountHash = fingerprint("supplier-volume-account", `${provider}:${username}`);
  const now = new Date().toISOString();
  const db = getDatabase();
  await db.transaction(async () => {
    await db.prepare(
      "INSERT IGNORE INTO supplier_volume_totals (provider, updated_at) VALUES (?, ?)",
    ).run(provider, now);
    const row = await db.prepare(`
      SELECT account_hash AS accountHash, last_total_units AS lastTotalUnits,
             accumulated_units AS accumulatedUnits, last_fetched_at AS lastFetchedAt
      FROM supplier_volume_totals WHERE provider = ? FOR UPDATE
    `).get<VolumeRow>(provider);
    if (!row) throw new Error("Supplier volume row unavailable");
    const state = row.lastFetchedAt
      ? {
          accountHash: row.accountHash,
          lastTotalUnits: String(row.lastTotalUnits),
          accumulatedUnits: String(row.accumulatedUnits),
          lastFetchedAt: row.lastFetchedAt,
        }
      : null;
    const next = nextSupplierVolume(state, { accountHash, totalUsd, fetchedAt });
    if (!next) return;
    await db.prepare(`
      UPDATE supplier_volume_totals
      SET account_hash = ?, last_total_units = ?, accumulated_units = ?, last_fetched_at = ?, updated_at = ?
      WHERE provider = ?
    `).run(
      next.accountHash,
      next.lastTotalUnits.toString(),
      next.accumulatedUnits.toString(),
      next.lastFetchedAt,
      now,
      provider,
    );
  });
}

/** Row key for manually entered historical volume; not an upstream supplier. */
export const MANUAL_SUPPLIER_VOLUME_PROVIDER = "manual";

/** Normalizes a manually entered USD amount (up to 4 decimals) to 4-decimal text. */
export function normalizeSupplierVolumeInput(value: string): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/,/g, "");
  if (!/^\d{1,12}(?:\.\d{1,4})?$/.test(trimmed)) return null;
  const [whole, fraction = ""] = trimmed.split(".");
  return `${whole}.${fraction.padEnd(4, "0")}`;
}

export async function getManualSupplierVolume(): Promise<{ totalUsd: string; updatedAt: string | null }> {
  const row = await getDatabase().prepare(`
    SELECT accumulated_units AS totalUnits, updated_at AS updatedAt
    FROM supplier_volume_totals WHERE provider = ?
  `).get<{ totalUnits: string | number; updatedAt: string | null }>(MANUAL_SUPPLIER_VOLUME_PROVIDER);
  const total = BigInt(String(row?.totalUnits ?? "0"));
  return {
    totalUsd: formatSupplierVolumeUnits(total),
    updatedAt: row?.updatedAt ?? null,
  };
}

export async function setManualSupplierVolume(value: string): Promise<string> {
  const normalized = normalizeSupplierVolumeInput(value);
  const units = normalized ? parseSupplierVolumeUnits(normalized) : null;
  if (!normalized || units === null) throw new TypeError("Invalid supplier volume amount");
  const now = new Date().toISOString();
  await getDatabase().prepare(`
    INSERT INTO supplier_volume_totals
      (provider, account_hash, last_total_units, accumulated_units, last_fetched_at, updated_at)
    VALUES (?, '', ?, ?, '', ?)
    ON DUPLICATE KEY UPDATE accumulated_units = VALUES(accumulated_units), updated_at = VALUES(updated_at)
  `).run(MANUAL_SUPPLIER_VOLUME_PROVIDER, units.toString(), units.toString(), now);
  return normalized;
}

/** Providers that have no lifetime volume row yet (e.g. snapshots saved before this feature). */
export async function getMissingSupplierVolumeProviders(): Promise<SupplierVolumeProvider[]> {
  const rows = await getDatabase().prepare("SELECT provider FROM supplier_volume_totals")
    .all<{ provider: string }>();
  const present = new Set(rows.map(row => row.provider));
  return SUPPLIER_VOLUME_PROVIDERS.filter(provider => !present.has(provider));
}

export async function getSupplierVolumeTotal(): Promise<{ totalUsd: string; updatedAt: string | null }> {
  const row = await getDatabase().prepare(`
    SELECT COALESCE(SUM(accumulated_units), 0) AS totalUnits, MAX(updated_at) AS updatedAt
    FROM supplier_volume_totals
  `).get<{ totalUnits: string | number | bigint; updatedAt: string | null }>();
  const total = BigInt(String(row?.totalUnits ?? "0"));
  return {
    totalUsd: formatSupplierVolumeUnits(total),
    updatedAt: row?.updatedAt ?? null,
  };
}

import "server-only";
import { hotkeyAccountHash } from "./apihub-account";
import { displaySummary } from "./external-summary";
import { saveBindingSnapshot, saveSnapshot } from "./external-snapshots";
import { open } from "./field-vault.cjs";
import { readHotkeySummary, type HotkeySummary } from "./hotkey";
import { getDatabase } from "./mysql";
import { getSupplierSyncIntervalMs } from "./supplier-sync-intervals";

const SYNC_INTERVAL_MS = 1_200_000;
const RETRY_INTERVAL_MS = 60_000;
const SYNC_LEASE_MS = 300_000;
const TICK_MS = 5_000;
// Separate from the "hotkey" supplier-sync state so inventory account polling and
// the principal-member snapshot sync never block each other.
const SYNC_STATE_PROVIDER = "hotkey-accounts";
const credentialContext = (seatId: string, stationId: string) =>
  JSON.stringify(["inventory-seat-credential", seatId, stationId]);

type HotkeyCredentialRow = {
  seatId: string;
  stationId: string;
  accountHash: string;
  credentialBox: Buffer;
};

type HotkeyBindingRow = {
  id: string;
  memberId: string;
  stationId: string;
  accountHash: string;
  reviewedAt: string | null;
  createdAt: string;
};

export type HotkeyInventoryCredential = {
  username: string;
  password: string;
  accountHash: string;
};

function readHotkeyCredential(row: HotkeyCredentialRow): HotkeyInventoryCredential | null {
  let plain: Buffer | null = null;
  try {
    plain = open(row.credentialBox, credentialContext(row.seatId, row.stationId));
    const parsed = JSON.parse(plain.toString("utf8")) as { username?: unknown; password?: unknown };
    if (typeof parsed.username !== "string" || typeof parsed.password !== "string") return null;
    if (hotkeyAccountHash(parsed.username) !== row.accountHash) return null;
    return { username: parsed.username, password: parsed.password, accountHash: row.accountHash };
  } catch {
    return null;
  } finally {
    plain?.fill(0);
  }
}

/** Decrypts only inventory credentials whose hash belongs to the Hotkey provider namespace. */
export async function listHotkeyInventoryCredentials(): Promise<HotkeyInventoryCredential[]> {
  const rows = await getDatabase().prepare(`SELECT CAST(seat.id AS CHAR) AS seatId,
      secret.station_id AS stationId, secret.account_hash AS accountHash, secret.credential_box AS credentialBox
    FROM inventory_seat_credentials secret JOIN inventory_seats seat ON seat.id = secret.seat_id
    ORDER BY seat.id`).all<HotkeyCredentialRow>();
  const seen = new Set<string>();
  const credentials: HotkeyInventoryCredential[] = [];
  for (const row of rows) {
    const credential = readHotkeyCredential(row);
    if (!credential || seen.has(credential.accountHash)) continue;
    seen.add(credential.accountHash);
    credentials.push(credential);
  }
  return credentials;
}

function bindingTime(value: unknown): number {
  if (typeof value !== "string") return -Infinity;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? -Infinity : parsed;
}

function isNewerBinding(candidate: HotkeyBindingRow, current: HotkeyBindingRow): boolean {
  const reviewed = bindingTime(candidate.reviewedAt);
  const reviewedCurrent = bindingTime(current.reviewedAt);
  if (reviewed !== reviewedCurrent) return reviewed > reviewedCurrent;
  const created = bindingTime(candidate.createdAt);
  const createdCurrent = bindingTime(current.createdAt);
  if (created !== createdCurrent) return created > createdCurrent;
  return candidate.id > current.id;
}

export function hotkeyExternalSummary(result: HotkeySummary) {
  return displaySummary("hotkey", {
    username: result.username,
    totalUsd: result.totalUsd,
    settledUsd: "0.0000",
    unsettledUsd: result.totalUsd,
    entryCount: result.entryCount,
    fetchedAt: result.fetchedAt,
    todayUsd: result.todayUsd,
    yesterdayUsd: result.yesterdayUsd,
    range14dUsd: result.range14dUsd,
    dailyAvgUsd: result.dailyAvgUsd,
  });
}

/** Persists one monitored Hotkey account and refreshes every matching member/binding snapshot. */
export async function persistHotkeyResult(result: HotkeySummary): Promise<void> {
  const summary = hotkeyExternalSummary(result);
  const hash = hotkeyAccountHash(result.username);
  const bindings = await getDatabase().prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
      account_hash AS accountHash, reviewed_at AS reviewedAt, created_at AS createdAt
    FROM station_bindings WHERE status = 'approved' AND account_hash = ?`).all<HotkeyBindingRow>(hash);
  let newest: HotkeyBindingRow | null = null;
  for (const binding of bindings) {
    await saveBindingSnapshot(binding.id, binding.memberId, binding.stationId, summary).catch(() => undefined);
    if (!newest || isNewerBinding(binding, newest)) newest = binding;
  }
  if (newest) await saveSnapshot(newest.memberId, summary).catch(() => undefined);
}

/** Fetches one newly claimed Hotkey seat immediately; failures never block the claim. */
export async function completeHotkeyClaimSnapshot(
  memberId: string,
  stationId: string,
  credentials: { username: string; password: string },
): Promise<boolean> {
  try {
    const hash = hotkeyAccountHash(credentials.username);
    const binding = await getDatabase().prepare(`SELECT id FROM station_bindings
      WHERE member_id = ? AND station_id = ? AND account_hash = ? AND status = 'approved'`)
      .get<{ id: string }>(memberId, stationId, hash);
    if (!binding) return false;
    const result = await readHotkeySummary(credentials.username, credentials.password);
    await persistHotkeyResult(result);
    return true;
  } catch {
    return false;
  }
}

/** Queries every imported Hotkey subaccount and saves its latest usage snapshot. */
export async function syncHotkeySnapshots(): Promise<"synced" | "deferred" | "idle" | "empty"> {
  const db = getDatabase();
  const now = Date.now();
  const leaseUntil = now + SYNC_LEASE_MS;
  await db.prepare(`INSERT IGNORE INTO admin_supplier_sync_state (provider, next_sync_ms, leased_until)
    VALUES (?, 0, 0)`).run(SYNC_STATE_PROVIDER);
  const lease = await db.prepare(`UPDATE admin_supplier_sync_state SET next_sync_ms=?, leased_until=?
    WHERE provider=? AND next_sync_ms<=? AND leased_until<=?`).run(leaseUntil, leaseUntil, SYNC_STATE_PROVIDER, now, now);
  if (lease.changes !== 1) return "idle";

  let outcome: "synced" | "deferred" | "empty" = "empty";
  let nextSyncMs = now + RETRY_INTERVAL_MS;
  try {
    const credentials = await listHotkeyInventoryCredentials();
    if (credentials.length) {
      let succeeded = 0;
      for (const credential of credentials) {
        try {
          const result = await readHotkeySummary(credential.username, credential.password);
          await persistHotkeyResult(result);
          succeeded++;
        } catch {
          // Never log error details: they may belong to credentials or upstream responses.
        }
      }
      outcome = succeeded > 0 ? "synced" : "deferred";
      let interval = SYNC_INTERVAL_MS;
      if (outcome === "synced") {
        try { interval = await getSupplierSyncIntervalMs(SYNC_STATE_PROVIDER); } catch { /* keep default */ }
      }
      nextSyncMs = now + (outcome === "synced" ? interval : RETRY_INTERVAL_MS);
    }
  } catch {
    outcome = "deferred";
  } finally {
    await db.prepare(`UPDATE admin_supplier_sync_state SET next_sync_ms=?, leased_until=0
      WHERE provider=? AND leased_until=?`).run(nextSyncMs, SYNC_STATE_PROVIDER, leaseUntil).catch(() => undefined);
  }
  return outcome;
}

export function startHotkeySyncWorker() {
  const runtime = globalThis as typeof globalThis & { paofuHotkeySyncTimer?: NodeJS.Timeout };
  if (runtime.paofuHotkeySyncTimer) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await syncHotkeySnapshots();
    } catch {
      console.warn("Hotkey sync deferred");
    } finally {
      busy = false;
    }
  };
  runtime.paofuHotkeySyncTimer = setInterval(tick, TICK_MS);
  runtime.paofuHotkeySyncTimer.unref();
  void tick();
}

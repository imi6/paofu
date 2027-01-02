import "server-only";
import { getSavedApiHubCredentials } from "./admin-apihub-credentials";
import { saveAdminSupplierSnapshot } from "./admin-supplier-snapshots";
import { saveApiHubSuppliers } from "./apihub-suppliers";
import { apiHubAccountHash } from "./apihub-account";
import { readApiHubDownstream, type ApiHubDownstreamResult, type ApiHubDownstreamSupplier } from "./apihub-knife";
import { apiHubGuardCookieJar } from "./apihub-guard-cookie";
import { memberBykeyStationId } from "./binding-types";
import { displaySummary, type ExternalSummary } from "./external-summary";
import { saveBindingSnapshot, saveSnapshot } from "./external-snapshots";
import { getDatabase, type Database } from "./mysql";
import { getSupplierSyncIntervalMs } from "./supplier-sync-intervals";

// Every five minutes one worker pulls the org_admin downstream statement and refreshes
// each mapped member's sealed APIHub snapshot. The single state row holds the next due
// time and a lease so concurrent instances never query upstream at the same time.
export const APAIHUB_SYNC_INTERVAL_MS = 300_000;
const RETRY_INTERVAL_MS = 60_000;
const SYNC_LEASE_MS = 120_000;
const TICK_MS = 5_000;

export type ApiHubSyncOutcome = "synced" | "unconfigured" | "deferred" | "idle";

export type ApiHubBindingRow = {
  id: string;
  memberId: string;
  stationId: string;
  accountHash: string;
  reviewedAt: string | null;
  createdAt: string;
};

type PlannedSnapshot = { memberId: string; summary: ExternalSummary };
export type PlannedBindingSnapshot = {
  bindingId: string;
  memberId: string;
  stationId: string;
  summary: ExternalSummary;
};


type SnapshotWrite = () => Promise<void>;

async function saveSnapshotWrites(writes: readonly SnapshotWrite[]): Promise<number> {
  let failed = 0;
  for (const write of writes) {
    try {
      await write();
    } catch {
      failed++;
    }
  }
  return failed;
}

function bindingTime(value: unknown): number {
  if (typeof value !== "string") return -Infinity;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? -Infinity : parsed;
}

// Newest approved binding wins: review time, then creation time, then id for stability.
function isNewerBinding(candidate: ApiHubBindingRow, current: ApiHubBindingRow): boolean {
  const reviewed = bindingTime(candidate.reviewedAt);
  const reviewedCurrent = bindingTime(current.reviewedAt);
  if (reviewed !== reviewedCurrent) return reviewed > reviewedCurrent;
  const created = bindingTime(candidate.createdAt);
  const createdCurrent = bindingTime(current.createdAt);
  if (created !== createdCurrent) return created > createdCurrent;
  return candidate.id > current.id;
}

/**
 * Maps upstream downstream suppliers to members through their approved APIHub account
 * hashes. Only the member's newest approved binding may update their snapshot, so an
 * older secondary account never overwrites the account they currently use.
 */
export function planApiHubSnapshots(
  perSupplier: readonly ApiHubDownstreamSupplier[],
  bindings: readonly ApiHubBindingRow[],
  fetchedAt: string,
): PlannedSnapshot[] {
  const byHash = new Map<string, ApiHubBindingRow>();
  for (const binding of bindings) {
    if (typeof binding.id !== "string" || typeof binding.memberId !== "string" ||
        typeof binding.accountHash !== "string") continue;
    const current = byHash.get(binding.accountHash);
    if (!current || isNewerBinding(binding, current)) byHash.set(binding.accountHash, binding);
  }
  const newestByMember = new Map<string, ApiHubBindingRow>();
  for (const binding of byHash.values()) {
    const current = newestByMember.get(binding.memberId);
    if (!current || isNewerBinding(binding, current)) newestByMember.set(binding.memberId, binding);
  }

  const planned = new Map<string, PlannedSnapshot>();
  for (const supplier of perSupplier) {
    if (typeof supplier.username !== "string") continue;
    const binding = byHash.get(apiHubAccountHash(supplier.username));
    if (!binding || newestByMember.get(binding.memberId)?.id !== binding.id) continue;
    if (planned.has(binding.memberId)) continue;
    try {
      const summary = displaySummary("apihub", {
        username: supplier.username,
        totalUsd: supplier.totalUsd,
        settledUsd: supplier.settledUsd,
        unsettledUsd: supplier.unsettledUsd,
        entryCount: supplier.entryCount,
        fetchedAt,
      });
      planned.set(binding.memberId, { memberId: binding.memberId, summary });
    } catch {
      // Fail closed per supplier: never store a summary that cannot be validated and masked.
    }
  }
  return [...planned.values()].sort((left, right) =>
    left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0);
}

/**
 * Maps every approved binding account to its upstream supplier summary so any
 * bound platform can show its own linked account balance from the database.
 */
export function planApiHubBindingSnapshots(
  perSupplier: readonly ApiHubDownstreamSupplier[],
  bindings: readonly ApiHubBindingRow[],
  fetchedAt: string,
): PlannedBindingSnapshot[] {
  const byHash = new Map<string, ApiHubBindingRow>();
  for (const binding of bindings) {
    if (typeof binding.id !== "string" || typeof binding.memberId !== "string" ||
        typeof binding.stationId !== "string" || typeof binding.accountHash !== "string") continue;
    if (!byHash.has(binding.accountHash)) byHash.set(binding.accountHash, binding);
  }
  const planned = new Map<string, PlannedBindingSnapshot>();
  for (const supplier of perSupplier) {
    if (typeof supplier.username !== "string") continue;
    const binding = byHash.get(apiHubAccountHash(supplier.username));
    if (!binding || planned.has(binding.id)) continue;
    try {
      const summary = displaySummary("apihub", {
        username: supplier.username,
        totalUsd: supplier.totalUsd,
        settledUsd: supplier.settledUsd,
        unsettledUsd: supplier.unsettledUsd,
        entryCount: supplier.entryCount,
        fetchedAt,
      });
      planned.set(binding.id, {
        bindingId: binding.id,
        memberId: binding.memberId,
        stationId: binding.stationId,
        summary,
      });
    } catch {
      // Fail closed per supplier: never store a summary that cannot be validated and masked.
    }
  }
  return [...planned.values()].sort((left, right) =>
    left.bindingId < right.bindingId ? -1 : left.bindingId > right.bindingId ? 1 : 0);
}

/** Saves the full supplier directory and refreshes every mapped member/binding snapshot. */
export async function persistApiHubDownstream(result: ApiHubDownstreamResult): Promise<void> {
  const db = getDatabase();
  const bindings = await db.prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
    account_hash AS accountHash, reviewed_at AS reviewedAt, created_at AS createdAt
    FROM station_bindings WHERE status='approved' AND station_id<>?`).all<ApiHubBindingRow>(memberBykeyStationId);
  const planned = planApiHubSnapshots(result.perSupplier, bindings, result.summary.fetchedAt);
  const plannedBindings = planApiHubBindingSnapshots(result.perSupplier, bindings, result.summary.fetchedAt);
  await saveAdminSupplierSnapshot("apihub", result.summary);
  await saveApiHubSuppliers(result.perSupplier, result.summary.fetchedAt, result.summary.username);
  const failed = await saveSnapshotWrites([
    ...planned.map(plan => () => saveSnapshot(plan.memberId, plan.summary)),
    ...plannedBindings.map(plan => () => saveBindingSnapshot(plan.bindingId, plan.memberId, plan.stationId, plan.summary)),
  ]);
  if (failed) throw new Error("APIHub snapshot save failed");
}

async function refreshSnapshots(db: Database): Promise<"synced" | "unconfigured"> {
  const credentials = await getSavedApiHubCredentials();
  if (!credentials) return "unconfigured";
  const result = await readApiHubDownstream(credentials.username, credentials.password, undefined, undefined, apiHubGuardCookieJar);
  await persistApiHubDownstream(result);
  return "synced";
}

/** Claims the single-row lease and, when due, performs one upstream sync. */
export async function syncApiHubSnapshots(): Promise<ApiHubSyncOutcome> {
  const db = getDatabase();
  const now = Date.now();
  const leaseUntil = now + SYNC_LEASE_MS;
  await db.prepare(`INSERT IGNORE INTO apihub_sync_state (id, next_sync_ms, leased_until)
    VALUES (1, 0, 0)`).run();
  // The conditional UPDATE is the lease: while in flight both columns sit in the future,
  // so other instances skip and a crashed worker frees the lease after SYNC_LEASE_MS.
  const lease = await db.prepare(`UPDATE apihub_sync_state SET next_sync_ms=?, leased_until=?
    WHERE id=1 AND next_sync_ms<=? AND leased_until<=?`).run(leaseUntil, leaseUntil, now, now);
  if (lease.changes !== 1) return "idle";

  let outcome: ApiHubSyncOutcome;
  let nextSyncMs: number;
  try {
    outcome = await refreshSnapshots(db);
    // Failures and missing credentials retry sooner so a fix takes effect within a minute.
    let interval = APAIHUB_SYNC_INTERVAL_MS;
    if (outcome === "synced") {
      try { interval = await getSupplierSyncIntervalMs("apihub"); } catch { /* keep default */ }
    }
    nextSyncMs = now + (outcome === "synced" ? interval : RETRY_INTERVAL_MS);
  } catch {
    // Never log error details: they may belong to credentials, upstream or the supplier list.
    outcome = "deferred";
    nextSyncMs = now + RETRY_INTERVAL_MS;
    console.warn("APIHub sync deferred");
  }
  try {
    // Only the lease holder may reschedule; a stale worker cannot overwrite a newer lease.
    await db.prepare(`UPDATE apihub_sync_state SET next_sync_ms=?, leased_until=0
      WHERE id=1 AND leased_until=?`).run(nextSyncMs, leaseUntil);
  } catch {
    console.warn("APIHub sync deferred");
  }
  return outcome;
}

export function startApiHubSyncWorker() {
  const runtime = globalThis as typeof globalThis & { paofuApiHubSyncTimer?: NodeJS.Timeout };
  if (runtime.paofuApiHubSyncTimer) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await syncApiHubSnapshots();
    } catch {
      console.warn("APIHub sync deferred");
    } finally {
      busy = false;
    }
  };
  runtime.paofuApiHubSyncTimer = setInterval(tick, TICK_MS);
  runtime.paofuApiHubSyncTimer.unref();
  void tick();
}

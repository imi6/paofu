import "server-only";

import { randomUUID } from "node:crypto";
import { getSavedSupplierCredentials } from "./admin-supplier-credentials";
import { apiHubAccountHash, g1AccountHash, kangarooAccountHash, supperAccountHash, tmdAccountHash } from "./apihub-account";
import {
  formatAutoProvisionUsername,
  maxAutoProvisionSequence as maxSequence,
  nextAutoProvisionUsername,
} from "./auto-provision-names";
import { open, seal } from "./field-vault.cjs";
import { saveAutoProvisionedSeat } from "./inventory";
import { getDatabase } from "./mysql";
import { openTmdProvisionClient, TmdError, type TmdProvisionClient } from "./tmd";

const TICK_MS = 5_000;
const LEASE_MS = 180_000;
const IDLE_RECHECK_MS = 15_000;
const RETRY_INTERVAL_MS = 60_000;
const MAX_CREATE_PER_RUN = 5;
const MAX_TARGET_STOCK = 500;
const MAX_PENDING_PER_RUN = 10;

export type TmdAutoProvisionOutcome =
  | "idle" | "provisioned" | "completed" | "paused" | "above_target" | "unconfigured" | "error";

export interface TmdAutoProvisionConfigRow {
  stationId: string;
  enabled: boolean;
  targetStock: number;
  usernamePrefix: string;
  mode: string;
  nextRunMs: number;
  leasedUntil: number;
  leaseToken: string;
  lastStatus: string;
  lastError: string;
  lastRunAt: string | null;
  lastCreatedAt: string | null;
}

type RawConfigRow = {
  stationId: string;
  enabled: number | boolean;
  targetStock: number;
  usernamePrefix: string;
  mode: string;
  nextRunMs: string | number;
  leasedUntil: string | number;
  leaseToken: string;
  lastStatus: string;
  lastError: string;
  lastRunAt: string | null;
  lastCreatedAt: string | null;
};

type PendingJob = {
  id: string;
  stationId: string;
  usernameHash: string;
  credentialBox: Buffer;
  createdAt: string;
};

type JobCredentials = { name: string; username?: string; password?: string };

const jobContext = (id: string, stationId: string) =>
  JSON.stringify(["inventory-tmd-auto-provision-job", id, stationId]);

function readRawConfig(row: RawConfigRow | undefined): TmdAutoProvisionConfigRow | null {
  if (!row) return null;
  return {
    stationId: row.stationId,
    enabled: Boolean(row.enabled),
    targetStock: Number(row.targetStock),
    usernamePrefix: row.usernamePrefix,
    mode: row.mode,
    nextRunMs: Number(row.nextRunMs),
    leasedUntil: Number(row.leasedUntil),
    leaseToken: row.leaseToken,
    lastStatus: row.lastStatus,
    lastError: row.lastError,
    lastRunAt: row.lastRunAt,
    lastCreatedAt: row.lastCreatedAt,
  };
}

async function readConfig(stationId: string): Promise<TmdAutoProvisionConfigRow | null> {
  const row = await getDatabase().prepare(`
    SELECT a.station_id AS stationId, a.enabled, a.target_stock AS targetStock,
      a.username_prefix AS usernamePrefix, COALESCE(i.mode, 'paused') AS mode,
      a.next_run_ms AS nextRunMs, a.leased_until AS leasedUntil, a.lease_token AS leaseToken,
      a.last_status AS lastStatus, a.last_error AS lastError,
      a.last_run_at AS lastRunAt, a.last_created_at AS lastCreatedAt
    FROM station_tmd_auto_provision a
    LEFT JOIN station_inventory i ON i.station_id = a.station_id
    WHERE a.station_id = ?
  `).get<RawConfigRow>(stationId);
  return readRawConfig(row);
}

async function stockSnapshot(stationId: string): Promise<{ available: number; pending: number }> {
  const row = await getDatabase().prepare(`
    SELECT
      (SELECT COUNT(*) FROM inventory_seats WHERE available_station_id = ?) AS available,
      (SELECT COUNT(*) FROM inventory_tmd_auto_provision_jobs
        WHERE station_id = ? AND status = 'pending') AS pending
  `).get<{ available: number; pending: number }>(stationId, stationId);
  return { available: Number(row?.available ?? 0), pending: Number(row?.pending ?? 0) };
}

async function listPendingJobs(stationId: string): Promise<PendingJob[]> {
  return await getDatabase().prepare(`
    SELECT id, station_id AS stationId, username_hash AS usernameHash,
      credential_box AS credentialBox, created_at AS createdAt
    FROM inventory_tmd_auto_provision_jobs
    WHERE station_id = ? AND status = 'pending'
    ORDER BY created_at, id LIMIT ?
  `).all<PendingJob>(stationId, MAX_PENDING_PER_RUN);
}

function readJobCredentials(job: PendingJob): JobCredentials | null {
  try {
    const plain = open(job.credentialBox, jobContext(job.id, job.stationId));
    try {
      const value = JSON.parse(plain.toString("utf8")) as unknown;
      if (!value || typeof value !== "object" || Array.isArray(value)) return null;
      const row = value as Record<string, unknown>;
      if (typeof row.name !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(row.name)) return null;
      if (row.username === undefined && row.password === undefined) {
        return tmdAccountHash(row.name) === job.usernameHash ? { name: row.name } : null;
      }
      if (typeof row.username !== "string" || typeof row.password !== "string") return null;
      if (!/^[A-Za-z0-9._%+@-]{1,128}$/.test(row.username) || !row.password || row.password.length > 256 ||
          /[\p{Cc}\p{Cf}]/u.test(row.password)) return null;
      if (tmdAccountHash(row.username) !== job.usernameHash) return null;
      return { name: row.name, username: row.username, password: row.password };
    } finally { plain.fill(0); }
  } catch {
    return null;
  }
}

function sealJobCredentials(job: PendingJob, credentials: JobCredentials): Buffer {
  const plain = Buffer.from(JSON.stringify(credentials), "utf8");
  try {
    return seal(plain, jobContext(job.id, job.stationId));
  } finally { plain.fill(0); }
}

async function deleteJob(job: PendingJob): Promise<void> {
  await getDatabase().prepare("DELETE FROM inventory_tmd_auto_provision_jobs WHERE id = ? AND station_id = ?")
    .run(job.id, job.stationId);
}

async function insertJob(stationId: string, name: string, nowIso: string): Promise<PendingJob | null> {
  const id = randomUUID();
  const placeholder: PendingJob = { id, stationId, usernameHash: tmdAccountHash(name), credentialBox: Buffer.alloc(0), createdAt: nowIso };
  const credentialBox = sealJobCredentials(placeholder, { name });
  const usernameHash = placeholder.usernameHash;
  try {
    await getDatabase().prepare(`
      INSERT INTO inventory_tmd_auto_provision_jobs
        (id, station_id, username_hash, credential_box, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)
    `).run(id, stationId, usernameHash, credentialBox, nowIso, nowIso);
  } catch (error) {
    if ((error as { code?: string }).code === "ER_DUP_ENTRY") return null;
    throw error;
  }
  return { id, stationId, usernameHash, credentialBox, createdAt: nowIso };
}

async function updateJobCredentials(
  job: PendingJob,
  credentials: Required<JobCredentials>,
  nowIso: string,
): Promise<PendingJob> {
  const usernameHash = tmdAccountHash(credentials.username);
  const credentialBox = sealJobCredentials(job, credentials);
  await getDatabase().prepare(`
    UPDATE inventory_tmd_auto_provision_jobs
    SET username_hash = ?, credential_box = ?, updated_at = ?
    WHERE id = ? AND station_id = ?
  `).run(usernameHash, credentialBox, nowIso, job.id, job.stationId);
  return { ...job, usernameHash, credentialBox };
}

async function usernameIsFree(username: string): Promise<boolean> {
  const tmdHash = tmdAccountHash(username);
  const supperHash = supperAccountHash(username);
  const kangarooHash = kangarooAccountHash(username);
  const apiHash = apiHubAccountHash(username);
  const g1Hash = g1AccountHash(username);
  const found = await getDatabase().prepare(`
    SELECT 1 AS found FROM inventory_seat_credentials WHERE account_hash IN (?, ?, ?, ?, ?)
    UNION ALL
    SELECT 1 AS found FROM station_bindings WHERE account_hash IN (?, ?, ?, ?, ?) AND status IN ('pending', 'approved')
    UNION ALL
    SELECT 1 AS found FROM inventory_tmd_auto_provision_jobs WHERE username_hash = ?
    UNION ALL
    SELECT 1 AS found FROM inventory_supper_auto_provision_jobs WHERE username_hash = ?
    UNION ALL
    SELECT 1 AS found FROM inventory_kangaroo_auto_provision_jobs WHERE username_hash = ?
    UNION ALL
    SELECT 1 AS found FROM inventory_apihub_auto_provision_jobs WHERE username_hash = ?
    UNION ALL
    SELECT 1 AS found FROM inventory_auto_provision_jobs WHERE username_hash = ?
    LIMIT 1
  `).get(tmdHash, supperHash, kangarooHash, apiHash, g1Hash, tmdHash, supperHash, kangarooHash, apiHash, g1Hash,
    tmdHash, supperHash, kangarooHash, apiHash, g1Hash);
  return !found;
}

async function nextFreeName(prefix: string, taken: Set<string>): Promise<string | null> {
  let candidate = nextAutoProvisionUsername(prefix, taken);
  for (let attempt = 0; candidate && attempt < 1000; attempt++) {
    const normalized = candidate.toLowerCase();
    if (!taken.has(normalized) && await usernameIsFree(candidate)) {
      taken.add(normalized);
      return candidate;
    }
    const sequence = Number(candidate.slice(prefix.length));
    candidate = sequence >= maxSequence ? null : formatAutoProvisionUsername(prefix, sequence + 1);
  }
  return null;
}

async function finalizeJob(
  job: PendingJob,
  credentials: { username: string; password: string },
  nowIso: string,
): Promise<"created" | "exists"> {
  const result = await saveAutoProvisionedSeat(
    job.stationId, credentials.username, credentials.password, nowIso, "tmd",
  );
  await deleteJob(job);
  return result;
}

async function acquireLease(stationId: string): Promise<{ token: string; leasedUntil: number } | null> {
  const now = Date.now();
  const leasedUntil = now + LEASE_MS;
  const token = randomUUID();
  const result = await getDatabase().prepare(`
    UPDATE station_tmd_auto_provision
    SET leased_until = ?, lease_token = ?, last_status = 'running', last_run_at = ?
    WHERE station_id = ? AND next_run_ms <= ? AND leased_until <= ?
  `).run(leasedUntil, token, new Date(now).toISOString(), stationId, now, now);
  return result.changes === 1 ? { token, leasedUntil } : null;
}

async function releaseLease(
  stationId: string,
  token: string,
  nextRunMs: number,
  status: string,
  error: string,
  created: boolean,
  stop: boolean,
): Promise<void> {
  const nowIso = new Date().toISOString();
  await getDatabase().prepare(`
    UPDATE station_tmd_auto_provision
    SET leased_until = 0, lease_token = '', next_run_ms = ?,
      enabled = CASE WHEN ? = 1 THEN 0 ELSE enabled END,
      last_status = ?, last_error = ?,
      last_created_at = CASE WHEN ? = 1 THEN ? ELSE last_created_at END,
      updated_at = ?
    WHERE station_id = ? AND lease_token = ?
  `).run(nextRunMs, stop ? 1 : 0, status, error, created ? 1 : 0, nowIso, nowIso, stationId, token);
}

function errorCodeOf(error: unknown): string {
  if (error instanceof TmdError) return error.code;
  return "unavailable";
}

/**
 * Reconciles one TMD station: finalizes pending upstream-created accounts first,
 * then creates child vendor accounts until the target unassigned stock is reached.
 * TMD generates the login and initial password on creation, so the job stores the
 * server-returned credentials immediately after the create call.
 */
export async function provisionTmdStation(stationId: string): Promise<TmdAutoProvisionOutcome> {
  const lease = await acquireLease(stationId);
  if (!lease) return "idle";

  let created = 0;

  const finish = async (
    finalStatus: TmdAutoProvisionOutcome,
    finalError: string,
    retryDelay?: number,
  ): Promise<TmdAutoProvisionOutcome> => {
    const stop = finalStatus === "completed" || finalStatus === "above_target";
    const delay = stop ? 0
      : finalStatus === "error" || finalStatus === "unconfigured"
        ? RETRY_INTERVAL_MS
        : finalStatus === "provisioned" ? (retryDelay ?? TICK_MS)
          : IDLE_RECHECK_MS;
    try {
      await releaseLease(stationId, lease.token, Date.now() + delay, finalStatus, finalError, created > 0, stop);
    } catch {
      // A missing config row (station deleted) or lost lease needs no further action.
    }
    return finalStatus;
  };

  try {
    const config = await readConfig(stationId);
    if (!config) return await finish("idle", "");
    const pending = await listPendingJobs(stationId);
    if (!config.enabled && pending.length === 0) return await finish("idle", "");
    const stationOpen = config.enabled && config.mode === "open";
    if (!stationOpen && pending.length === 0) return await finish(config.enabled ? "paused" : "idle", "");

    const credentials = await getSavedSupplierCredentials("tmd");
    if (!credentials) return await finish("unconfigured", "");

    const initialStock = await stockSnapshot(stationId);
    if (!config.enabled && initialStock.pending === 0) return await finish("idle", "");

    let client: TmdProvisionClient | null = null;
    const getClient = async () => {
      if (!client) client = await openTmdProvisionClient(credentials.username, credentials.password);
      return client;
    };
    const children = (await (await getClient()).listChildren()).children;
    const existingNames = new Set<string>();
    for (const child of children) {
      if (child.name) existingNames.add(child.name.toLowerCase());
      existingNames.add(child.login.toLowerCase());
    }

    // 1. Finalize or retry accounts that were staged before an earlier interruption.
    for (const job of pending) {
      const jobCredentials = readJobCredentials(job);
      if (!jobCredentials) {
        await deleteJob(job);
        continue;
      }
      if (jobCredentials.username && jobCredentials.password) {
        if (await finalizeJob(job, { username: jobCredentials.username, password: jobCredentials.password }, new Date().toISOString()) === "created") created++;
        continue;
      }
      const normalized = jobCredentials.name.toLowerCase();
      const existing = children.find(child => child.name.toLowerCase() === normalized);
      if (existing) {
        // The upstream account exists but its initial password was never stored.
        await deleteJob(job);
        continue;
      }
      if (!stationOpen) {
        await deleteJob(job);
        continue;
      }
      try {
        const result = await (await getClient()).createChild({ name: jobCredentials.name });
        const updated = await updateJobCredentials(job, {
          name: jobCredentials.name, username: result.username, password: result.password,
        }, new Date().toISOString());
        existingNames.add(result.username.toLowerCase());
        existingNames.add(normalized);
        if (await finalizeJob(updated, result, new Date().toISOString()) === "created") created++;
      } catch (createError) {
        if (createError instanceof TmdError && createError.code === "conflict") {
          const refreshed = await (await getClient()).listChildren();
          if (refreshed.children.some(child => child.name.toLowerCase() === normalized)) {
            await deleteJob(job);
            continue;
          }
          throw createError;
        }
        if (createError instanceof TmdError && createError.code === "rejected") {
          await deleteJob(job);
          return await finish("error", "rejected");
        }
        if (createError instanceof TmdError && createError.code === "forbidden") {
          await deleteJob(job);
          return await finish("error", "forbidden");
        }
        throw createError;
      }
    }

    // 2. Replenish new seats only while claims are open and still below target.
    if (stationOpen) {
      let createdThisRun = 0;
      for (;;) {
        if (createdThisRun >= MAX_CREATE_PER_RUN) break;
        const current = await readConfig(stationId);
        if (!current || !current.enabled || current.mode !== "open" || current.targetStock > MAX_TARGET_STOCK) break;
        const stock = await stockSnapshot(stationId);
        if (stock.available + stock.pending >= current.targetStock) break;
        const name = await nextFreeName(current.usernamePrefix, existingNames);
        if (!name) return await finish("error", "username");
        const job = await insertJob(stationId, name, new Date().toISOString());
        if (!job) continue;
        try {
          const result = await (await getClient()).createChild({ name });
          const updated = await updateJobCredentials(job, {
            name, username: result.username, password: result.password,
          }, new Date().toISOString());
          await finalizeJob(updated, result, new Date().toISOString());
          existingNames.add(name.toLowerCase());
          existingNames.add(result.username.toLowerCase());
          created++;
          createdThisRun++;
        } catch (createError) {
          if (createError instanceof TmdError && createError.code === "conflict") {
            const refreshed = await (await getClient()).listChildren();
            const existing = refreshed.children.find(child => child.name.toLowerCase() === name.toLowerCase());
            if (existing) existingNames.add(existing.name.toLowerCase());
            await deleteJob(job);
            continue;
          }
          if (createError instanceof TmdError && createError.code === "rejected") {
            await deleteJob(job);
            return await finish("error", "rejected");
          }
          if (createError instanceof TmdError && createError.code === "forbidden") {
            await deleteJob(job);
            return await finish("error", "forbidden");
          }
          // Keep the staged job so the next run can reconcile after transient failures.
          throw createError;
        }
      }
    }

    const finalStock = await stockSnapshot(stationId);
    const finalConfig = await readConfig(stationId);
    if (finalConfig?.enabled && finalConfig.mode !== "open") {
      return await finish("paused", "");
    }
    if (finalConfig?.enabled) {
      if (finalStock.available + finalStock.pending >= finalConfig.targetStock) {
        if (finalStock.available > finalConfig.targetStock && created === 0) {
          return await finish("above_target", "");
        }
        return await finish("completed", "");
      }
      if (created > 0) {
        return await finish("provisioned", "", TICK_MS);
      }
    }
    if (created > 0) {
      return await finish("provisioned", "", IDLE_RECHECK_MS);
    }
    return await finish("idle", "");
  } catch (caught) {
    return await finish("error", errorCodeOf(caught));
  }
}

/** Processes enabled TMD stations and any station with an unfinished staged account. */
export async function provisionDueTmdStations(): Promise<Record<string, TmdAutoProvisionOutcome>> {
  const now = Date.now();
  const rows = await getDatabase().prepare(`
    SELECT a.station_id AS stationId FROM station_tmd_auto_provision a
    WHERE (a.enabled = 1 OR EXISTS (
        SELECT 1 FROM inventory_tmd_auto_provision_jobs j
        WHERE j.station_id = a.station_id AND j.status = 'pending'))
      AND a.next_run_ms <= ? AND a.leased_until <= ?
    ORDER BY a.next_run_ms, a.station_id
    LIMIT 10
  `).all<{ stationId: string }>(now, now);
  const result: Record<string, TmdAutoProvisionOutcome> = {};
  for (const row of rows) {
    try {
      result[row.stationId] = await provisionTmdStation(row.stationId);
    } catch {
      result[row.stationId] = "error";
    }
  }
  return result;
}

export function startTmdAutoProvisionWorker() {
  const runtime = globalThis as typeof globalThis & { paofuTmdAutoProvisionTimer?: NodeJS.Timeout };
  if (runtime.paofuTmdAutoProvisionTimer) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await provisionDueTmdStations();
    } catch {
      // Never log details: upstream errors may relate to credentials or responses.
      console.warn("TMD auto-provision deferred");
    } finally {
      busy = false;
    }
  };
  runtime.paofuTmdAutoProvisionTimer = setInterval(tick, TICK_MS);
  runtime.paofuTmdAutoProvisionTimer.unref();
  void tick();
}

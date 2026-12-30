import "server-only";

import { randomUUID } from "node:crypto";
import { getSavedSupplierCredentials } from "./admin-supplier-credentials";
import { gateway8088AccountHash } from "./apihub-account";
import {
  formatAutoProvisionUsername,
  generateAutoProvisionPassword,
  maxAutoProvisionSequence as maxSequence,
  nextAutoProvisionUsername,
} from "./auto-provision-names";
import { autoProvisionUsernameIsFree } from "./auto-provision-username";
import { open, seal } from "./field-vault.cjs";
import { Gateway8088Error, openGateway8088ProvisionClient, type Gateway8088ProvisionClient } from "./8088";
import { saveAutoProvisionedSeat } from "./inventory";
import { getDatabase } from "./mysql";

const TICK_MS = 5_000;
const LEASE_MS = 180_000;
const IDLE_RECHECK_MS = 15_000;
const RETRY_INTERVAL_MS = 60_000;
const MAX_CREATE_PER_RUN = 5;
const MAX_TARGET_STOCK = 500;
const MAX_PENDING_PER_RUN = 10;
const MAX_CONFLICT_ATTEMPTS_PER_RUN = 50;

export type Gateway8088AutoProvisionOutcome =
  | "idle" | "provisioned" | "completed" | "paused" | "above_target" | "unconfigured" | "error";

export interface Gateway8088AutoProvisionConfigRow {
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

type JobCredentials = { username: string; password: string };

const jobContext = (id: string, stationId: string) =>
  JSON.stringify(["inventory-8088-auto-provision-job", id, stationId]);

function readRawConfig(row: RawConfigRow | undefined): Gateway8088AutoProvisionConfigRow | null {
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

async function readConfig(stationId: string): Promise<Gateway8088AutoProvisionConfigRow | null> {
  const row = await getDatabase().prepare(`
    SELECT a.station_id AS stationId, a.enabled, a.target_stock AS targetStock,
      a.username_prefix AS usernamePrefix, COALESCE(i.mode, 'paused') AS mode,
      a.next_run_ms AS nextRunMs, a.leased_until AS leasedUntil, a.lease_token AS leaseToken,
      a.last_status AS lastStatus, a.last_error AS lastError,
      a.last_run_at AS lastRunAt, a.last_created_at AS lastCreatedAt
    FROM station_8088_auto_provision a
    LEFT JOIN station_inventory i ON i.station_id = a.station_id
    WHERE a.station_id = ?
  `).get<RawConfigRow>(stationId);
  return readRawConfig(row);
}

async function stockSnapshot(stationId: string): Promise<{ available: number; pending: number }> {
  const row = await getDatabase().prepare(`
    SELECT
      (SELECT COUNT(*) FROM inventory_seats WHERE available_station_id = ?) AS available,
      (SELECT COUNT(*) FROM inventory_8088_auto_provision_jobs
        WHERE station_id = ? AND status = 'pending') AS pending
  `).get<{ available: number; pending: number }>(stationId, stationId);
  return { available: Number(row?.available ?? 0), pending: Number(row?.pending ?? 0) };
}

async function listPendingJobs(stationId: string): Promise<PendingJob[]> {
  return await getDatabase().prepare(`
    SELECT id, station_id AS stationId, username_hash AS usernameHash,
      credential_box AS credentialBox, created_at AS createdAt
    FROM inventory_8088_auto_provision_jobs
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
      if (typeof row.username !== "string" || typeof row.password !== "string") return null;
      if (!/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(row.username) ||
          row.password.length < 8 || row.password.length > 128 ||
          /[\x00-\x1f\x7f]/.test(row.password) || row.password.trim().length < 8) return null;
      if (gateway8088AccountHash(row.username) !== job.usernameHash) return null;
      return { username: row.username, password: row.password };
    } finally { plain.fill(0); }
  } catch {
    return null;
  }
}

async function deleteJob(job: PendingJob): Promise<void> {
  await getDatabase().prepare("DELETE FROM inventory_8088_auto_provision_jobs WHERE id = ? AND station_id = ?")
    .run(job.id, job.stationId);
}

async function insertJob(stationId: string, username: string, password: string, nowIso: string): Promise<PendingJob | null> {
  const id = randomUUID();
  const plain = Buffer.from(JSON.stringify({ username, password }), "utf8");
  let credentialBox: Buffer;
  try {
    credentialBox = seal(plain, jobContext(id, stationId));
  } finally { plain.fill(0); }
  const usernameHash = gateway8088AccountHash(username);
  try {
    await getDatabase().prepare(`
      INSERT INTO inventory_8088_auto_provision_jobs
        (id, station_id, username_hash, credential_box, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)
    `).run(id, stationId, usernameHash, credentialBox, nowIso, nowIso);
  } catch (error) {
    if ((error as { code?: string }).code === "ER_DUP_ENTRY") return null;
    throw error;
  }
  return { id, stationId, usernameHash, credentialBox, createdAt: nowIso };
}

async function usernameIsFree(username: string): Promise<boolean> {
  return autoProvisionUsernameIsFree(username);
}

async function nextFreeUsername(prefix: string, taken: Set<string>): Promise<string | null> {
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
  credentials: JobCredentials,
  nowIso: string,
): Promise<"created" | "exists"> {
  const result = await saveAutoProvisionedSeat(
    job.stationId, credentials.username, credentials.password, nowIso, "8088",
  );
  await deleteJob(job);
  return result;
}

async function acquireLease(stationId: string): Promise<{ token: string; leasedUntil: number } | null> {
  const now = Date.now();
  const leasedUntil = now + LEASE_MS;
  const token = randomUUID();
  const result = await getDatabase().prepare(`
    UPDATE station_8088_auto_provision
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
    UPDATE station_8088_auto_provision
    SET leased_until = 0, lease_token = '', next_run_ms = ?,
      enabled = CASE WHEN ? = 1 THEN 0 ELSE enabled END,
      last_status = ?, last_error = ?,
      last_created_at = CASE WHEN ? = 1 THEN ? ELSE last_created_at END,
      updated_at = ?
    WHERE station_id = ? AND lease_token = ?
  `).run(nextRunMs, stop ? 1 : 0, status, error, created ? 1 : 0, nowIso, nowIso, stationId, token);
}

function errorCodeOf(error: unknown): string {
  if (error instanceof Gateway8088Error) return error.code;
  return "unavailable";
}

function memberExists(client: Gateway8088ProvisionClient, username: string): Promise<boolean> {
  return client.listMembers().then(listed => {
    const normalized = username.toLowerCase();
    return listed.usernames.some(name => name.toLowerCase() === normalized);
  });
}

/**
 * Reconciles one 8088 station: finalizes pending accounts first, then creates
 * principal members under the saved supplier account until the target stock is reached.
 */
export async function provisionGateway8088Station(stationId: string): Promise<Gateway8088AutoProvisionOutcome> {
  const lease = await acquireLease(stationId);
  if (!lease) return "idle";

  let created = 0;

  const finish = async (
    finalStatus: Gateway8088AutoProvisionOutcome,
    finalError: string,
    retryDelay?: number,
  ): Promise<Gateway8088AutoProvisionOutcome> => {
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

    const credentials = await getSavedSupplierCredentials("8088");
    if (!credentials) return await finish("unconfigured", "");

    const initialStock = await stockSnapshot(stationId);
    if (!config.enabled && initialStock.pending === 0) return await finish("idle", "");

    let client: Gateway8088ProvisionClient | null = null;
    const getClient = async () => {
      if (!client) client = await openGateway8088ProvisionClient(credentials.username, credentials.password);
      return client;
    };

    const existingNames = new Set<string>();
    const taken = new Set<string>();

    // 1. Finalize or retry accounts that were staged before an earlier interruption.
    if (pending.length > 0) {
      const listed = await (await getClient()).listMembers();
      for (const name of listed.usernames) existingNames.add(name.toLowerCase());
    }
    for (const job of pending) {
      const jobCredentials = readJobCredentials(job);
      if (!jobCredentials) {
        await deleteJob(job);
        continue;
      }
      const normalized = jobCredentials.username.toLowerCase();
      let exists = existingNames.has(normalized);
      if (!exists) {
        if (!stationOpen) {
          await deleteJob(job);
          continue;
        }
        try {
          await (await getClient()).createMember({
            username: jobCredentials.username,
            password: jobCredentials.password,
            displayName: jobCredentials.username,
          });
          exists = true;
          existingNames.add(normalized);
        } catch (createError) {
          if (createError instanceof Gateway8088Error && createError.code === "conflict") {
            exists = await memberExists(await getClient(), jobCredentials.username);
            if (!exists) {
              await deleteJob(job);
              continue;
            }
            existingNames.add(normalized);
          } else if (createError instanceof Gateway8088Error && createError.code === "rejected") {
            await deleteJob(job);
            return await finish("error", "rejected");
          } else if (createError instanceof Gateway8088Error && createError.code === "forbidden") {
            await deleteJob(job);
            return await finish("error", "forbidden");
          } else {
            throw createError;
          }
        }
      }
      if (exists && await finalizeJob(job, jobCredentials, new Date().toISOString()) === "created") created++;
    }

    // 2. Replenish new seats only while claims are open and still below target.
    if (stationOpen) {
      let createdThisRun = 0;
      let conflictAttempts = 0;
      let listedAll = false;
      for (;;) {
        if (createdThisRun >= MAX_CREATE_PER_RUN) break;
        const current = await readConfig(stationId);
        if (!current || !current.enabled || current.mode !== "open" || current.targetStock > MAX_TARGET_STOCK) break;
        const stock = await stockSnapshot(stationId);
        if (stock.available + stock.pending >= current.targetStock) break;
        if (!listedAll) {
          const listed = await (await getClient()).listMembers();
          for (const name of listed.usernames) existingNames.add(name.toLowerCase());
          listedAll = true;
        }
        for (const name of existingNames) taken.add(name.toLowerCase());
        const username = await nextFreeUsername(current.usernamePrefix, taken);
        if (!username) return await finish("error", "username");
        const password = generateAutoProvisionPassword(12);
        const job = await insertJob(stationId, username, password, new Date().toISOString());
        if (!job) continue;
        try {
          await (await getClient()).createMember({ username, password, displayName: username });
          await finalizeJob(job, { username, password }, new Date().toISOString());
          existingNames.add(username.toLowerCase());
          created++;
          createdThisRun++;
        } catch (createError) {
          if (createError instanceof Gateway8088Error && createError.code === "conflict") {
            await deleteJob(job);
            existingNames.add(username.toLowerCase());
            if (++conflictAttempts >= MAX_CONFLICT_ATTEMPTS_PER_RUN) {
              return await finish("error", "conflict");
            }
            continue;
          }
          if (createError instanceof Gateway8088Error && createError.code === "rejected") {
            await deleteJob(job);
            return await finish("error", "rejected");
          }
          if (createError instanceof Gateway8088Error && createError.code === "forbidden") {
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

/** Processes enabled 8088 stations and any station with an unfinished staged account. */
export async function provisionDueGateway8088Stations(): Promise<Record<string, Gateway8088AutoProvisionOutcome>> {
  const now = Date.now();
  const rows = await getDatabase().prepare(`
    SELECT a.station_id AS stationId FROM station_8088_auto_provision a
    WHERE (a.enabled = 1 OR EXISTS (
        SELECT 1 FROM inventory_8088_auto_provision_jobs j
        WHERE j.station_id = a.station_id AND j.status = 'pending'))
      AND a.next_run_ms <= ? AND a.leased_until <= ?
    ORDER BY a.next_run_ms, a.station_id
    LIMIT 10
  `).all<{ stationId: string }>(now, now);
  const result: Record<string, Gateway8088AutoProvisionOutcome> = {};
  for (const row of rows) {
    try {
      result[row.stationId] = await provisionGateway8088Station(row.stationId);
    } catch {
      result[row.stationId] = "error";
    }
  }
  return result;
}

export function startGateway8088AutoProvisionWorker() {
  const runtime = globalThis as typeof globalThis & { paofuGateway8088AutoProvisionTimer?: NodeJS.Timeout };
  if (runtime.paofuGateway8088AutoProvisionTimer) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await provisionDueGateway8088Stations();
    } catch {
      // Never log details: upstream errors may relate to credentials or responses.
      console.warn("8088 auto-provision deferred");
    } finally {
      busy = false;
    }
  };
  runtime.paofuGateway8088AutoProvisionTimer = setInterval(tick, TICK_MS);
  runtime.paofuGateway8088AutoProvisionTimer.unref();
  void tick();
}

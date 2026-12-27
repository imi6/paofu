import "server-only";

import { randomUUID } from "node:crypto";
import { getSavedSupplierCredentials } from "./admin-supplier-credentials";
import { bykeyAccountHash } from "./apihub-account";
import {
  formatAutoProvisionUsername,
  generateAutoProvisionPassword,
  maxAutoProvisionSequence as maxSequence,
  nextAutoProvisionUsername,
} from "./auto-provision-names";
import { autoProvisionUsernameIsFree } from "./auto-provision-username";
import { BykeyError, openBykeyProvisionClient, type BykeyProvisionClient } from "./bykey";
import { open, seal } from "./field-vault.cjs";
import { saveAutoProvisionedSeat } from "./inventory";
import { getDatabase } from "./mysql";
import { YesCaptchaConfigError, type YesCaptchaConfig } from "./yescaptcha-config";
import { getYesCaptchaConfig } from "./yescaptcha-settings";

const TICK_MS = 5_000;
const LEASE_MS = 180_000;
const IDLE_RECHECK_MS = 15_000;
const RETRY_INTERVAL_MS = 60_000;
const MAX_CREATE_PER_RUN = 5;
const MAX_TARGET_STOCK = 500;
const MAX_PENDING_PER_RUN = 10;
const MAX_CONFLICT_ATTEMPTS_PER_RUN = 50;

export type BykeyAutoProvisionOutcome =
  | "idle" | "provisioned" | "completed" | "paused" | "above_target" | "unconfigured" | "error";

export interface BykeyAutoProvisionConfigRow {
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
  JSON.stringify(["inventory-bykey-auto-provision-job", id, stationId]);

function readRawConfig(row: RawConfigRow | undefined): BykeyAutoProvisionConfigRow | null {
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

async function readConfig(stationId: string): Promise<BykeyAutoProvisionConfigRow | null> {
  const row = await getDatabase().prepare(`
    SELECT a.station_id AS stationId, a.enabled, a.target_stock AS targetStock,
      a.username_prefix AS usernamePrefix, COALESCE(i.mode, 'paused') AS mode,
      a.next_run_ms AS nextRunMs, a.leased_until AS leasedUntil, a.lease_token AS leaseToken,
      a.last_status AS lastStatus, a.last_error AS lastError,
      a.last_run_at AS lastRunAt, a.last_created_at AS lastCreatedAt
    FROM station_bykey_auto_provision a
    LEFT JOIN station_inventory i ON i.station_id = a.station_id
    WHERE a.station_id = ?
  `).get<RawConfigRow>(stationId);
  return readRawConfig(row);
}

async function stockSnapshot(stationId: string): Promise<{ available: number; pending: number }> {
  const row = await getDatabase().prepare(`
    SELECT
      (SELECT COUNT(*) FROM inventory_seats WHERE available_station_id = ?) AS available,
      (SELECT COUNT(*) FROM inventory_bykey_auto_provision_jobs
        WHERE station_id = ? AND status = 'pending') AS pending
  `).get<{ available: number; pending: number }>(stationId, stationId);
  return { available: Number(row?.available ?? 0), pending: Number(row?.pending ?? 0) };
}

async function listPendingJobs(stationId: string): Promise<PendingJob[]> {
  return await getDatabase().prepare(`
    SELECT id, station_id AS stationId, username_hash AS usernameHash,
      credential_box AS credentialBox, created_at AS createdAt
    FROM inventory_bykey_auto_provision_jobs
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
      if (!/^[A-Za-z0-9_.@-]{2,64}$/.test(row.username) || row.password.length < 15 || row.password.length > 128 ||
          /[\x00-\x1f\x7f]/.test(row.password) || row.password.trim().length < 15) return null;
      if (bykeyAccountHash(row.username) !== job.usernameHash) return null;
      return { username: row.username, password: row.password };
    } finally { plain.fill(0); }
  } catch {
    return null;
  }
}

async function deleteJob(job: PendingJob): Promise<void> {
  await getDatabase().prepare("DELETE FROM inventory_bykey_auto_provision_jobs WHERE id = ? AND station_id = ?")
    .run(job.id, job.stationId);
}

async function insertJob(stationId: string, username: string, password: string, nowIso: string): Promise<PendingJob | null> {
  const id = randomUUID();
  const plain = Buffer.from(JSON.stringify({ username, password }), "utf8");
  let credentialBox: Buffer;
  try {
    credentialBox = seal(plain, jobContext(id, stationId));
  } finally { plain.fill(0); }
  const usernameHash = bykeyAccountHash(username);
  try {
    await getDatabase().prepare(`
      INSERT INTO inventory_bykey_auto_provision_jobs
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
    job.stationId, credentials.username, credentials.password, nowIso, "bykey",
  );
  await deleteJob(job);
  return result;
}

async function acquireLease(stationId: string): Promise<{ token: string; leasedUntil: number } | null> {
  const now = Date.now();
  const leasedUntil = now + LEASE_MS;
  const token = randomUUID();
  const result = await getDatabase().prepare(`
    UPDATE station_bykey_auto_provision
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
    UPDATE station_bykey_auto_provision
    SET leased_until = 0, lease_token = '', next_run_ms = ?,
      enabled = CASE WHEN ? = 1 THEN 0 ELSE enabled END,
      last_status = ?, last_error = ?,
      last_created_at = CASE WHEN ? = 1 THEN ? ELSE last_created_at END,
      updated_at = ?
    WHERE station_id = ? AND lease_token = ?
  `).run(nextRunMs, stop ? 1 : 0, status, error, created ? 1 : 0, nowIso, nowIso, stationId, token);
}

function errorCodeOf(error: unknown): string {
  if (error instanceof BykeyError) return error.code;
  return "unavailable";
}

async function readCaptchaConfig(): Promise<YesCaptchaConfig | null> {
  try {
    return await getYesCaptchaConfig();
  } catch (error) {
    if (error instanceof YesCaptchaConfigError) return null;
    throw error;
  }
}

async function memberExists(client: BykeyProvisionClient, username: string): Promise<boolean> {
  const listed = await client.listMembers(username);
  const normalized = username.toLowerCase();
  return listed.usernames.some(name => name.toLowerCase() === normalized);
}

/**
 * Reconciles one Liangxu station: finalizes pending accounts first, then creates
 * team members under the saved supplier account until the target stock is reached.
 */
export async function provisionBykeyStation(stationId: string): Promise<BykeyAutoProvisionOutcome> {
  const lease = await acquireLease(stationId);
  if (!lease) return "idle";

  let created = 0;

  const finish = async (
    finalStatus: BykeyAutoProvisionOutcome,
    finalError: string,
    retryDelay?: number,
  ): Promise<BykeyAutoProvisionOutcome> => {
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

    const credentials = await getSavedSupplierCredentials("bykey");
    if (!credentials) return await finish("unconfigured", "");

    const initialStock = await stockSnapshot(stationId);
    if (!config.enabled && initialStock.pending === 0) return await finish("idle", "");

    const captcha = await readCaptchaConfig();
    let client: BykeyProvisionClient | null = null;
    const getClient = () => {
      if (!client) client = openBykeyProvisionClient(credentials.username, credentials.password, captcha);
      return client;
    };

    const existingNames = new Set<string>();
    const taken = new Set<string>();

    // 1. Finalize or retry accounts that were staged before an earlier interruption.
    for (const job of pending) {
      const jobCredentials = readJobCredentials(job);
      if (!jobCredentials) {
        await deleteJob(job);
        continue;
      }
      const normalized = jobCredentials.username.toLowerCase();
      let exists = await memberExists(getClient(), jobCredentials.username);
      if (!exists) {
        if (!stationOpen) {
          await deleteJob(job);
          continue;
        }
        try {
          await getClient().createMember({
            name: jobCredentials.username,
            username: jobCredentials.username,
            password: jobCredentials.password,
          });
          exists = true;
          existingNames.add(normalized);
        } catch (createError) {
          if (createError instanceof BykeyError && createError.code === "conflict") {
            exists = await memberExists(getClient(), jobCredentials.username);
            if (!exists) {
              await deleteJob(job);
              continue;
            }
            existingNames.add(normalized);
          } else if (createError instanceof BykeyError && createError.code === "rejected") {
            await deleteJob(job);
            return await finish("error", "rejected");
          } else if (createError instanceof BykeyError && createError.code === "forbidden") {
            await deleteJob(job);
            return await finish("error", "forbidden");
          } else {
            throw createError;
          }
        }
      } else {
        existingNames.add(normalized);
      }
      if (exists && await finalizeJob(job, jobCredentials, new Date().toISOString()) === "created") created++;
    }

    // 2. Replenish new seats only while claims are open and still below target.
    if (stationOpen) {
      let createdThisRun = 0;
      let conflictAttempts = 0;
      let listedPrefix = false;
      for (;;) {
        if (createdThisRun >= MAX_CREATE_PER_RUN) break;
        const current = await readConfig(stationId);
        if (!current || !current.enabled || current.mode !== "open" || current.targetStock > MAX_TARGET_STOCK) break;
        const stock = await stockSnapshot(stationId);
        if (stock.available + stock.pending >= current.targetStock) break;
        if (!listedPrefix) {
          const listed = await getClient().listMembers(current.usernamePrefix);
          for (const name of listed.usernames) existingNames.add(name.toLowerCase());
          listedPrefix = true;
        }
        for (const name of existingNames) taken.add(name.toLowerCase());
        const username = await nextFreeUsername(current.usernamePrefix, taken);
        if (!username) return await finish("error", "username");
        const password = generateAutoProvisionPassword(16);
        const job = await insertJob(stationId, username, password, new Date().toISOString());
        if (!job) continue;
        try {
          await getClient().createMember({ name: username, username, password });
          await finalizeJob(job, { username, password }, new Date().toISOString());
          existingNames.add(username.toLowerCase());
          created++;
          createdThisRun++;
        } catch (createError) {
          if (createError instanceof BykeyError && createError.code === "conflict") {
            await deleteJob(job);
            existingNames.add(username.toLowerCase());
            if (++conflictAttempts >= MAX_CONFLICT_ATTEMPTS_PER_RUN) {
              return await finish("error", "conflict");
            }
            continue;
          }
          if (createError instanceof BykeyError && createError.code === "rejected") {
            await deleteJob(job);
            return await finish("error", "rejected");
          }
          if (createError instanceof BykeyError && createError.code === "forbidden") {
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

/** Processes enabled Liangxu stations and any station with an unfinished staged account. */
export async function provisionDueBykeyStations(): Promise<Record<string, BykeyAutoProvisionOutcome>> {
  const now = Date.now();
  const rows = await getDatabase().prepare(`
    SELECT a.station_id AS stationId FROM station_bykey_auto_provision a
    WHERE (a.enabled = 1 OR EXISTS (
        SELECT 1 FROM inventory_bykey_auto_provision_jobs j
        WHERE j.station_id = a.station_id AND j.status = 'pending'))
      AND a.next_run_ms <= ? AND a.leased_until <= ?
    ORDER BY a.next_run_ms, a.station_id
    LIMIT 10
  `).all<{ stationId: string }>(now, now);
  const result: Record<string, BykeyAutoProvisionOutcome> = {};
  for (const row of rows) {
    try {
      result[row.stationId] = await provisionBykeyStation(row.stationId);
    } catch {
      result[row.stationId] = "error";
    }
  }
  return result;
}

export function startBykeyAutoProvisionWorker() {
  const runtime = globalThis as typeof globalThis & { paofuBykeyAutoProvisionTimer?: NodeJS.Timeout };
  if (runtime.paofuBykeyAutoProvisionTimer) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await provisionDueBykeyStations();
    } catch {
      // Never log details: upstream errors may relate to credentials or responses.
      console.warn("Liangxu auto-provision deferred");
    } finally {
      busy = false;
    }
  };
  runtime.paofuBykeyAutoProvisionTimer = setInterval(tick, TICK_MS);
  runtime.paofuBykeyAutoProvisionTimer.unref();
  void tick();
}

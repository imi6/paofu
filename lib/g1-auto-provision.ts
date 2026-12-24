import "server-only";

import { randomInt, randomUUID } from "node:crypto";
import { getSavedSupplierCredentials } from "./admin-supplier-credentials";
import { apiHubAccountHash, g1AccountHash } from "./apihub-account";
import { open, seal } from "./field-vault.cjs";
import { G1Error, openG1ProvisionClient, type G1ProvisionClient, type G1Scope } from "./g1";
import { saveAutoProvisionedSeat } from "./inventory";
import { getDatabase } from "./mysql";

const TICK_MS = 5_000;
const LEASE_MS = 180_000;
const IDLE_RECHECK_MS = 15_000;
const RETRY_INTERVAL_MS = 60_000;
const MAX_CREATE_PER_RUN = 5;
const MAX_TARGET_STOCK = 500;
const MAX_PENDING_PER_RUN = 10;
const passwordAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const maxSequence = 999_999;

export type AutoProvisionOutcome =
  | "idle" | "provisioned" | "completed" | "paused" | "above_target" | "quota" | "unconfigured" | "error";

export interface AutoProvisionConfigRow {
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

const jobContext = (id: string, stationId: string) => JSON.stringify(["inventory-auto-provision-job", id, stationId]);

/** Generates a random 12-character password for a G1 child account. */
export function generateG1ChildPassword(): string {
  let password = "";
  for (let index = 0; index < 12; index++) password += passwordAlphabet[randomInt(passwordAlphabet.length)];
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    return generateG1ChildPassword();
  }
  return password;
}

/** Formats the sequential child username: fixed prefix followed by 001, 002, ... */
export function formatG1ChildUsername(prefix: string, sequence: number): string {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(prefix)) throw new RangeError("Invalid G1 username prefix");
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > maxSequence) throw new RangeError("Invalid G1 username sequence");
  return `${prefix}${String(sequence).padStart(3, "0")}`;
}

/** Finds the highest existing suffix for the prefix and returns the next username. */
export function nextG1ChildUsername(prefix: string, usernames: Iterable<string>): string | null {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(prefix)) throw new RangeError("Invalid G1 username prefix");
  const escaped = prefix.replace(/[-\\^$.*+?()[\]{}|]/g, "\\$&");
  const pattern = new RegExp(`^${escaped}(\\d+)$`, "i");
  let highest = 0;
  for (const name of usernames) {
    const match = pattern.exec(name);
    if (!match) continue;
    const sequence = Number(match[1]);
    if (Number.isSafeInteger(sequence) && sequence > highest) highest = sequence;
  }
  if (highest >= maxSequence) return null;
  return formatG1ChildUsername(prefix, highest + 1);
}

function readRawConfig(row: RawConfigRow | undefined): AutoProvisionConfigRow | null {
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

async function readConfig(stationId: string): Promise<AutoProvisionConfigRow | null> {
  const row = await getDatabase().prepare(`
    SELECT a.station_id AS stationId, a.enabled, a.target_stock AS targetStock,
      a.username_prefix AS usernamePrefix, COALESCE(i.mode, 'paused') AS mode,
      a.next_run_ms AS nextRunMs, a.leased_until AS leasedUntil, a.lease_token AS leaseToken,
      a.last_status AS lastStatus, a.last_error AS lastError,
      a.last_run_at AS lastRunAt, a.last_created_at AS lastCreatedAt
    FROM station_auto_provision a
    LEFT JOIN station_inventory i ON i.station_id = a.station_id
    WHERE a.station_id = ?
  `).get<RawConfigRow>(stationId);
  return readRawConfig(row);
}

async function stockSnapshot(stationId: string): Promise<{ available: number; pending: number }> {
  const row = await getDatabase().prepare(`
    SELECT
      (SELECT COUNT(*) FROM inventory_seats WHERE available_station_id = ?) AS available,
      (SELECT COUNT(*) FROM inventory_auto_provision_jobs
        WHERE station_id = ? AND provider = 'g1' AND status = 'pending') AS pending
  `).get<{ available: number; pending: number }>(stationId, stationId);
  return { available: Number(row?.available ?? 0), pending: Number(row?.pending ?? 0) };
}

async function listPendingJobs(stationId: string): Promise<PendingJob[]> {
  return await getDatabase().prepare(`
    SELECT id, station_id AS stationId, username_hash AS usernameHash,
      credential_box AS credentialBox, created_at AS createdAt
    FROM inventory_auto_provision_jobs
    WHERE station_id = ? AND provider = 'g1' AND status = 'pending'
    ORDER BY created_at, id LIMIT ?
  `).all<PendingJob>(stationId, MAX_PENDING_PER_RUN);
}

function readJobCredentials(job: PendingJob): { username: string; password: string } | null {
  try {
    const plain = open(job.credentialBox, jobContext(job.id, job.stationId));
    try {
      const value = JSON.parse(plain.toString("utf8")) as unknown;
      if (!value || typeof value !== "object" || Array.isArray(value)) return null;
      const row = value as Record<string, unknown>;
      if (typeof row.username !== "string" || typeof row.password !== "string") return null;
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(row.username) || !row.password || row.password.length > 256 ||
          /[\p{Cc}\p{Cf}]/u.test(row.password)) return null;
      if (g1AccountHash(row.username) !== job.usernameHash) return null;
      return { username: row.username, password: row.password };
    } finally { plain.fill(0); }
  } catch {
    return null;
  }
}

async function deleteJob(job: PendingJob): Promise<void> {
  await getDatabase().prepare("DELETE FROM inventory_auto_provision_jobs WHERE id = ? AND station_id = ?")
    .run(job.id, job.stationId);
}

async function insertJob(stationId: string, username: string, password: string, nowIso: string): Promise<PendingJob | null> {
  const id = randomUUID();
  const plain = Buffer.from(JSON.stringify({ username, password }), "utf8");
  let credentialBox: Buffer;
  try {
    credentialBox = seal(plain, jobContext(id, stationId));
  } finally { plain.fill(0); }
  const usernameHash = g1AccountHash(username);
  try {
    await getDatabase().prepare(`
      INSERT INTO inventory_auto_provision_jobs
        (id, station_id, provider, username_hash, credential_box, status, created_at, updated_at)
      VALUES (?, ?, 'g1', ?, ?, 'pending', ?, ?)
    `).run(id, stationId, usernameHash, credentialBox, nowIso, nowIso);
  } catch (error) {
    if ((error as { code?: string }).code === "ER_DUP_ENTRY") return null;
    throw error;
  }
  return { id, stationId, usernameHash, credentialBox, createdAt: nowIso };
}

async function usernameIsFree(username: string): Promise<boolean> {
  const g1Hash = g1AccountHash(username);
  const apiHubHash = apiHubAccountHash(username);
  const found = await getDatabase().prepare(`
    SELECT 1 AS found FROM inventory_seat_credentials WHERE account_hash IN (?, ?)
    UNION ALL
    SELECT 1 AS found FROM station_bindings WHERE account_hash IN (?, ?) AND status IN ('pending', 'approved')
    UNION ALL
    SELECT 1 AS found FROM inventory_auto_provision_jobs WHERE username_hash = ?
    LIMIT 1
  `).get(g1Hash, apiHubHash, g1Hash, apiHubHash, g1Hash);
  return !found;
}

async function nextFreeUsername(prefix: string, taken: Set<string>): Promise<string | null> {
  let candidate = nextG1ChildUsername(prefix, taken);
  for (let attempt = 0; candidate && attempt < 1000; attempt++) {
    const normalized = candidate.toLowerCase();
    if (!taken.has(normalized) && await usernameIsFree(candidate)) {
      taken.add(normalized);
      return candidate;
    }
    const sequence = Number(candidate.slice(prefix.length));
    candidate = sequence >= maxSequence ? null : formatG1ChildUsername(prefix, sequence + 1);
  }
  return null;
}

async function finalizeJob(job: PendingJob, credentials: { username: string; password: string }, nowIso: string): Promise<"created" | "exists"> {
  const result = await saveAutoProvisionedSeat(job.stationId, credentials.username, credentials.password, nowIso);
  await deleteJob(job);
  return result;
}

async function acquireLease(stationId: string): Promise<{ token: string; leasedUntil: number } | null> {
  const now = Date.now();
  const leasedUntil = now + LEASE_MS;
  const token = randomUUID();
  const result = await getDatabase().prepare(`
    UPDATE station_auto_provision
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
    UPDATE station_auto_provision
    SET leased_until = 0, lease_token = '', next_run_ms = ?,
      enabled = CASE WHEN ? = 1 THEN 0 ELSE enabled END,
      last_status = ?, last_error = ?,
      last_created_at = CASE WHEN ? = 1 THEN ? ELSE last_created_at END,
      updated_at = ?
    WHERE station_id = ? AND lease_token = ?
  `).run(nextRunMs, stop ? 1 : 0, status, error, created ? 1 : 0, nowIso, nowIso, stationId, token);
}

function errorCodeOf(error: unknown): string {
  if (error instanceof G1Error) return error.code;
  return "unavailable";
}

/**
 * Reconciles one station: finalizes pending upstream-created accounts first, then
 * creates child accounts until the target unassigned stock is reached.
 */
export async function provisionG1Station(stationId: string): Promise<AutoProvisionOutcome> {
  const lease = await acquireLease(stationId);
  if (!lease) return "idle";

  let created = 0;
  let status: AutoProvisionOutcome = "idle";

  const finish = async (finalStatus: AutoProvisionOutcome, finalError: string, retryDelay?: number): Promise<AutoProvisionOutcome> => {
    // A batch ends as soon as the target is reached: disable further runs instead of
    // refilling every time a member claims one of this batch's accounts.
    const stop = finalStatus === "completed" || finalStatus === "above_target";
    const delay = stop ? 0
      : finalStatus === "error" || finalStatus === "quota" || finalStatus === "unconfigured"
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
    // Pausing claims stops new upstream accounts, but any staged account that already
    // exists upstream must still be finalized so its password is not lost.
    if (!stationOpen && pending.length === 0) return await finish(config.enabled ? "paused" : "idle", "");

    const credentials = await getSavedSupplierCredentials("g1");
    if (!credentials) return await finish("unconfigured", "");

    const initialStock = await stockSnapshot(stationId);
    if (!config.enabled && initialStock.pending === 0) return await finish("idle", "");

    let client: G1ProvisionClient | null = null;
    const getClient = async () => {
      if (!client) client = await openG1ProvisionClient(credentials.username, credentials.password);
      return client;
    };

    let listing = await (await getClient()).listChildren();
    const existingNames = new Set(listing.usernames.map(name => name.toLowerCase()));
    const maxShareRatio = listing.maxShareRatio;
    let quotaCount = listing.quota.count;
    let scope: G1Scope | null = null;
    const getScope = async () => {
      if (scope) return scope;
      const reading = await (await getClient()).readScope();
      if (reading.blocked) throw new G1Error("blocked");
      if (!reading.scope) throw new G1Error("invalidResponse");
      scope = reading.scope;
      return scope;
    };
    const quotaBlocked = () => listing.quota.enabled &&
      (!listing.quota.canCreate || (listing.quota.max > 0 && quotaCount >= listing.quota.max));

    // 1. Finalize or retry accounts that were staged before an earlier interruption.
    for (const job of pending) {
      const jobCredentials = readJobCredentials(job);
      if (!jobCredentials) {
        await deleteJob(job);
        continue;
      }
      const normalized = jobCredentials.username.toLowerCase();
      if (!existingNames.has(normalized)) {
        if (!stationOpen) {
          await deleteJob(job);
          continue;
        }
        if (quotaBlocked()) {
          status = "quota";
          break;
        }
        const jobScope = await getScope();
        try {
          await (await getClient()).createChild({
            username: jobCredentials.username,
            password: jobCredentials.password,
            shareRatio: maxShareRatio,
            scope: jobScope,
          });
          existingNames.add(normalized);
          quotaCount++;
        } catch (createError) {
          if (createError instanceof G1Error && createError.code === "conflict") {
            const refreshed = await (await getClient()).listChildren();
            if (!refreshed.usernames.some(name => name.toLowerCase() === normalized)) {
              await deleteJob(job);
              continue;
            }
            existingNames.add(normalized);
          } else if (createError instanceof G1Error && createError.code === "rejected") {
            await deleteJob(job);
            return await finish("error", "rejected");
          } else {
            throw createError;
          }
        }
      }
      if (await finalizeJob(job, jobCredentials, new Date().toISOString()) === "created") created++;
    }

    // 2. Replenish new seats only while claims are open and still below target.
    if (stationOpen && status !== "quota") {
      let createdThisRun = 0;
      for (;;) {
        if (createdThisRun >= MAX_CREATE_PER_RUN) break;
        const current = await readConfig(stationId);
        if (!current || !current.enabled || current.mode !== "open" || current.targetStock > MAX_TARGET_STOCK) break;
        const stock = await stockSnapshot(stationId);
        if (stock.available + stock.pending >= current.targetStock) break;
        if (quotaBlocked()) {
          status = "quota";
          break;
        }
        const jobScope = await getScope();
        const username = await nextFreeUsername(current.usernamePrefix, existingNames);
        if (!username) return await finish("error", "username");
        const password = generateG1ChildPassword();
        const job = await insertJob(stationId, username, password, new Date().toISOString());
        if (!job) continue;
        try {
          await (await getClient()).createChild({
            username,
            password,
            shareRatio: maxShareRatio,
            scope: jobScope,
          });
          quotaCount++;
          await finalizeJob(job, { username, password }, new Date().toISOString());
          existingNames.add(username.toLowerCase());
          created++;
          createdThisRun++;
        } catch (createError) {
          if (createError instanceof G1Error && createError.code === "conflict") {
            const refreshed = await (await getClient()).listChildren();
            if (refreshed.usernames.some(name => name.toLowerCase() === username.toLowerCase())) {
              await finalizeJob(job, { username, password }, new Date().toISOString());
              created++;
              createdThisRun++;
            } else {
              await deleteJob(job);
            }
            continue;
          }
          if (createError instanceof G1Error && createError.code === "rejected") {
            await deleteJob(job);
            return await finish("error", "rejected");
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
    if (status === "quota") {
      return await finish("quota", "");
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
    status = "error";
    return await finish("error", errorCodeOf(caught));
  }
}

/** Processes enabled stations and any station with an unfinished staged account. */
export async function provisionDueG1Stations(): Promise<Record<string, AutoProvisionOutcome>> {
  const now = Date.now();
  const rows = await getDatabase().prepare(`
    SELECT a.station_id AS stationId FROM station_auto_provision a
    WHERE (a.enabled = 1 OR EXISTS (
        SELECT 1 FROM inventory_auto_provision_jobs j
        WHERE j.station_id = a.station_id AND j.provider = 'g1' AND j.status = 'pending'))
      AND a.next_run_ms <= ? AND a.leased_until <= ?
    ORDER BY a.next_run_ms, a.station_id
    LIMIT 10
  `).all<{ stationId: string }>(now, now);
  const result: Record<string, AutoProvisionOutcome> = {};
  for (const row of rows) {
    try {
      result[row.stationId] = await provisionG1Station(row.stationId);
    } catch {
      result[row.stationId] = "error";
    }
  }
  return result;
}

export function startG1AutoProvisionWorker() {
  const runtime = globalThis as typeof globalThis & { paofuG1AutoProvisionTimer?: NodeJS.Timeout };
  if (runtime.paofuG1AutoProvisionTimer) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await provisionDueG1Stations();
    } catch {
      // Never log details: upstream errors may relate to credentials or responses.
      console.warn("G1 auto-provision deferred");
    } finally {
      busy = false;
    }
  };
  runtime.paofuG1AutoProvisionTimer = setInterval(tick, TICK_MS);
  runtime.paofuG1AutoProvisionTimer.unref();
  void tick();
}

import "server-only";
import { getSavedSupplierCredentials, type SupplierCredentialProvider } from "./admin-supplier-credentials";
import { saveAdminSupplierSnapshot } from "./admin-supplier-snapshots";
import { readBykeyBills, readBykeyUsage } from "./bykey";
import { readG1Summary, type G1Summary, type G1User } from "./g1";
import { readKangarooSummary, type KangarooSummary, type KangarooUser } from "./kangaroo";
import { readSupperSummary, type SupperSummary, type SupperUser } from "./supper";
import { readTmdSummary, type TmdSummary, type TmdUser } from "./tmd";
import { readNonoapiSummary, type NonoapiSummary, type NonoapiUser } from "./nonoapi";
import { readHotkeyPrincipalSummary, type HotkeyPrincipalSummary } from "./hotkey";
import { readOaiSummary, type OaiMember, type OaiSummary } from "./oai";
import { readGateway8088Summary, type Gateway8088Member, type Gateway8088Summary } from "./8088";
import { readXlinkSummary, type XlinkMember, type XlinkSummary } from "./xlink";
import { readLk999Summary, type Lk999Member, type Lk999Summary } from "./lk999";
import { saveBykeyUsage } from "./bykey-usage";
import { readOne19Finance, type One19ChildAccount, type One19KnifeSummary } from "./one19";
import { memberBykeyStationId } from "./binding-types";
import { g1AccountHash, gateway8088AccountHash, hotkeyAccountHash, kangarooAccountHash, nonoapiAccountHash, oaiAccountHash, one19AccountHash, supperAccountHash, tmdAccountHash, xlinkAccountHash, lk999AccountHash } from "./apihub-account";
import { displaySummary, type ExternalSummary } from "./external-summary";
import { saveBindingSnapshot, saveSnapshot } from "./external-snapshots";
import { YesCaptchaConfigError } from "./yescaptcha-config";
import { getYesCaptchaConfig } from "./yescaptcha-settings";
import { getDatabase } from "./mysql";
import { knifeUnitsToFour } from "./knife-usd";
import { getSupplierSyncIntervalMs } from "./supplier-sync-intervals";

// Every five minutes one worker queries each saved supplier account (Liangxu and
// 119) and stores the latest encrypted result; Hotkey and OAI are queried every
// 20 minutes to avoid upstream rate limiting. The per-provider state row holds the next due
// time and a lease so concurrent instances never query upstream together.
export const SUPPLIER_SYNC_INTERVAL_MS = 300_000;
export const HOTKEY_SYNC_INTERVAL_MS = 1_200_000;
const RETRY_INTERVAL_MS = 60_000;
const SYNC_LEASE_MS = 300_000;
const TICK_MS = 5_000;
const providers: readonly SupplierCredentialProvider[] = ["bykey", "119", "g1", "kangaroo", "supper", "tmd", "nonoapi", "hotkey", "oai", "8088", "xlink", "lk999"];

function defaultSupplierSyncIntervalMs(provider: SupplierCredentialProvider): number {
  return provider === "hotkey" || provider === "oai" || provider === "8088" || provider === "xlink" || provider === "lk999" ? HOTKEY_SYNC_INTERVAL_MS : SUPPLIER_SYNC_INTERVAL_MS;
}

async function supplierSyncIntervalMs(provider: SupplierCredentialProvider): Promise<number> {
  try {
    return await getSupplierSyncIntervalMs(provider);
  } catch {
    return defaultSupplierSyncIntervalMs(provider);
  }
}

export type SupplierSyncOutcome = "synced" | "unconfigured" | "deferred" | "idle";

export type One19BindingRow = {
  id: string;
  memberId: string;
  stationId: string;
  accountHash: string;
  reviewedAt: string | null;
  createdAt: string;
};

export type PlannedBindingSnapshot = {
  bindingId: string;
  memberId: string;
  stationId: string;
  summary: ExternalSummary;
};
export type PlannedMemberSnapshot = { memberId: string; summary: ExternalSummary };


type SnapshotWrite = () => Promise<void>;

// Snapshot updates each open a transaction/connection. Running dozens at once can
// exceed the MySQL pool queue limit, so persist them sequentially and count failures.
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

function isNewerBinding(candidate: One19BindingRow, current: One19BindingRow): boolean {
  const reviewed = bindingTime(candidate.reviewedAt);
  const reviewedCurrent = bindingTime(current.reviewedAt);
  if (reviewed !== reviewedCurrent) return reviewed > reviewedCurrent;
  const created = bindingTime(candidate.createdAt);
  const createdCurrent = bindingTime(current.createdAt);
  if (created !== createdCurrent) return created > createdCurrent;
  return candidate.id > current.id;
}

/**
 * Maps 119 sub-accounts to approved 119 bindings by account hash. Only the member's
 * newest approved 119 binding updates their personal summary, while every matching
 * binding keeps its own station snapshot.
 */
export function planOne19BindingSnapshots(
  children: readonly One19ChildAccount[],
  bindings: readonly One19BindingRow[],
  fetchedAt: string,
): { bindingSnapshots: PlannedBindingSnapshot[]; memberSnapshots: PlannedMemberSnapshot[] } {
  const byHash = new Map<string, One19BindingRow[]>();
  for (const binding of bindings) {
    if (typeof binding.id !== "string" || typeof binding.memberId !== "string" ||
        typeof binding.stationId !== "string" || typeof binding.accountHash !== "string") continue;
    const list = byHash.get(binding.accountHash) ?? [];
    list.push(binding);
    byHash.set(binding.accountHash, list);
  }
  const bindingSnapshots = new Map<string, PlannedBindingSnapshot>();
  const newestByMember = new Map<string, { binding: One19BindingRow; summary: ExternalSummary }>();
  for (const child of children) {
    if (!child || typeof child.username !== "string") continue;
    const matches = byHash.get(one19AccountHash(child.username));
    if (!matches?.length) continue;
    let summary: ExternalSummary;
    try {
      summary = displaySummary("119", {
        username: child.username,
        totalUsd: child.modelBillUsd,
        settledUsd: child.settledUsd,
        unsettledUsd: child.unsettledUsd,
        entryCount: child.entryCount,
        fetchedAt,
      });
    } catch {
      // Fail closed per child: never store a summary that cannot be validated and masked.
      continue;
    }
    for (const binding of matches) {
      if (!bindingSnapshots.has(binding.id)) {
        bindingSnapshots.set(binding.id, {
          bindingId: binding.id,
          memberId: binding.memberId,
          stationId: binding.stationId,
          summary,
        });
      }
      const current = newestByMember.get(binding.memberId);
      if (!current || isNewerBinding(binding, current.binding)) {
        newestByMember.set(binding.memberId, { binding, summary });
      }
    }
  }
  return {
    bindingSnapshots: [...bindingSnapshots.values()].sort((left, right) =>
      left.bindingId < right.bindingId ? -1 : left.bindingId > right.bindingId ? 1 : 0),
    memberSnapshots: [...newestByMember.entries()]
      .map(([memberId, value]) => ({ memberId, summary: value.summary }))
      .sort((left, right) => left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0),
  };
}

/** Saves the 119 admin result and refreshes every matching member/binding snapshot. */
export async function persistOne19AdminResult(result: One19KnifeSummary): Promise<void> {
  await saveAdminSupplierSnapshot("119", result);
  const db = getDatabase();
  const bindings = await db.prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
    account_hash AS accountHash, reviewed_at AS reviewedAt, created_at AS createdAt
    FROM station_bindings WHERE status='approved' AND station_id<>?`).all<One19BindingRow>(memberBykeyStationId);
  const planned = planOne19BindingSnapshots(result.children, bindings, result.fetchedAt);
  const failed = await saveSnapshotWrites([
    ...planned.bindingSnapshots.map(plan => () => saveBindingSnapshot(plan.bindingId, plan.memberId, plan.stationId, plan.summary)),
    ...planned.memberSnapshots.map(plan => () => saveSnapshot(plan.memberId, plan.summary)),
  ]);
  if (failed) throw new Error("119 snapshot save failed");
}

export async function persistBykeyAdminResult(result: Awaited<ReturnType<typeof readBykeyBills>>): Promise<void> {
  await saveAdminSupplierSnapshot("bykey", result);
}

export function planG1BindingSnapshots(
  users: readonly G1User[],
  bindings: readonly One19BindingRow[],
  fetchedAt: string,
): { bindingSnapshots: PlannedBindingSnapshot[]; memberSnapshots: PlannedMemberSnapshot[] } {
  const byHash = new Map<string, One19BindingRow[]>();
  for (const binding of bindings) {
    if (typeof binding.id !== "string" || typeof binding.memberId !== "string" ||
        typeof binding.stationId !== "string" || typeof binding.accountHash !== "string") continue;
    const list = byHash.get(binding.accountHash) ?? [];
    list.push(binding);
    byHash.set(binding.accountHash, list);
  }
  const bindingSnapshots = new Map<string, PlannedBindingSnapshot>();
  const newestByMember = new Map<string, { binding: One19BindingRow; summary: ExternalSummary }>();
  for (const user of users) {
    if (!user || typeof user.username !== "string") continue;
    const matches = byHash.get(g1AccountHash(user.username));
    if (!matches?.length) continue;
    let summary: ExternalSummary;
    try {
      summary = displaySummary("g1", {
        username: user.username,
        totalUsd: user.totalUsd,
        settledUsd: "0.0000",
        unsettledUsd: user.totalUsd,
        entryCount: 0,
        fetchedAt,
      });
    } catch {
      // Fail closed per user: never store a summary that cannot be validated and masked.
      continue;
    }
    for (const binding of matches) {
      if (!bindingSnapshots.has(binding.id)) {
        bindingSnapshots.set(binding.id, {
          bindingId: binding.id,
          memberId: binding.memberId,
          stationId: binding.stationId,
          summary,
        });
      }
      const current = newestByMember.get(binding.memberId);
      if (!current || isNewerBinding(binding, current.binding)) {
        newestByMember.set(binding.memberId, { binding, summary });
      }
    }
  }
  return {
    bindingSnapshots: [...bindingSnapshots.values()].sort((left, right) =>
      left.bindingId < right.bindingId ? -1 : left.bindingId > right.bindingId ? 1 : 0),
    memberSnapshots: [...newestByMember.entries()]
      .map(([memberId, value]) => ({ memberId, summary: value.summary }))
      .sort((left, right) => left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0),
  };
}

/** Saves the G1 admin result and refreshes every matching member/binding snapshot. */
export async function persistG1AdminResult(result: G1Summary): Promise<void> {
  await saveAdminSupplierSnapshot("g1", result);
  const db = getDatabase();
  const bindings = await db.prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
    account_hash AS accountHash, reviewed_at AS reviewedAt, created_at AS createdAt
    FROM station_bindings WHERE status='approved'`).all<One19BindingRow>();
  const planned = planG1BindingSnapshots(result.users, bindings, result.fetchedAt);
  const failed = await saveSnapshotWrites([
    ...planned.bindingSnapshots.map(plan => () => saveBindingSnapshot(plan.bindingId, plan.memberId, plan.stationId, plan.summary)),
    ...planned.memberSnapshots.map(plan => () => saveSnapshot(plan.memberId, plan.summary)),
  ]);
  if (failed) throw new Error("G1 snapshot save failed");
}

export function planKangarooBindingSnapshots(
  users: readonly KangarooUser[],
  bindings: readonly One19BindingRow[],
  fetchedAt: string,
): { bindingSnapshots: PlannedBindingSnapshot[]; memberSnapshots: PlannedMemberSnapshot[] } {
  const byHash = new Map<string, One19BindingRow[]>();
  for (const binding of bindings) {
    if (typeof binding.id !== "string" || typeof binding.memberId !== "string" ||
        typeof binding.stationId !== "string" || typeof binding.accountHash !== "string") continue;
    const list = byHash.get(binding.accountHash) ?? [];
    list.push(binding);
    byHash.set(binding.accountHash, list);
  }
  const bindingSnapshots = new Map<string, PlannedBindingSnapshot>();
  const newestByMember = new Map<string, { binding: One19BindingRow; summary: ExternalSummary }>();
  for (const user of users) {
    if (!user || typeof user.username !== "string") continue;
    const matches = byHash.get(kangarooAccountHash(user.username));
    if (!matches?.length) continue;
    let summary: ExternalSummary;
    try {
      summary = displaySummary("kangaroo", {
        username: user.username,
        totalUsd: user.totalUsd,
        settledUsd: "0.0000",
        unsettledUsd: user.totalUsd,
        entryCount: 0,
        fetchedAt,
      });
    } catch {
      // Fail closed per user: never store a summary that cannot be validated and masked.
      continue;
    }
    for (const binding of matches) {
      if (!bindingSnapshots.has(binding.id)) {
        bindingSnapshots.set(binding.id, {
          bindingId: binding.id,
          memberId: binding.memberId,
          stationId: binding.stationId,
          summary,
        });
      }
      const current = newestByMember.get(binding.memberId);
      if (!current || isNewerBinding(binding, current.binding)) {
        newestByMember.set(binding.memberId, { binding, summary });
      }
    }
  }
  return {
    bindingSnapshots: [...bindingSnapshots.values()].sort((left, right) =>
      left.bindingId < right.bindingId ? -1 : left.bindingId > right.bindingId ? 1 : 0),
    memberSnapshots: [...newestByMember.entries()]
      .map(([memberId, value]) => ({ memberId, summary: value.summary }))
      .sort((left, right) => left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0),
  };
}

/** Saves the Kangaroo admin result and refreshes every matching member/binding snapshot. */
export async function persistKangarooAdminResult(result: KangarooSummary): Promise<void> {
  await saveAdminSupplierSnapshot("kangaroo", result);
  const db = getDatabase();
  const bindings = await db.prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
    account_hash AS accountHash, reviewed_at AS reviewedAt, created_at AS createdAt
    FROM station_bindings WHERE status='approved'`).all<One19BindingRow>();
  const planned = planKangarooBindingSnapshots(result.users, bindings, result.fetchedAt);
  const failed = await saveSnapshotWrites([
    ...planned.bindingSnapshots.map(plan => () => saveBindingSnapshot(plan.bindingId, plan.memberId, plan.stationId, plan.summary)),
    ...planned.memberSnapshots.map(plan => () => saveSnapshot(plan.memberId, plan.summary)),
  ]);
  if (failed) throw new Error("Kangaroo snapshot save failed");
}

export function planSupperBindingSnapshots(
  users: readonly SupperUser[],
  bindings: readonly One19BindingRow[],
  fetchedAt: string,
): { bindingSnapshots: PlannedBindingSnapshot[]; memberSnapshots: PlannedMemberSnapshot[] } {
  const byHash = new Map<string, One19BindingRow[]>();
  for (const binding of bindings) {
    if (typeof binding.id !== "string" || typeof binding.memberId !== "string" ||
        typeof binding.stationId !== "string" || typeof binding.accountHash !== "string") continue;
    const list = byHash.get(binding.accountHash) ?? [];
    list.push(binding);
    byHash.set(binding.accountHash, list);
  }
  const bindingSnapshots = new Map<string, PlannedBindingSnapshot>();
  const newestByMember = new Map<string, { binding: One19BindingRow; summary: ExternalSummary }>();
  for (const user of users) {
    if (!user || typeof user.username !== "string") continue;
    const matches = byHash.get(supperAccountHash(user.username));
    if (!matches?.length) continue;
    let summary: ExternalSummary;
    try {
      summary = displaySummary("supper", {
        username: user.username,
        totalUsd: user.totalUsd,
        settledUsd: "0.0000",
        unsettledUsd: user.totalUsd,
        entryCount: 0,
        fetchedAt,
      });
    } catch {
      // Fail closed per user: never store a summary that cannot be validated and masked.
      continue;
    }
    for (const binding of matches) {
      if (!bindingSnapshots.has(binding.id)) {
        bindingSnapshots.set(binding.id, {
          bindingId: binding.id,
          memberId: binding.memberId,
          stationId: binding.stationId,
          summary,
        });
      }
      const current = newestByMember.get(binding.memberId);
      if (!current || isNewerBinding(binding, current.binding)) {
        newestByMember.set(binding.memberId, { binding, summary });
      }
    }
  }
  return {
    bindingSnapshots: [...bindingSnapshots.values()].sort((left, right) =>
      left.bindingId < right.bindingId ? -1 : left.bindingId > right.bindingId ? 1 : 0),
    memberSnapshots: [...newestByMember.entries()]
      .map(([memberId, value]) => ({ memberId, summary: value.summary }))
      .sort((left, right) => left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0),
  };
}

/** Saves the Supper admin result and refreshes every matching member/binding snapshot. */
export async function persistSupperAdminResult(result: SupperSummary): Promise<void> {
  await saveAdminSupplierSnapshot("supper", result);
  const db = getDatabase();
  const bindings = await db.prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
    account_hash AS accountHash, reviewed_at AS reviewedAt, created_at AS createdAt
    FROM station_bindings WHERE status='approved'`).all<One19BindingRow>();
  const planned = planSupperBindingSnapshots(result.users, bindings, result.fetchedAt);
  const failed = await saveSnapshotWrites([
    ...planned.bindingSnapshots.map(plan => () => saveBindingSnapshot(plan.bindingId, plan.memberId, plan.stationId, plan.summary)),
    ...planned.memberSnapshots.map(plan => () => saveSnapshot(plan.memberId, plan.summary)),
  ]);
  if (failed) throw new Error("Supper snapshot save failed");
}

export function planTmdBindingSnapshots(
  users: readonly TmdUser[],
  bindings: readonly One19BindingRow[],
  fetchedAt: string,
): { bindingSnapshots: PlannedBindingSnapshot[]; memberSnapshots: PlannedMemberSnapshot[] } {
  const byHash = new Map<string, One19BindingRow[]>();
  for (const binding of bindings) {
    if (typeof binding.id !== "string" || typeof binding.memberId !== "string" ||
        typeof binding.stationId !== "string" || typeof binding.accountHash !== "string") continue;
    const list = byHash.get(binding.accountHash) ?? [];
    list.push(binding);
    byHash.set(binding.accountHash, list);
  }
  const bindingSnapshots = new Map<string, PlannedBindingSnapshot>();
  const newestByMember = new Map<string, { binding: One19BindingRow; summary: ExternalSummary }>();
  for (const user of users) {
    if (!user || typeof user.username !== "string") continue;
    const matches = byHash.get(tmdAccountHash(user.username));
    if (!matches?.length) continue;
    let summary: ExternalSummary;
    try {
      summary = displaySummary("tmd", {
        username: user.username,
        totalUsd: user.totalUsd,
        settledUsd: "0.0000",
        unsettledUsd: user.totalUsd,
        entryCount: 0,
        fetchedAt,
      });
    } catch {
      // Fail closed per user: never store a summary that cannot be validated and masked.
      continue;
    }
    for (const binding of matches) {
      if (!bindingSnapshots.has(binding.id)) {
        bindingSnapshots.set(binding.id, {
          bindingId: binding.id,
          memberId: binding.memberId,
          stationId: binding.stationId,
          summary,
        });
      }
      const current = newestByMember.get(binding.memberId);
      if (!current || isNewerBinding(binding, current.binding)) {
        newestByMember.set(binding.memberId, { binding, summary });
      }
    }
  }
  return {
    bindingSnapshots: [...bindingSnapshots.values()].sort((left, right) =>
      left.bindingId < right.bindingId ? -1 : left.bindingId > right.bindingId ? 1 : 0),
    memberSnapshots: [...newestByMember.entries()]
      .map(([memberId, value]) => ({ memberId, summary: value.summary }))
      .sort((left, right) => left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0),
  };
}

/** Saves the TMD admin result and refreshes every matching member/binding snapshot. */
export async function persistTmdAdminResult(result: TmdSummary): Promise<void> {
  await saveAdminSupplierSnapshot("tmd", result);
  const db = getDatabase();
  const bindings = await db.prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
    account_hash AS accountHash, reviewed_at AS reviewedAt, created_at AS createdAt
    FROM station_bindings WHERE status='approved'`).all<One19BindingRow>();
  const planned = planTmdBindingSnapshots(result.users, bindings, result.fetchedAt);
  const failed = await saveSnapshotWrites([
    ...planned.bindingSnapshots.map(plan => () => saveBindingSnapshot(plan.bindingId, plan.memberId, plan.stationId, plan.summary)),
    ...planned.memberSnapshots.map(plan => () => saveSnapshot(plan.memberId, plan.summary)),
  ]);
  if (failed) throw new Error("TMD snapshot save failed");
}

export function planNonoapiBindingSnapshots(
  users: readonly NonoapiUser[],
  bindings: readonly One19BindingRow[],
  fetchedAt: string,
): { bindingSnapshots: PlannedBindingSnapshot[]; memberSnapshots: PlannedMemberSnapshot[] } {
  const byHash = new Map<string, One19BindingRow[]>();
  for (const binding of bindings) {
    if (typeof binding.id !== "string" || typeof binding.memberId !== "string" ||
        typeof binding.stationId !== "string" || typeof binding.accountHash !== "string") continue;
    const list = byHash.get(binding.accountHash) ?? [];
    list.push(binding);
    byHash.set(binding.accountHash, list);
  }
  const bindingSnapshots = new Map<string, PlannedBindingSnapshot>();
  const newestByMember = new Map<string, { binding: One19BindingRow; summary: ExternalSummary }>();
  for (const user of users) {
    if (!user || typeof user.username !== "string") continue;
    const matches = byHash.get(nonoapiAccountHash(user.username));
    if (!matches?.length) continue;
    let summary: ExternalSummary;
    try {
      summary = displaySummary("nonoapi", {
        username: user.username,
        totalUsd: user.totalUsd,
        settledUsd: "0.0000",
        unsettledUsd: user.totalUsd,
        entryCount: 0,
        fetchedAt,
      });
    } catch {
      // Fail closed per user: never store a summary that cannot be validated and masked.
      continue;
    }
    for (const binding of matches) {
      if (!bindingSnapshots.has(binding.id)) {
        bindingSnapshots.set(binding.id, {
          bindingId: binding.id,
          memberId: binding.memberId,
          stationId: binding.stationId,
          summary,
        });
      }
      const current = newestByMember.get(binding.memberId);
      if (!current || isNewerBinding(binding, current.binding)) {
        newestByMember.set(binding.memberId, { binding, summary });
      }
    }
  }
  return {
    bindingSnapshots: [...bindingSnapshots.values()].sort((left, right) =>
      left.bindingId < right.bindingId ? -1 : left.bindingId > right.bindingId ? 1 : 0),
    memberSnapshots: [...newestByMember.entries()]
      .map(([memberId, value]) => ({ memberId, summary: value.summary }))
      .sort((left, right) => left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0),
  };
}

/** Saves the NonoAPI admin result and refreshes every matching member/binding snapshot. */
export async function persistNonoapiAdminResult(result: NonoapiSummary): Promise<void> {
  await saveAdminSupplierSnapshot("nonoapi", result);
  const db = getDatabase();
  const bindings = await db.prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
    account_hash AS accountHash, reviewed_at AS reviewedAt, created_at AS createdAt
    FROM station_bindings WHERE status='approved'`).all<One19BindingRow>();
  const planned = planNonoapiBindingSnapshots(result.users, bindings, result.fetchedAt);
  const failed = await saveSnapshotWrites([
    ...planned.bindingSnapshots.map(plan => () => saveBindingSnapshot(plan.bindingId, plan.memberId, plan.stationId, plan.summary)),
    ...planned.memberSnapshots.map(plan => () => saveSnapshot(plan.memberId, plan.summary)),
  ]);
  if (failed) throw new Error("NonoAPI snapshot save failed");
}

export function planHotkeyBindingSnapshots(
  members: HotkeyPrincipalSummary["members"],
  bindings: readonly One19BindingRow[],
  fetchedAt: string,
): { bindingSnapshots: PlannedBindingSnapshot[]; memberSnapshots: PlannedMemberSnapshot[] } {
  const byHash = new Map<string, One19BindingRow[]>();
  for (const binding of bindings) {
    if (typeof binding.id !== "string" || typeof binding.memberId !== "string" ||
        typeof binding.stationId !== "string" || typeof binding.accountHash !== "string") continue;
    const list = byHash.get(binding.accountHash) ?? [];
    list.push(binding);
    byHash.set(binding.accountHash, list);
  }
  const bindingSnapshots = new Map<string, PlannedBindingSnapshot>();
  const newestByMember = new Map<string, { binding: One19BindingRow; summary: ExternalSummary }>();
  for (const member of members) {
    if (!member || typeof member.username !== "string") continue;
    const matches = byHash.get(hotkeyAccountHash(member.username));
    if (!matches?.length) continue;
    let summary: ExternalSummary;
    try {
      summary = displaySummary("hotkey", {
        username: member.username,
        totalUsd: member.totalUsd,
        settledUsd: member.settledUsd,
        unsettledUsd: member.settleableUsd,
        entryCount: member.accountCount,
        fetchedAt,
      });
    } catch {
      continue;
    }
    for (const binding of matches) {
      if (!bindingSnapshots.has(binding.id)) {
        bindingSnapshots.set(binding.id, {
          bindingId: binding.id,
          memberId: binding.memberId,
          stationId: binding.stationId,
          summary,
        });
      }
      const current = newestByMember.get(binding.memberId);
      if (!current || isNewerBinding(binding, current.binding)) {
        newestByMember.set(binding.memberId, { binding, summary });
      }
    }
  }
  return {
    bindingSnapshots: [...bindingSnapshots.values()].sort((left, right) =>
      left.bindingId < right.bindingId ? -1 : left.bindingId > right.bindingId ? 1 : 0),
    memberSnapshots: [...newestByMember.entries()]
      .map(([memberId, value]) => ({ memberId, summary: value.summary }))
      .sort((left, right) => left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0),
  };
}

function exactUnitsOf(value: string): bigint {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 10_000n + BigInt((fraction + "0000").slice(0, 4));
}

export function planOaiBindingSnapshots(
  members: OaiMember[],
  bindings: readonly One19BindingRow[],
  fetchedAt: string,
): { bindingSnapshots: PlannedBindingSnapshot[]; memberSnapshots: PlannedMemberSnapshot[] } {
  const byHash = new Map<string, One19BindingRow[]>();
  for (const binding of bindings) {
    if (typeof binding.id !== "string" || typeof binding.memberId !== "string" ||
        typeof binding.stationId !== "string" || typeof binding.accountHash !== "string") continue;
    const list = byHash.get(binding.accountHash) ?? [];
    list.push(binding);
    byHash.set(binding.accountHash, list);
  }
  const bindingSnapshots = new Map<string, PlannedBindingSnapshot>();
  const newestByMember = new Map<string, { binding: One19BindingRow; summary: ExternalSummary }>();
  for (const member of members) {
    if (!member || typeof member.username !== "string") continue;
    const matches = byHash.get(oaiAccountHash(member.username));
    if (!matches?.length) continue;
    let summary: ExternalSummary;
    try {
      summary = displaySummary("oai", {
        username: member.username,
        totalUsd: member.totalUsage,
        settledUsd: knifeUnitsToFour((() => {
          const total = exactUnitsOf(member.totalUsage);
          const pending = exactUnitsOf(member.pendingUsage);
          return total > pending ? total - pending : 0n;
        })()),
        unsettledUsd: member.pendingUsage,
        entryCount: 1,
        fetchedAt,
      });
    } catch {
      continue;
    }
    for (const binding of matches) {
      if (!bindingSnapshots.has(binding.id)) {
        bindingSnapshots.set(binding.id, {
          bindingId: binding.id,
          memberId: binding.memberId,
          stationId: binding.stationId,
          summary,
        });
      }
      const current = newestByMember.get(binding.memberId);
      if (!current || isNewerBinding(binding, current.binding)) {
        newestByMember.set(binding.memberId, { binding, summary });
      }
    }
  }
  return {
    bindingSnapshots: [...bindingSnapshots.values()].sort((left, right) =>
      left.bindingId < right.bindingId ? -1 : left.bindingId > right.bindingId ? 1 : 0),
    memberSnapshots: [...newestByMember.entries()]
      .map(([memberId, value]) => ({ memberId, summary: value.summary }))
      .sort((left, right) => left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0),
  };
}

export function planGateway8088BindingSnapshots(
  members: Gateway8088Member[],
  bindings: readonly One19BindingRow[],
  fetchedAt: string,
): { bindingSnapshots: PlannedBindingSnapshot[]; memberSnapshots: PlannedMemberSnapshot[] } {
  const byHash = new Map<string, One19BindingRow[]>();
  for (const binding of bindings) {
    if (typeof binding.id !== "string" || typeof binding.memberId !== "string" ||
        typeof binding.stationId !== "string" || typeof binding.accountHash !== "string") continue;
    const list = byHash.get(binding.accountHash) ?? [];
    list.push(binding);
    byHash.set(binding.accountHash, list);
  }
  const bindingSnapshots = new Map<string, PlannedBindingSnapshot>();
  const newestByMember = new Map<string, { binding: One19BindingRow; summary: ExternalSummary }>();
  for (const member of members) {
    if (!member || typeof member.username !== "string") continue;
    const matches = byHash.get(gateway8088AccountHash(member.username));
    if (!matches?.length) continue;
    let summary: ExternalSummary;
    try {
      summary = displaySummary("8088", {
        username: member.username,
        totalUsd: member.costUsdTotal,
        settledUsd: "0.0000",
        unsettledUsd: member.costUsdTotal,
        entryCount: 1,
        fetchedAt,
      });
    } catch {
      continue;
    }
    for (const binding of matches) {
      if (!bindingSnapshots.has(binding.id)) {
        bindingSnapshots.set(binding.id, {
          bindingId: binding.id,
          memberId: binding.memberId,
          stationId: binding.stationId,
          summary,
        });
      }
      const current = newestByMember.get(binding.memberId);
      if (!current || isNewerBinding(binding, current.binding)) {
        newestByMember.set(binding.memberId, { binding, summary });
      }
    }
  }
  return {
    bindingSnapshots: [...bindingSnapshots.values()].sort((left, right) =>
      left.bindingId < right.bindingId ? -1 : left.bindingId > right.bindingId ? 1 : 0),
    memberSnapshots: [...newestByMember.entries()]
      .map(([memberId, value]) => ({ memberId, summary: value.summary }))
      .sort((left, right) => left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0),
  };
}

/** Saves the 8088 supplier result and refreshes every matching member/binding snapshot. */
export async function persistGateway8088AdminResult(result: Gateway8088Summary): Promise<void> {
  await saveAdminSupplierSnapshot("8088", result);
  const db = getDatabase();
  const bindings = await db.prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
    account_hash AS accountHash, reviewed_at AS reviewedAt, created_at AS createdAt
    FROM station_bindings WHERE status='approved'`).all<One19BindingRow>();
  const planned = planGateway8088BindingSnapshots(result.members, bindings, result.fetchedAt);
  const failed = await saveSnapshotWrites([
    ...planned.bindingSnapshots.map(plan => () => saveBindingSnapshot(plan.bindingId, plan.memberId, plan.stationId, plan.summary)),
    ...planned.memberSnapshots.map(plan => () => saveSnapshot(plan.memberId, plan.summary)),
  ]);
  if (failed) throw new Error("8088 snapshot save failed");
}

export function planXlinkBindingSnapshots(
  members: XlinkMember[],
  bindings: readonly One19BindingRow[],
  fetchedAt: string,
): { bindingSnapshots: PlannedBindingSnapshot[]; memberSnapshots: PlannedMemberSnapshot[] } {
  const byHash = new Map<string, One19BindingRow[]>();
  for (const binding of bindings) {
    if (typeof binding.id !== "string" || typeof binding.memberId !== "string" ||
        typeof binding.stationId !== "string" || typeof binding.accountHash !== "string") continue;
    const list = byHash.get(binding.accountHash) ?? [];
    list.push(binding);
    byHash.set(binding.accountHash, list);
  }
  const bindingSnapshots = new Map<string, PlannedBindingSnapshot>();
  const newestByMember = new Map<string, { binding: One19BindingRow; summary: ExternalSummary }>();
  for (const member of members) {
    if (!member || typeof member.username !== "string") continue;
    const matches = byHash.get(xlinkAccountHash(member.username));
    if (!matches?.length) continue;
    let summary: ExternalSummary;
    try {
      summary = displaySummary("xlink", {
        username: member.username,
        totalUsd: member.subtreeUsd,
        settledUsd: "0.0000",
        unsettledUsd: member.subtreeUsd,
        entryCount: 1,
        fetchedAt,
      });
    } catch {
      continue;
    }
    for (const binding of matches) {
      if (!bindingSnapshots.has(binding.id)) {
        bindingSnapshots.set(binding.id, {
          bindingId: binding.id,
          memberId: binding.memberId,
          stationId: binding.stationId,
          summary,
        });
      }
      const current = newestByMember.get(binding.memberId);
      if (!current || isNewerBinding(binding, current.binding)) {
        newestByMember.set(binding.memberId, { binding, summary });
      }
    }
  }
  return {
    bindingSnapshots: [...bindingSnapshots.values()].sort((left, right) =>
      left.bindingId < right.bindingId ? -1 : left.bindingId > right.bindingId ? 1 : 0),
    memberSnapshots: [...newestByMember.entries()]
      .map(([memberId, value]) => ({ memberId, summary: value.summary }))
      .sort((left, right) => left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0),
  };
}

export function planLk999BindingSnapshots(
  members: Lk999Member[],
  bindings: readonly One19BindingRow[],
  fetchedAt: string,
): { bindingSnapshots: PlannedBindingSnapshot[]; memberSnapshots: PlannedMemberSnapshot[] } {
  const byHash = new Map<string, One19BindingRow[]>();
  for (const binding of bindings) {
    if (typeof binding.id !== "string" || typeof binding.memberId !== "string" ||
        typeof binding.stationId !== "string" || typeof binding.accountHash !== "string") continue;
    const list = byHash.get(binding.accountHash) ?? [];
    list.push(binding);
    byHash.set(binding.accountHash, list);
  }
  const bindingSnapshots = new Map<string, PlannedBindingSnapshot>();
  const newestByMember = new Map<string, { binding: One19BindingRow; summary: ExternalSummary }>();
  for (const member of members) {
    if (!member || typeof member.username !== "string") continue;
    const matches = byHash.get(lk999AccountHash(member.username));
    if (!matches?.length) continue;
    let summary: ExternalSummary;
    try {
      summary = displaySummary("lk999", {
        username: member.username,
        totalUsd: member.totalUsd,
        settledUsd: "0.0000",
        unsettledUsd: member.totalUsd,
        entryCount: 1,
        fetchedAt,
      });
    } catch {
      continue;
    }
    for (const binding of matches) {
      if (!bindingSnapshots.has(binding.id)) {
        bindingSnapshots.set(binding.id, {
          bindingId: binding.id,
          memberId: binding.memberId,
          stationId: binding.stationId,
          summary,
        });
      }
      const current = newestByMember.get(binding.memberId);
      if (!current || isNewerBinding(binding, current.binding)) {
        newestByMember.set(binding.memberId, { binding, summary });
      }
    }
  }
  return {
    bindingSnapshots: [...bindingSnapshots.values()].sort((left, right) =>
      left.bindingId < right.bindingId ? -1 : left.bindingId > right.bindingId ? 1 : 0),
    memberSnapshots: [...newestByMember.entries()]
      .map(([memberId, value]) => ({ memberId, summary: value.summary }))
      .sort((left, right) => left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0),
  };
}

/** Saves the lk999 supplier result and refreshes every matching member/binding snapshot. */
export async function persistLk999AdminResult(result: Lk999Summary): Promise<void> {
  await saveAdminSupplierSnapshot("lk999", result);
  const db = getDatabase();
  const bindings = await db.prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
    account_hash AS accountHash, reviewed_at AS reviewedAt, created_at AS createdAt
    FROM station_bindings WHERE status='approved'`).all<One19BindingRow>();
  const planned = planLk999BindingSnapshots(result.members, bindings, result.fetchedAt);
  const failed = await saveSnapshotWrites([
    ...planned.bindingSnapshots.map(plan => () => saveBindingSnapshot(plan.bindingId, plan.memberId, plan.stationId, plan.summary)),
    ...planned.memberSnapshots.map(plan => () => saveSnapshot(plan.memberId, plan.summary)),
  ]);
  if (failed) throw new Error("lk999 snapshot save failed");
}

/** Saves the Xlink supplier result and refreshes every matching member/binding snapshot. */
export async function persistXlinkAdminResult(result: XlinkSummary): Promise<void> {
  await saveAdminSupplierSnapshot("xlink", result);
  const db = getDatabase();
  const bindings = await db.prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
    account_hash AS accountHash, reviewed_at AS reviewedAt, created_at AS createdAt
    FROM station_bindings WHERE status='approved'`).all<One19BindingRow>();
  const planned = planXlinkBindingSnapshots(result.members, bindings, result.fetchedAt);
  const failed = await saveSnapshotWrites([
    ...planned.bindingSnapshots.map(plan => () => saveBindingSnapshot(plan.bindingId, plan.memberId, plan.stationId, plan.summary)),
    ...planned.memberSnapshots.map(plan => () => saveSnapshot(plan.memberId, plan.summary)),
  ]);
  if (failed) throw new Error("Xlink snapshot save failed");
}

/** Saves the OAI supplier result and refreshes every matching member/binding snapshot. */
export async function persistOaiAdminResult(result: OaiSummary): Promise<void> {
  await saveAdminSupplierSnapshot("oai", result);
  const db = getDatabase();
  const bindings = await db.prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
    account_hash AS accountHash, reviewed_at AS reviewedAt, created_at AS createdAt
    FROM station_bindings WHERE status='approved'`).all<One19BindingRow>();
  const planned = planOaiBindingSnapshots(result.members, bindings, result.fetchedAt);
  const failed = await saveSnapshotWrites([
    ...planned.bindingSnapshots.map(plan => () => saveBindingSnapshot(plan.bindingId, plan.memberId, plan.stationId, plan.summary)),
    ...planned.memberSnapshots.map(plan => () => saveSnapshot(plan.memberId, plan.summary)),
  ]);
  if (failed) throw new Error("OAI snapshot save failed");
}

/** Saves the Hotkey principal result and refreshes every matching member/binding snapshot. */
export async function persistHotkeyAdminResult(result: HotkeyPrincipalSummary): Promise<void> {
  await saveAdminSupplierSnapshot("hotkey", result);
  const db = getDatabase();
  const bindings = await db.prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
    account_hash AS accountHash, reviewed_at AS reviewedAt, created_at AS createdAt
    FROM station_bindings WHERE status='approved'`).all<One19BindingRow>();
  const planned = planHotkeyBindingSnapshots(result.members, bindings, result.fetchedAt);
  const failed = await saveSnapshotWrites([
    ...planned.bindingSnapshots.map(plan => () => saveBindingSnapshot(plan.bindingId, plan.memberId, plan.stationId, plan.summary)),
    ...planned.memberSnapshots.map(plan => () => saveSnapshot(plan.memberId, plan.summary)),
  ]);
  if (failed) throw new Error("Hotkey snapshot save failed");
}

async function refreshProvider(provider: SupplierCredentialProvider): Promise<"synced" | "unconfigured"> {
  const credentials = await getSavedSupplierCredentials(provider);
  if (!credentials) return "unconfigured";
  if (provider === "bykey") {
    let config = null;
    try {
      config = await getYesCaptchaConfig();
    } catch (error) {
      if (!(error instanceof YesCaptchaConfigError)) throw error;
    }
    const result = await readBykeyBills(credentials.username, credentials.password, config);
    await persistBykeyAdminResult(result);
    // The person-usage snapshot is auxiliary: its failure must never disrupt the
    // existing bills snapshot save or defer the whole provider sync.
    try {
      const usage = await readBykeyUsage(credentials.username, credentials.password, config);
      await saveBykeyUsage(usage, credentials.username);
    } catch {
      // Never log error details: they may belong to credentials or upstream responses.
      console.warn("Liangxu usage sync failed");
    }
    return "synced";
  }
  if (provider === "g1") {
    const result = await readG1Summary(credentials.username, credentials.password);
    await persistG1AdminResult(result);
    return "synced";
  }
  if (provider === "kangaroo") {
    const result = await readKangarooSummary(credentials.username, credentials.password);
    await persistKangarooAdminResult(result);
    return "synced";
  }
  if (provider === "supper") {
    const result = await readSupperSummary(credentials.username, credentials.password);
    await persistSupperAdminResult(result);
    return "synced";
  }
  if (provider === "tmd") {
    const result = await readTmdSummary(credentials.username, credentials.password);
    await persistTmdAdminResult(result);
    return "synced";
  }
  if (provider === "nonoapi") {
    const result = await readNonoapiSummary(credentials.username, credentials.password);
    await persistNonoapiAdminResult(result);
    return "synced";
  }
  if (provider === "hotkey") {
    const result = await readHotkeyPrincipalSummary(credentials.username, credentials.password);
    await persistHotkeyAdminResult(result);
    return "synced";
  }
  if (provider === "oai") {
    const result = await readOaiSummary(credentials.username, credentials.password);
    await persistOaiAdminResult(result);
    return "synced";
  }
  if (provider === "8088") {
    const result = await readGateway8088Summary(credentials.username, credentials.password);
    await persistGateway8088AdminResult(result);
    return "synced";
  }
  if (provider === "xlink") {
    const result = await readXlinkSummary(credentials.username, credentials.password);
    await persistXlinkAdminResult(result);
    return "synced";
  }
  if (provider === "lk999") {
    const result = await readLk999Summary(credentials.username, credentials.password);
    await persistLk999AdminResult(result);
    return "synced";
  }
  const result = await readOne19Finance(credentials.username, credentials.password);
  await persistOne19AdminResult(result);
  return "synced";
}

/** Claims the provider's lease and, when due, performs one upstream query. */
export async function syncSupplierSnapshots(provider: SupplierCredentialProvider): Promise<SupplierSyncOutcome> {
  const db = getDatabase();
  const now = Date.now();
  const leaseUntil = now + SYNC_LEASE_MS;
  await db.prepare(`INSERT IGNORE INTO admin_supplier_sync_state (provider, next_sync_ms, leased_until)
    VALUES (?, 0, 0)`).run(provider);
  const lease = await db.prepare(`UPDATE admin_supplier_sync_state SET next_sync_ms=?, leased_until=?
    WHERE provider=? AND next_sync_ms<=? AND leased_until<=?`).run(leaseUntil, leaseUntil, provider, now, now);
  if (lease.changes !== 1) return "idle";

  let outcome: SupplierSyncOutcome;
  let nextSyncMs: number;
  try {
    outcome = await refreshProvider(provider);
    nextSyncMs = now + (outcome === "synced" ? await supplierSyncIntervalMs(provider) : RETRY_INTERVAL_MS);
  } catch {
    // Never log error details: they may belong to credentials or upstream responses.
    outcome = "deferred";
    nextSyncMs = now + RETRY_INTERVAL_MS;
    console.warn("Supplier sync deferred");
  }
  try {
    await db.prepare(`UPDATE admin_supplier_sync_state SET next_sync_ms=?, leased_until=0
      WHERE provider=? AND leased_until=?`).run(nextSyncMs, provider, leaseUntil);
  } catch {
    console.warn("Supplier sync deferred");
  }
  return outcome;
}

export async function syncAllSupplierSnapshots(): Promise<Record<SupplierCredentialProvider, SupplierSyncOutcome>> {
  const result = {} as Record<SupplierCredentialProvider, SupplierSyncOutcome>;
  for (const provider of providers) {
    try {
      result[provider] = await syncSupplierSnapshots(provider);
    } catch {
      result[provider] = "deferred";
    }
  }
  return result;
}

export function startSupplierSyncWorker() {
  const runtime = globalThis as typeof globalThis & { paofuSupplierSyncTimer?: NodeJS.Timeout };
  if (runtime.paofuSupplierSyncTimer) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await syncAllSupplierSnapshots();
    } catch {
      console.warn("Supplier sync deferred");
    } finally {
      busy = false;
    }
  };
  runtime.paofuSupplierSyncTimer = setInterval(tick, TICK_MS);
  runtime.paofuSupplierSyncTimer.unref();
  void tick();
}

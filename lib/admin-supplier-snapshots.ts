import "server-only";
import type { ApiHubKnifeSummary } from "./apihub-knife";
import type { BykeyKnifeSummary } from "./bykey";
import type { G1Summary } from "./g1";
import type { KangarooSummary } from "./kangaroo";
import type { SupperSummary } from "./supper";
import type { TmdSummary } from "./tmd";
import type { NonoapiSummary } from "./nonoapi";
import type { One19ChildAccount, One19KnifeSummary } from "./one19";
import { open, seal } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import { getMissingSupplierVolumeProviders, recordSupplierVolumeSnapshot } from "./supplier-volume";
import type { SupplierCredentialProvider } from "./admin-supplier-credentials";

export type AdminSupplierSnapshotProvider = SupplierCredentialProvider | "apihub";

export type AdminSupplierResult =
  | { provider: "bykey"; result: BykeyKnifeSummary }
  | { provider: "119"; result: One19KnifeSummary }
  | { provider: "apihub"; result: ApiHubKnifeSummary }
  | { provider: "g1"; result: G1Summary }
  | { provider: "kangaroo"; result: KangarooSummary }
  | { provider: "supper"; result: SupperSummary }
  | { provider: "tmd"; result: TmdSummary }
  | { provider: "nonoapi"; result: NonoapiSummary };

type SnapshotRow = { provider: string; snapshot_box: Buffer; fetched_at: string };

const context = (provider: AdminSupplierSnapshotProvider) =>
  JSON.stringify(["admin-supplier-snapshot", provider]);
const usd = /^-?\d+\.\d{4}$/;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

function isText(value: unknown, max = 256): value is string {
  return typeof value === "string" && !!value && value.length <= max && !/[\s\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value);
}
function isUsd(value: unknown): value is string {
  return typeof value === "string" && usd.test(value);
}
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function isFetchedAt(value: unknown): value is string {
  if (typeof value !== "string" || !timestamp.test(value)) return false;
  const date = new Date(value);
  const canonical = value.length === 20 ? value.slice(0, -1) + ".000Z" : value;
  return Number.isFinite(date.getTime()) && date.toISOString() === canonical;
}

function validBykey(value: unknown): BykeyKnifeSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isUsd(row.settledUsd) || !isUsd(row.unsettledUsd) ||
      !isCount(row.entryCount) || !isFetchedAt(row.fetchedAt) || !Array.isArray(row.products) ||
      row.products.length > 20 || row.products.some(product => typeof product !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(product))) {
    return null;
  }
  return {
    username: row.username,
    totalUsd: row.totalUsd,
    settledUsd: row.settledUsd,
    unsettledUsd: row.unsettledUsd,
    entryCount: row.entryCount,
    products: [...row.products as string[]],
    fetchedAt: row.fetchedAt,
  };
}

function validApiHub(value: unknown): ApiHubKnifeSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isUsd(row.settledUsd) || !isUsd(row.unsettledUsd) ||
      !isCount(row.entryCount) || !isFetchedAt(row.fetchedAt)) return null;
  return {
    username: row.username,
    totalUsd: row.totalUsd,
    settledUsd: row.settledUsd,
    unsettledUsd: row.unsettledUsd,
    entryCount: row.entryCount,
    fetchedAt: row.fetchedAt,
  };
}

function validG1(value: unknown): G1Summary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.users) || row.users.length > 10_000) return null;
  const users = [];
  for (const rawUser of row.users) {
    if (!rawUser || typeof rawUser !== "object" || Array.isArray(rawUser)) return null;
    const user = rawUser as Record<string, unknown>;
    if (!isText(user.username, 128) || !isUsd(user.totalUsd)) return null;
    users.push({ username: user.username, totalUsd: user.totalUsd });
  }
  return { username: row.username, totalUsd: row.totalUsd, users, fetchedAt: row.fetchedAt };
}

function validKangaroo(value: unknown): KangarooSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.users) || row.users.length > 10_000) return null;
  const users = [];
  for (const rawUser of row.users) {
    if (!rawUser || typeof rawUser !== "object" || Array.isArray(rawUser)) return null;
    const user = rawUser as Record<string, unknown>;
    if (!isText(user.username, 128) || !isUsd(user.totalUsd)) return null;
    users.push({ username: user.username, totalUsd: user.totalUsd });
  }
  return { username: row.username, totalUsd: row.totalUsd, users, fetchedAt: row.fetchedAt };
}

function validSupper(value: unknown): SupperSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.users) || row.users.length > 10_000) return null;
  const users = [];
  for (const rawUser of row.users) {
    if (!rawUser || typeof rawUser !== "object" || Array.isArray(rawUser)) return null;
    const user = rawUser as Record<string, unknown>;
    if (!isText(user.username, 128) || !isUsd(user.totalUsd)) return null;
    users.push({ username: user.username, totalUsd: user.totalUsd });
  }
  return { username: row.username, totalUsd: row.totalUsd, users, fetchedAt: row.fetchedAt };
}

function validTmd(value: unknown): TmdSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.users) || row.users.length > 10_000) return null;
  const users = [];
  for (const rawUser of row.users) {
    if (!rawUser || typeof rawUser !== "object" || Array.isArray(rawUser)) return null;
    const user = rawUser as Record<string, unknown>;
    if (!isText(user.username, 128) || !isUsd(user.totalUsd)) return null;
    users.push({ username: user.username, totalUsd: user.totalUsd });
  }
  return { username: row.username, totalUsd: row.totalUsd, users, fetchedAt: row.fetchedAt };
}

function validNonoapi(value: unknown): NonoapiSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.users) || row.users.length > 10_000) return null;
  const users = [];
  for (const rawUser of row.users) {
    if (!rawUser || typeof rawUser !== "object" || Array.isArray(rawUser)) return null;
    const user = rawUser as Record<string, unknown>;
    if (!isText(user.username, 128) || !isUsd(user.totalUsd)) return null;
    users.push({ username: user.username, totalUsd: user.totalUsd });
  }
  return { username: row.username, totalUsd: row.totalUsd, users, fetchedAt: row.fetchedAt };
}

function validChild(value: unknown): One19ChildAccount | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username) || !isUsd(row.modelBillUsd) ||
      !(row.pricedPayableUsd === null || isUsd(row.pricedPayableUsd)) ||
      !isCount(row.pendingCount) || !isUsd(row.prepaidUsd) || !isUsd(row.settledUsd) ||
      !isUsd(row.unsettledUsd) || !isCount(row.entryCount)) return null;
  return {
    username: row.username,
    modelBillUsd: row.modelBillUsd,
    pricedPayableUsd: row.pricedPayableUsd as string | null,
    pendingCount: row.pendingCount,
    prepaidUsd: row.prepaidUsd,
    settledUsd: row.settledUsd,
    unsettledUsd: row.unsettledUsd,
    entryCount: row.entryCount,
  };
}

function validOne19(value: unknown): One19KnifeSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isUsd(row.settledUsd) || !isUsd(row.unsettledUsd) ||
      !isCount(row.entryCount) || !isFetchedAt(row.fetchedAt) || !Array.isArray(row.children) ||
      row.children.length > 10_000) return null;
  const children: One19ChildAccount[] = [];
  for (const child of row.children) {
    const parsed = validChild(child);
    if (!parsed) return null;
    children.push(parsed);
  }
  return {
    username: row.username,
    totalUsd: row.totalUsd,
    settledUsd: row.settledUsd,
    unsettledUsd: row.unsettledUsd,
    entryCount: row.entryCount,
    fetchedAt: row.fetchedAt,
    children,
  };
}

export async function saveAdminSupplierSnapshot(provider: "bykey", result: BykeyKnifeSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "119", result: One19KnifeSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "apihub", result: ApiHubKnifeSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "g1", result: G1Summary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "kangaroo", result: KangarooSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "supper", result: SupperSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "tmd", result: TmdSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "nonoapi", result: NonoapiSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(
  provider: AdminSupplierSnapshotProvider,
  result: BykeyKnifeSummary | One19KnifeSummary | ApiHubKnifeSummary | G1Summary | KangarooSummary | SupperSummary | TmdSummary | NonoapiSummary,
): Promise<void> {
  const validated = provider === "bykey" ? validBykey(result)
    : provider === "119" ? validOne19(result)
      : provider === "apihub" ? validApiHub(result)
        : provider === "g1" ? validG1(result)
          : provider === "kangaroo" ? validKangaroo(result)
            : provider === "supper" ? validSupper(result)
              : provider === "tmd" ? validTmd(result) : validNonoapi(result);
  if (!validated) throw new TypeError("Invalid admin supplier result");
  const box = seal(JSON.stringify({ provider, result: validated }), context(provider));
  await getDatabase().prepare(`INSERT INTO admin_supplier_snapshots (provider, snapshot_box, fetched_at)
    VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE snapshot_box=VALUES(snapshot_box), fetched_at=VALUES(fetched_at)`)
    .run(provider, box, validated.fetchedAt);
  await recordSupplierVolumeSnapshot(provider, validated.username, validated.totalUsd, validated.fetchedAt);
}

export async function getAdminSupplierSnapshot(provider: "bykey"): Promise<BykeyKnifeSummary | null>;
export async function getAdminSupplierSnapshot(provider: "119"): Promise<One19KnifeSummary | null>;
export async function getAdminSupplierSnapshot(provider: "apihub"): Promise<ApiHubKnifeSummary | null>;
export async function getAdminSupplierSnapshot(provider: "g1"): Promise<G1Summary | null>;
export async function getAdminSupplierSnapshot(provider: "kangaroo"): Promise<KangarooSummary | null>;
export async function getAdminSupplierSnapshot(provider: "supper"): Promise<SupperSummary | null>;
export async function getAdminSupplierSnapshot(provider: "tmd"): Promise<TmdSummary | null>;
export async function getAdminSupplierSnapshot(provider: "nonoapi"): Promise<NonoapiSummary | null>;
export async function getAdminSupplierSnapshot(
  provider: AdminSupplierSnapshotProvider,
): Promise<BykeyKnifeSummary | One19KnifeSummary | ApiHubKnifeSummary | G1Summary | KangarooSummary | SupperSummary | TmdSummary | NonoapiSummary | null>;
export async function getAdminSupplierSnapshot(
  provider: AdminSupplierSnapshotProvider,
): Promise<BykeyKnifeSummary | One19KnifeSummary | ApiHubKnifeSummary | G1Summary | KangarooSummary | SupperSummary | TmdSummary | NonoapiSummary | null> {
  const row = await getDatabase().prepare(
    "SELECT provider, snapshot_box, fetched_at FROM admin_supplier_snapshots WHERE provider = ?",
  ).get<SnapshotRow>(provider);
  if (!row || row.provider !== provider) return null;
  let plaintext: Buffer | null = null;
  try {
    plaintext = open(row.snapshot_box, context(provider));
    const parsed = JSON.parse(plaintext.toString("utf8")) as { provider?: unknown; result?: unknown };
    if (parsed.provider !== provider) return null;
    const result = provider === "bykey" ? validBykey(parsed.result)
      : provider === "119" ? validOne19(parsed.result)
        : provider === "apihub" ? validApiHub(parsed.result)
          : provider === "g1" ? validG1(parsed.result)
            : provider === "kangaroo" ? validKangaroo(parsed.result)
              : provider === "supper" ? validSupper(parsed.result)
                : provider === "tmd" ? validTmd(parsed.result) : validNonoapi(parsed.result);
    if (!result || result.fetchedAt !== row.fetched_at) return null;
    return result;
  } catch {
    return null;
  } finally {
    plaintext?.fill(0);
  }
}

/** Seeds lifetime supplier volume rows from snapshots saved before volume tracking existed. */
export async function backfillSupplierVolumeTotals(): Promise<void> {
  const missing = await getMissingSupplierVolumeProviders();
  if (!missing.length) return;
  const readSnapshot = getAdminSupplierSnapshot as (
    provider: (typeof missing)[number],
  ) => Promise<{ username: string; totalUsd: string; fetchedAt: string } | null>;
  for (const provider of missing) {
    try {
      const snapshot = await readSnapshot(provider);
      if (!snapshot) continue;
      await recordSupplierVolumeSnapshot(provider, snapshot.username, snapshot.totalUsd, snapshot.fetchedAt);
    } catch {
      // Leave this provider to the next sync or page load; never break the page.
    }
  }
}

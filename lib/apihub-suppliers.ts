import "server-only";
import { apiHubAccountHash } from "./apihub-account";
import { displaySummary, parseExternalSummary } from "./external-summary";
import { open, seal } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import { supplierAccountHash } from "./supplier-account-hash";

export type ApiHubSupplierInput = {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
};

export type ApiHubSupplierRecord = ApiHubSupplierInput & { fetchedAt: string };

type SupplierRow = { account_hash: string; username_box: Buffer; summary_box: Buffer; fetched_at: string };

const usernameContext = (accountHash: string) => JSON.stringify(["apihub-supplier-username", accountHash]);
const summaryContext = (accountHash: string) => JSON.stringify(["apihub-supplier-summary", accountHash]);

function readText(box: Buffer, context: string) {
  const plaintext = open(box, context);
  try { return plaintext.toString("utf8"); } finally { plaintext.fill(0); }
}

/**
 * Saves every supplier returned by the org_admin downstream statement, not only
 * accounts already linked to members. Validation happens before the transaction
 * so malformed upstream rows never replace previously saved data.
 */
export async function saveApiHubSuppliers(
  suppliers: readonly ApiHubSupplierInput[],
  fetchedAt: string,
  masterUsername?: string,
): Promise<number> {
  const entries = suppliers.map(supplier => {
    if (typeof supplier?.username !== "string") throw new TypeError("Invalid supplier username");
    const summary = displaySummary("apihub", {
      username: supplier.username,
      totalUsd: supplier.totalUsd,
      settledUsd: supplier.settledUsd,
      unsettledUsd: supplier.unsettledUsd,
      entryCount: supplier.entryCount,
      fetchedAt,
    });
    const accountHash = apiHubAccountHash(supplier.username);
    return {
      accountHash,
      usernameBox: seal(supplier.username, usernameContext(accountHash)),
      summaryBox: seal(JSON.stringify(summary), summaryContext(accountHash)),
      fetchedAt,
    };
  });
  const db = getDatabase();
  await db.transaction(async () => {
    // A stale worker can finish after a newer sync; ignore its entire result.
    const latest = await db.prepare(`SELECT fetched_at FROM apihub_suppliers
      ORDER BY fetched_at DESC LIMIT 1 FOR UPDATE`).get<{ fetched_at: string }>();
    if (latest && latest.fetched_at > fetchedAt) return;
    await db.prepare("DELETE FROM apihub_suppliers WHERE fetched_at < ?").run(fetchedAt);
    for (const entry of entries) {
      await db.prepare(`INSERT INTO apihub_suppliers (account_hash, username_box, summary_box, fetched_at)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          username_box = IF(VALUES(fetched_at) > fetched_at, VALUES(username_box), username_box),
          summary_box = IF(VALUES(fetched_at) > fetched_at, VALUES(summary_box), summary_box),
          fetched_at = IF(VALUES(fetched_at) > fetched_at, VALUES(fetched_at), fetched_at)`)
        .run(entry.accountHash, entry.usernameBox, entry.summaryBox, entry.fetchedAt);
    }
    if (masterUsername) {
      const masterHash = supplierAccountHash("apihub", masterUsername);
      await db.prepare("DELETE FROM apihub_supplier_accounts WHERE master_hash = ?").run(masterHash);
      for (const entry of entries) {
        await db.prepare(`INSERT INTO apihub_supplier_accounts
          (master_hash, account_hash, username_box, summary_box, fetched_at)
          VALUES (?, ?, ?, ?, ?)`)
          .run(masterHash, entry.accountHash, entry.usernameBox, entry.summaryBox, entry.fetchedAt);
      }
    }
  });
  return entries.length;
}

export const APIHUB_SUPPLIERS_PAGE_SIZE = 20;

export function parseApiHubSuppliersPage(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string" || !/^[1-9]\d{0,7}$/.test(value)) return 1;
  return Number(value);
}

export async function getApiHubSuppliersLatestFetchedAt(): Promise<string | null> {
  const row = await getDatabase().prepare(`SELECT MAX(fetched_at) AS latest FROM apihub_suppliers`)
    .get<{ latest: string | null }>();
  return typeof row?.latest === "string" && row.latest ? row.latest : null;
}

export async function getApiHubSuppliersPage(
  page: number,
  pageSize: number = APIHUB_SUPPLIERS_PAGE_SIZE,
): Promise<{
  suppliers: ApiHubSupplierRecord[];
  total: number;
  page: number;
  pageCount: number;
  latestFetchedAt: string | null;
}> {
  const safePage = Number.isSafeInteger(page) && page > 0 ? page : 1;
  const safeSize = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : APIHUB_SUPPLIERS_PAGE_SIZE;
  const [all, latestFetchedAt] = await Promise.all([
    getApiHubSuppliers(),
    getApiHubSuppliersLatestFetchedAt(),
  ]);
  const pageCount = Math.max(1, Math.ceil(all.length / safeSize));
  const currentPage = Math.min(safePage, pageCount);
  const start = (currentPage - 1) * safeSize;
  return {
    suppliers: all.slice(start, start + safeSize),
    total: all.length,
    page: currentPage,
    pageCount,
    latestFetchedAt,
  };
}

function mapSupplierRows(rows: SupplierRow[]): ApiHubSupplierRecord[] {
  return rows.map(row => {
    const username = readText(row.username_box, usernameContext(row.account_hash));
    if (apiHubAccountHash(username) !== row.account_hash) throw new Error("Invalid supplier record");
    let raw: unknown;
    try { raw = JSON.parse(readText(row.summary_box, summaryContext(row.account_hash))); }
    catch { throw new Error("Invalid supplier record"); }
    const summary = parseExternalSummary(raw);
    if (summary.provider !== "apihub" || summary.fetchedAt !== row.fetched_at) {
      throw new Error("Invalid supplier record");
    }
    return {
      username,
      totalUsd: summary.totalUsd,
      settledUsd: summary.settledUsd,
      unsettledUsd: summary.unsettledUsd,
      entryCount: summary.entryCount,
      fetchedAt: summary.fetchedAt,
    };
  }).sort((left, right) => {
    const a = left.username.toLowerCase();
    const b = right.username.toLowerCase();
    return a < b ? -1 : a > b ? 1 : left.username < right.username ? -1 : left.username > right.username ? 1 : 0;
  });
}

export async function getApiHubSuppliers(): Promise<ApiHubSupplierRecord[]> {
  const rows = await getDatabase().prepare(`SELECT account_hash, username_box, summary_box, fetched_at
    FROM apihub_suppliers ORDER BY account_hash`).all<SupplierRow>();
  return mapSupplierRows(rows);
}

/** Downstream supplier directory saved for one master supplier account. */
export async function getApiHubSupplierAccountPage(
  masterUsername: string,
  page: number,
  pageSize: number = APIHUB_SUPPLIERS_PAGE_SIZE,
): Promise<{
  suppliers: ApiHubSupplierRecord[];
  total: number;
  page: number;
  pageCount: number;
  latestFetchedAt: string | null;
}> {
  const masterHash = supplierAccountHash("apihub", masterUsername);
  const rows = await getDatabase().prepare(`SELECT account_hash, username_box, summary_box, fetched_at
    FROM apihub_supplier_accounts WHERE master_hash = ? ORDER BY account_hash`)
    .all<SupplierRow>(masterHash);
  const all = mapSupplierRows(rows);
  const safePage = Number.isSafeInteger(page) && page > 0 ? page : 1;
  const safeSize = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : APIHUB_SUPPLIERS_PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(all.length / safeSize));
  const currentPage = Math.min(safePage, pageCount);
  const start = (currentPage - 1) * safeSize;
  let latestFetchedAt: string | null = null;
  for (const supplier of all) {
    if (latestFetchedAt === null || supplier.fetchedAt > latestFetchedAt) latestFetchedAt = supplier.fetchedAt;
  }
  return {
    suppliers: all.slice(start, start + safeSize),
    total: all.length,
    page: currentPage,
    pageCount,
    latestFetchedAt,
  };
}

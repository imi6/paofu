import "server-only";
import { BYKEY_USAGE_PRODUCT, validateBykeyUsage, type BykeyUsageSummary } from "./bykey";
import { getDatabase } from "./mysql";
import { supplierAccountHash } from "./supplier-account-hash";

export interface BykeyPersonUsageRecord {
  product: string;
  username: string;
  name: string;
  team: string;
  uiRole: string;
  accounts: number;
  requests: number;
  tokens: number;
  /** Raw decimal string from upstream; never convert to Number. */
  usd: string;
  cny: string;
  hasData: boolean;
  fromDate: string;
  toDate: string;
  fetchedAt: string;
}

type Row = {
  product: string; username: string; name: string; team: string; ui_role: string;
  accounts: number | string; requests: number | string; tokens: number | string;
  usd: string; cny: string; has_data: number | string;
  from_date: string; to_date: string; fetched_at: string;
};

const isoFetchedAt = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

function compareDecimal(left: string, right: string): number {
  const negativeLeft = left.startsWith("-");
  const negativeRight = right.startsWith("-");
  if (negativeLeft !== negativeRight) return negativeLeft ? -1 : 1;
  const sign = negativeLeft ? -1 : 1;
  const absLeft = negativeLeft ? left.slice(1) : left;
  const absRight = negativeRight ? right.slice(1) : right;
  const [leftWhole, leftFraction = ""] = absLeft.split(".");
  const [rightWhole, rightFraction = ""] = absRight.split(".");
  const wholeLeft = leftWhole.replace(/^0+/, "");
  const wholeRight = rightWhole.replace(/^0+/, "");
  if (wholeLeft.length !== wholeRight.length) return sign * (wholeLeft.length - wholeRight.length);
  if (wholeLeft !== wholeRight) return sign * (wholeLeft < wholeRight ? -1 : 1);
  const width = Math.max(leftFraction.length, rightFraction.length);
  const fractionLeft = leftFraction.padEnd(width, "0");
  const fractionRight = rightFraction.padEnd(width, "0");
  if (fractionLeft === fractionRight) return 0;
  return sign * (fractionLeft < fractionRight ? -1 : 1);
}

/**
 * Atomically replaces the stored near-30-day person snapshot for one product.
 * Deleting and re-inserting inside a transaction guarantees no partial snapshot is visible.
 */
export async function saveBykeyUsage(usage: BykeyUsageSummary, masterUsername?: string): Promise<number> {
  if (typeof usage?.fetchedAt !== "string" || !isoFetchedAt.test(usage.fetchedAt) ||
      !Number.isFinite(Date.parse(usage.fetchedAt))) {
    throw new TypeError("Invalid Liangxu usage snapshot");
  }
  const { fetchedAt: _fetchedAt, ...payload } = usage;
  let validated: ReturnType<typeof validateBykeyUsage>;
  try {
    validated = validateBykeyUsage(payload, { product: usage.product, from: usage.from, to: usage.to });
  } catch {
    throw new TypeError("Invalid Liangxu usage snapshot");
  }
  const db = getDatabase();
  await db.transaction(async () => {
    await db.prepare("DELETE FROM bykey_person_usage WHERE product = ?").run(validated.product);
    const insert = db.prepare(`INSERT INTO bykey_person_usage
      (product, username, name, team, ui_role, accounts, requests, tokens, usd, cny, has_data, from_date, to_date, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const person of validated.people) {
      await insert.run(
        validated.product, person.username, person.name, person.team, person.uiRole,
        person.accounts, person.requests, person.tokens, person.usd, person.cny,
        person.hasData ? 1 : 0, validated.from, validated.to, usage.fetchedAt,
      );
    }
    if (masterUsername) {
      const masterHash = supplierAccountHash("bykey", masterUsername);
      await db.prepare("DELETE FROM bykey_person_usage_accounts WHERE master_hash = ?").run(masterHash);
      const insertHistory = db.prepare(`INSERT INTO bykey_person_usage_accounts
        (master_hash, product, username, name, team, ui_role, accounts, requests, tokens, usd, cny, has_data, from_date, to_date, fetched_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const person of validated.people) {
        await insertHistory.run(
          masterHash, validated.product, person.username, person.name, person.team, person.uiRole,
          person.accounts, person.requests, person.tokens, person.usd, person.cny,
          person.hasData ? 1 : 0, validated.from, validated.to, usage.fetchedAt,
        );
      }
    }
  });
  return validated.people.length;
}

export const BYKEY_USAGE_PAGE_SIZE = 20;

export function parseBykeyUsagePage(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string" || !/^[1-9]\d{0,7}$/.test(value)) return 1;
  return Number(value);
}

export type BykeyUsagePage = {
  people: BykeyPersonUsageRecord[];
  total: number;
  page: number;
  pageCount: number;
  latestFetchedAt: string | null;
  fromDate: string | null;
  toDate: string | null;
  totalUsd: string | null;
};

function sumUsdToFour(values: readonly string[]): string | null {
  let scale = 0;
  const parts: Array<{ negative: boolean; whole: string; fraction: string }> = [];
  for (const value of values) {
    const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
    if (!match) return null;
    scale = Math.max(scale, (match[3] ?? "").length);
    parts.push({ negative: match[1] === "-", whole: match[2], fraction: match[3] ?? "" });
  }
  let sum = 0n;
  for (const part of parts) {
    const units = BigInt(part.whole + part.fraction.padEnd(scale, "0"));
    sum += part.negative ? -units : units;
  }
  if (scale <= 4) {
    const scaled = sum * 10n ** BigInt(4 - scale);
    const negative = scaled < 0n;
    const abs = negative ? -scaled : scaled;
    return `${negative ? "-" : ""}${abs / 10_000n}.${String(abs % 10_000n).padStart(4, "0")}`;
  }
  const divisor = 10n ** BigInt(scale - 4);
  const negative = sum < 0n;
  const abs = negative ? -sum : sum;
  const rounded = (abs + divisor / 2n) / divisor;
  return `${negative && rounded !== 0n ? "-" : ""}${rounded / 10_000n}.${String(rounded % 10_000n).padStart(4, "0")}`;
}

function mapUsageRows(rows: Row[]): BykeyPersonUsageRecord[] {
  const records: BykeyPersonUsageRecord[] = rows.map(row => ({
    product: row.product,
    username: row.username,
    name: row.name,
    team: row.team,
    uiRole: row.ui_role,
    accounts: safeCount(row.accounts),
    requests: safeCount(row.requests),
    tokens: safeCount(row.tokens),
    usd: row.usd,
    cny: row.cny,
    hasData: Number(row.has_data) === 1,
    fromDate: row.from_date,
    toDate: row.to_date,
    fetchedAt: row.fetched_at,
  }));
  records.sort((left, right) => compareDecimal(right.usd, left.usd) ||
    (left.username < right.username ? -1 : left.username > right.username ? 1 : 0));
  return records;
}

function usagePageFromRecords(all: BykeyPersonUsageRecord[], page: number, pageSize: number): BykeyUsagePage {
  const safePage = Number.isSafeInteger(page) && page > 0 ? page : 1;
  const safeSize = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : BYKEY_USAGE_PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(all.length / safeSize));
  const currentPage = Math.min(safePage, pageCount);
  const start = (currentPage - 1) * safeSize;
  let latestFetchedAt: string | null = null;
  for (const row of all) {
    if (latestFetchedAt === null || row.fetchedAt > latestFetchedAt) latestFetchedAt = row.fetchedAt;
  }
  const first = all[0] ?? null;
  return {
    people: all.slice(start, start + safeSize),
    total: all.length,
    page: currentPage,
    pageCount,
    latestFetchedAt,
    fromDate: first?.fromDate ?? null,
    toDate: first?.toDate ?? null,
    totalUsd: sumUsdToFour(all.map(row => row.usd)),
  };
}

/** Person usage saved for one master supplier account (retained after switching accounts). */
export async function getBykeyPersonUsageAccountPage(
  masterUsername: string,
  page: number,
  pageSize: number = BYKEY_USAGE_PAGE_SIZE,
): Promise<BykeyUsagePage> {
  const masterHash = supplierAccountHash("bykey", masterUsername);
  const rows = await getDatabase().prepare(`SELECT product, username, name, team, ui_role,
    accounts, requests, tokens, usd, cny, has_data, from_date, to_date, fetched_at
    FROM bykey_person_usage_accounts WHERE master_hash = ?`).all<Row>(masterHash);
  return usagePageFromRecords(mapUsageRows(rows), page, pageSize);
}

export async function getBykeyPersonUsagePage(
  page: number,
  pageSize: number = BYKEY_USAGE_PAGE_SIZE,
): Promise<BykeyUsagePage> {
  return usagePageFromRecords(await getBykeyPersonUsage(), page, pageSize);
}

function safeCount(value: number | string): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

/** Reads the stored snapshot ordered by usage descending, then username. */
export async function getBykeyPersonUsage(product: string = BYKEY_USAGE_PRODUCT): Promise<BykeyPersonUsageRecord[]> {
  const rows = await getDatabase().prepare(`SELECT product, username, name, team, ui_role,
    accounts, requests, tokens, usd, cny, has_data, from_date, to_date, fetched_at
    FROM bykey_person_usage WHERE product = ?`).all<Row>(product);
  const records: BykeyPersonUsageRecord[] = rows.map(row => ({
    product: row.product,
    username: row.username,
    name: row.name,
    team: row.team,
    uiRole: row.ui_role,
    accounts: safeCount(row.accounts),
    requests: safeCount(row.requests),
    tokens: safeCount(row.tokens),
    usd: row.usd,
    cny: row.cny,
    hasData: Number(row.has_data) === 1,
    fromDate: row.from_date,
    toDate: row.to_date,
    fetchedAt: row.fetched_at,
  }));
  records.sort((left, right) => compareDecimal(right.usd, left.usd) ||
    (left.username < right.username ? -1 : left.username > right.username ? 1 : 0));
  return records;
}

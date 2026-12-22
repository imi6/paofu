import "server-only";
import { knifeUnitsToFour } from "./knife-usd";

const loginUrl = "https://apihub.nicoai.store/api/v1/auth/login";
const statementsUrl = "https://apihub.nicoai.store/api/v1/statements?settlement=downstream";
const maxLoginBytes = 64 * 1024;
const maxStatementsBytes = 4 * 1024 * 1024;
const maxItems = 50_000;
const timeoutMs = 15_000;
const unitScale = 18;
const maxAbsoluteUnits = 10n ** 33n;

export type ApiHubKnifeErrorCode =
  | "invalidUsername"
  | "invalidPassword"
  | "auth"
  | "notSupplier"
  | "unavailable"
  | "verification"
  | "invalidResponse";

export class ApiHubKnifeError extends Error {
  constructor(readonly code: ApiHubKnifeErrorCode) {
    // Never include upstream bodies, credentials or tokens in an error.
    super("APIHub query failed");
    this.name = "ApiHubKnifeError";
  }
}

/** Encrypted rotating `_ok3_` cookie store used to pass APIHub's browser verification. */
export interface ApiHubCookieJar {
  read(): Promise<string | null>;
  write(cookie: string): Promise<void>;
}

const guardCookiePattern = /^[A-Za-z0-9._~+/=-]{1,512}$/;
let guardCookieQueue: Promise<void> = Promise.resolve();

async function withGuardCookieLock<T>(cookies: ApiHubCookieJar | undefined, task: () => Promise<T>): Promise<T> {
  if (!cookies) return task();
  const previous = guardCookieQueue;
  let release!: () => void;
  guardCookieQueue = new Promise<void>(resolve => { release = resolve; });
  await previous;
  try { return await task(); }
  finally { release(); }
}

function responseGuardCookie(response: Response): string | null {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const lines = typeof headers.getSetCookie === "function"
    ? headers.getSetCookie()
    : [headers.get("set-cookie") ?? ""];
  for (const line of lines) {
    const match = /(?:^|[,;]\s*)_ok3_=([^;,]*)/.exec(line);
    if (match && guardCookiePattern.test(match[1])) return match[1];
  }
  return null;
}

async function syncGuardCookie(response: Response, cookies: ApiHubCookieJar | undefined): Promise<string | null> {
  if (!cookies) return null;
  const next = responseGuardCookie(response);
  if (!next) return null;
  try {
    await cookies.write(next);
  } catch {
    throw new ApiHubKnifeError("unavailable");
  }
  return next;
}

export interface ApiHubKnifeSummary {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  fetchedAt: string;
}

/** Per-downstream-supplier balance parsed from an org_admin downstream statement. */
export interface ApiHubDownstreamSupplier {
  /** Upstream spelling of `supplier_username` (matched case-insensitively by callers). */
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
}

export interface ApiHubDownstreamResult {
  summary: ApiHubKnifeSummary;
  perSupplier: ApiHubDownstreamSupplier[];
}

function readCredentials(username: unknown, password: unknown) {
  if (typeof username !== "string") throw new ApiHubKnifeError("invalidUsername");
  const normalized = username.trim();
  if (!normalized || normalized.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    throw new ApiHubKnifeError("invalidUsername");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new ApiHubKnifeError("invalidPassword");
  }
  return { username: normalized, password };
}

function invalidResponse(): never {
  throw new ApiHubKnifeError("invalidResponse");
}

function discard(response: Response) {
  try {
    void response.body?.cancel().catch(() => {});
  } catch {
    // The error body is intentionally ignored.
  }
}

async function looksLikeGuardPage(response: Response): Promise<boolean> {
  if (!response.body) return false;
  const reader = response.body.getReader();
  const bytes = new Uint8Array(4096);
  let length = 0;
  try {
    while (length < bytes.length) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) break;
      const take = Math.min(value.byteLength, bytes.length - length);
      bytes.set(value.subarray(0, take), length);
      length += take;
      if (take < value.byteLength) break;
    }
  } catch {
    return false;
  } finally {
    void reader.cancel().catch(() => {});
  }
  return new TextDecoder("utf-8").decode(bytes.subarray(0, length)).includes("/_guard/");
}

async function readJson(response: Response, maxBytes: number): Promise<unknown> {
  if (response.status !== 200) {
    discard(response);
    throw new ApiHubKnifeError("unavailable");
  }
  if (response.redirected) {
    discard(response);
    invalidResponse();
  }
  const contentType = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    // APIHub's anti-bot guard answers JSON endpoints with a small HTML click-verification page.
    if (contentType === "text/html" && await looksLikeGuardPage(response)) {
      throw new ApiHubKnifeError("verification");
    }
    discard(response);
    invalidResponse();
  }
  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > maxBytes)) invalidResponse();
  if (!response.body) invalidResponse();

  const reader = response.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || length + value.byteLength > maxBytes) invalidResponse();
      bytes.set(value, length);
      length += value.byteLength;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length));
  } catch {
    invalidResponse();
  }
  try {
    // Node 24 exposes the original numeric token, preserving finance values exactly.
    return JSON.parse(text, (_key: string, value: unknown, context?: { source?: string }) => {
      if (typeof value !== "number") return value;
      if (!context || typeof context.source !== "string") invalidResponse();
      return context.source;
    });
  } catch (error) {
    if (error instanceof ApiHubKnifeError) throw error;
    invalidResponse();
  }
}

function objectValue(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalidResponse();
  return value as Record<string, unknown>;
}

function exactUnits(raw: unknown): bigint {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 64 ||
      !/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw)) invalidResponse();
  const [mantissa, exponentText] = raw.toLowerCase().split("e");
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 30) invalidResponse();
  const negative = mantissa.startsWith("-");
  const unsigned = negative ? mantissa.slice(1) : mantissa;
  const [whole, fraction = ""] = unsigned.split(".");
  if (whole.length + fraction.length > 36) invalidResponse();
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return 0n;

  const scaledExponent = exponent - fraction.length + unitScale;
  let units: bigint;
  if (scaledExponent >= 0) {
    if (scaledExponent > 36) invalidResponse();
    units = BigInt(digits) * 10n ** BigInt(scaledExponent);
  } else {
    const dropped = -scaledExponent;
    if (dropped >= digits.length || !/^0+$/.test(digits.slice(-dropped))) invalidResponse();
    units = BigInt(digits.slice(0, -dropped));
  }
  if (units > maxAbsoluteUnits) invalidResponse();
  return negative ? -units : units;
}

function summarizeStatements(payload: unknown): Omit<ApiHubKnifeSummary, "username" | "fetchedAt"> {
  const body = objectValue(payload);
  if (!Array.isArray(body.items) || body.items.length > maxItems) invalidResponse();
  let total = 0n;
  let settled = 0n;
  let entryCount = 0;
  for (const rawItem of body.items) {
    const item = objectValue(rawItem);
    // The supplier finance page expands descendant contributors as display-only rows.
    if (item.is_subtree_detail) continue;
    if (!Object.hasOwn(item, "knife_usd") || item.knife_usd === null) invalidResponse();
    total += exactUnits(item.knife_usd);
    settled += item.settled_knife_usd == null ? 0n : exactUnits(item.settled_knife_usd);
    entryCount++;
  }
  const difference = total - settled;
  return {
    totalUsd: knifeUnitsToFour(total),
    settledUsd: knifeUnitsToFour(settled),
    unsettledUsd: knifeUnitsToFour(difference > 0n ? difference : 0n),
    entryCount,
  };
}

async function fetchStatementsPayload(
  credentials: { username: string; password: string },
  fetcher: typeof fetch,
  cookies?: ApiHubCookieJar,
): Promise<unknown> {
  const signal = AbortSignal.timeout(timeoutMs);
  let cookie = cookies ? await cookies.read() : null;
  const loginHeaders: Record<string, string> = { Accept: "application/json", "Content-Type": "application/json" };
  if (cookie) loginHeaders.Cookie = `_ok3_=${cookie}`;
  const loginResponse = await fetcher(loginUrl, {
    method: "POST",
    headers: loginHeaders,
    body: JSON.stringify(credentials),
    redirect: "error",
    cache: "no-store",
    signal,
  });
  const rotatedLogin = await syncGuardCookie(loginResponse, cookies);
  if (rotatedLogin) cookie = rotatedLogin;
  if (loginResponse.status === 401 || loginResponse.status === 403) {
    discard(loginResponse);
    throw new ApiHubKnifeError("auth");
  }
  const loginPayload = objectValue(await readJson(loginResponse, maxLoginBytes));
  const token = loginPayload.token;
  if (typeof token !== "string" || token.length < 8 || token.length > 8192 || !/^[\x21-\x7e]+$/.test(token)) {
    invalidResponse();
  }
  objectValue(loginPayload.user);

  const statementsHeaders: Record<string, string> = { Accept: "application/json", Authorization: `Bearer ${token}` };
  if (cookie) statementsHeaders.Cookie = `_ok3_=${cookie}`;
  const statementsResponse = await fetcher(statementsUrl, {
    method: "GET",
    headers: statementsHeaders,
    redirect: "error",
    cache: "no-store",
    signal,
  });
  await syncGuardCookie(statementsResponse, cookies);
  if (statementsResponse.status === 401) {
    discard(statementsResponse);
    throw new ApiHubKnifeError("auth");
  }
  if (statementsResponse.status === 403) {
    discard(statementsResponse);
    throw new ApiHubKnifeError("notSupplier");
  }
  return await readJson(statementsResponse, maxStatementsBytes);
}

export async function readApiHubKnife(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(Date.now()),
  cookies?: ApiHubCookieJar,
): Promise<ApiHubKnifeSummary> {
  const credentials = readCredentials(username, password);
  return withGuardCookieLock(cookies, async () => {
    try {
      const summary = summarizeStatements(await fetchStatementsPayload(credentials, fetcher, cookies));
      return { username: credentials.username, ...summary, fetchedAt: now().toISOString() };
    } catch (error) {
      if (error instanceof ApiHubKnifeError) throw error;
      throw new ApiHubKnifeError("unavailable");
    }
  });
}

// Matches the account ids accepted for station bindings; anything else cannot map to a member.
const supplierAccountPattern = /^[A-Za-z0-9_-]{1,128}$/;

type SupplierTotals = { username: string; total: bigint; settled: bigint; entries: number };

function collectSupplier(target: Map<string, SupplierTotals>, rawUsername: unknown, total: bigint, settled: bigint, entries: number) {
  if (typeof rawUsername !== "string" || !supplierAccountPattern.test(rawUsername) || !/[A-Za-z0-9]/.test(rawUsername)) return;
  const key = rawUsername.toLowerCase();
  const current = target.get(key);
  if (current) {
    current.total += total;
    current.settled += settled;
    current.entries += entries;
  } else {
    target.set(key, { username: rawUsername, total, settled, entries });
  }
}

function summarizeDownstream(body: Record<string, unknown>): ApiHubDownstreamSupplier[] {
  const totals = new Map<string, SupplierTotals>();
  // `items` is the authoritative per-supplier list (its rows are per-supplier aggregates,
  // including subtree rollups). Amount validation matches summarizeStatements.
  for (const rawItem of body.items as unknown[]) {
    const item = objectValue(rawItem);
    if (item.is_subtree_detail) continue;
    if (!Object.hasOwn(item, "knife_usd") || item.knife_usd === null) invalidResponse();
    const total = exactUnits(item.knife_usd);
    const settled = item.settled_knife_usd == null ? 0n : exactUnits(item.settled_knife_usd);
    collectSupplier(totals, item.supplier_username, total, settled, 1);
  }
  // `suppliers` also lists zero-balance accounts; only add one absent from `items` when it carries knife.
  if (body.suppliers != null) {
    if (!Array.isArray(body.suppliers) || body.suppliers.length > maxItems) invalidResponse();
    for (const rawSupplier of body.suppliers) {
      const supplier = objectValue(rawSupplier);
      // Newer payloads name this field `username`; keep the legacy `supplier_username` first.
      const username = typeof supplier.supplier_username === "string" ? supplier.supplier_username : supplier.username;
      if (typeof username !== "string" || totals.has(username.toLowerCase())) continue;
      const total = supplier.knife_usd == null ? 0n : exactUnits(supplier.knife_usd);
      const settled = supplier.settled_knife_usd == null ? 0n : exactUnits(supplier.settled_knife_usd);
      const own = supplier.knife_own_usd == null ? 0n : exactUnits(supplier.knife_own_usd);
      if (total <= 0n && own <= 0n) continue;
      collectSupplier(totals, username, total, settled, 1);
    }
  }
  return [...totals.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([, value]) => ({
      username: value.username,
      totalUsd: knifeUnitsToFour(value.total),
      settledUsd: knifeUnitsToFour(value.settled),
      unsettledUsd: knifeUnitsToFour(value.total > value.settled ? value.total - value.settled : 0n),
      entryCount: value.entries,
    }));
}

/** Reads a downstream statement and returns both the overall summary and per-supplier totals. */
export async function readApiHubDownstream(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(Date.now()),
  cookies?: ApiHubCookieJar,
): Promise<ApiHubDownstreamResult> {
  const credentials = readCredentials(username, password);
  return withGuardCookieLock(cookies, async () => {
    try {
      const payload = await fetchStatementsPayload(credentials, fetcher, cookies);
      const summary = summarizeStatements(payload);
      const perSupplier = summarizeDownstream(objectValue(payload));
      return {
        summary: { username: credentials.username, ...summary, fetchedAt: now().toISOString() },
        perSupplier,
      };
    } catch (error) {
      if (error instanceof ApiHubKnifeError) throw error;
      throw new ApiHubKnifeError("unavailable");
    }
  });
}

import "server-only";

const baseUrl = "https://d1ogpuv0mrjjvp.cloudfront.net";
const loginUrl = `${baseUrl}/api/admin-login`;
const meUrl = `${baseUrl}/api/me`;
const vendorsUrl = `${baseUrl}/api/vendor/vendors`;
const usageSummaryUrl = `${baseUrl}/api/vendor/vendors/usage-summary`;
const billingSummaryUrl = `${baseUrl}/api/vendor/billing-summary`;
const sessionCookieName = "sub_club_session";
const timeoutMs = 20_000;
const maxResponseBytes = 8 * 1024 * 1024;
const maxItems = 10_000;
const pageSize = 100;

export type KangarooErrorCode = "invalidUsername" | "invalidPassword" | "auth" | "unavailable"
  | "invalidResponse" | "rateLimited" | "conflict" | "rejected" | "paused";

export class KangarooError extends Error {
  constructor(readonly code: KangarooErrorCode) {
    // Never include upstream bodies, credentials or session cookies in an error.
    super("Kangaroo query failed");
    this.name = "KangarooError";
  }
}

export interface KangarooUser {
  username: string;
  /** Four-decimal USD original amount reported for the vendor subtree. */
  totalUsd: string;
}

export interface KangarooSummary {
  username: string;
  totalUsd: string;
  users: KangarooUser[];
  fetchedAt: string;
}

export interface KangarooAccountReading {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  fetchedAt: string;
}

export interface KangarooSelf {
  id: string;
  username: string;
  groups: string[];
  settlementRate: string;
  paused: boolean;
}

export interface KangarooChildListing {
  usernames: string[];
  self: KangarooSelf;
}

export interface KangarooChildInput {
  username: string;
  password: string;
}

export interface KangarooProvisionClient {
  readSelf(): Promise<KangarooSelf>;
  listChildren(): Promise<KangarooChildListing>;
  createChild(input: KangarooChildInput): Promise<{ username: string }>;
}

function invalidResponse(): never {
  throw new KangarooError("invalidResponse");
}

function readCredentials(username: unknown, password: unknown) {
  if (typeof username !== "string") throw new KangarooError("invalidUsername");
  const normalized = username.trim();
  if (!normalized || normalized.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    throw new KangarooError("invalidUsername");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new KangarooError("invalidPassword");
  }
  return { username: normalized, password };
}

function objectValue(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalidResponse();
  return value as Record<string, unknown>;
}

function readText(value: unknown, max: number): string {
  if (typeof value !== "string") invalidResponse();
  const text = value.trim();
  if (!text || text.length > max || /[\s\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(text)) invalidResponse();
  return text;
}

/** Upstream amounts may be strings or JSON numbers; normalize to non-negative 4-decimal USD. */
function usdValue(value: unknown): string {
  let text: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) invalidResponse();
    text = String(value);
  } else if (typeof value === "string") {
    text = value.trim();
  } else {
    invalidResponse();
  }
  if (!/^\d{1,15}(?:\.\d{1,18})?$/.test(text)) invalidResponse();
  const [whole, fraction = ""] = text.split(".");
  const padded = fraction.padEnd(5, "0");
  let units = BigInt(whole) * 10_000n + BigInt(padded.slice(0, 4) || "0");
  if (padded.length > 4 && Number(padded[4]) >= 5) units += 1n;
  return `${units / 10_000n}.${String(units % 10_000n).padStart(4, "0")}`;
}

function addUsd(left: string, right: string): string {
  const toUnits = (value: string) => BigInt(value.replace(".", ""));
  const units = toUnits(left) + toUnits(right);
  return `${units / 10_000n}.${String(units % 10_000n).padStart(4, "0")}`;
}

function timeoutSignal(deadline: number): AbortSignal {
  return AbortSignal.timeout(Math.max(1, deadline - Date.now()));
}

async function readJson(response: Response): Promise<unknown> {
  const declared = response.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > maxResponseBytes)) invalidResponse();
  const text = await response.text();
  if (text.length > maxResponseBytes) invalidResponse();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return invalidResponse();
  }
}

function sessionFrom(response: Response): string {
  const headers = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  for (const header of headers) {
    const match = new RegExp(`(?:^|[,;\\s])${sessionCookieName}=([^;,\\s]+)`).exec(header);
    if (match) {
      if (!/^[A-Za-z0-9._-]{1,512}$/.test(match[1])) invalidResponse();
      return match[1];
    }
  }
  return invalidResponse();
}

function mapStatus(response: Response): void {
  if (response.status === 401 || response.status === 403) throw new KangarooError("auth");
  if (response.status === 409) throw new KangarooError("conflict");
  if (response.status === 429) throw new KangarooError("rateLimited");
  if (response.status === 400 || response.status === 422) throw new KangarooError("rejected");
  if (!response.ok) throw new KangarooError("unavailable");
}

async function login(
  fetcher: typeof fetch,
  credentials: { username: string; password: string },
  deadline: number,
): Promise<string> {
  const response = await fetcher(loginUrl, {
    method: "POST",
    headers: {
      Accept: "*/*",
      "Content-Type": "application/json",
      Origin: baseUrl,
      Referer: `${baseUrl}/`,
    },
    body: JSON.stringify({ username: credentials.username, password: credentials.password }),
    redirect: "error",
    cache: "no-store",
    signal: timeoutSignal(deadline),
  });
  mapStatus(response);
  const cookie = sessionFrom(response);
  // Validate the JSON session envelope without relying on any token field.
  try {
    const payload = objectValue(await readJson(response));
    if (payload.role !== "vendor" && payload.role !== "admin") invalidResponse();
  } catch (error) {
    if (error instanceof KangarooError) throw error;
    invalidResponse();
  }
  return cookie;
}

async function requestJson(
  fetcher: typeof fetch,
  cookie: string,
  url: string,
  init: RequestInit,
  deadline: number,
): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: "*/*",
    Cookie: `${sessionCookieName}=${cookie}`,
    ...(init.body ? { "Content-Type": "application/json", Origin: baseUrl } : {}),
  };
  const response = await fetcher(url, {
    ...init,
    headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
    redirect: "error",
    cache: "no-store",
    signal: timeoutSignal(deadline),
  });
  mapStatus(response);
  return await readJson(response);
}

function parseSelf(payload: unknown): KangarooSelf {
  const root = objectValue(payload);
  const vendor = objectValue(root.vendor);
  const id = readText(vendor.id, 128);
  const username = readText(vendor.username, 128);
  if (!Array.isArray(vendor.groups) || vendor.groups.length > 100) invalidResponse();
  const groups: string[] = [];
  const seen = new Set<string>();
  for (const raw of vendor.groups) {
    const group = readText(raw, 128);
    if (seen.has(group)) invalidResponse();
    seen.add(group);
    groups.push(group);
  }
  const rateText = usdValue(vendor.settlement_rate === "" ? "0" : vendor.settlement_rate);
  const onboarding = root.vendor_onboarding && typeof root.vendor_onboarding === "object"
    ? root.vendor_onboarding as Record<string, unknown> : {};
  const paused = vendor.effective_onboarding_paused === true || vendor.onboarding_paused === true ||
    onboarding.paused_all === true;
  return { id, username, groups, settlementRate: rateText, paused };
}

export function parseKangarooSummary(payload: unknown, username: string, fetchedAt: string): KangarooSummary {
  const root = objectValue(payload);
  const totals = objectValue(root.totals);
  const totalUsd = usdValue(totals.estimated_amount);
  if (!Array.isArray(root.items) || root.items.length > maxItems) invalidResponse();
  const users: KangarooUser[] = [];
  for (const rawItem of root.items) {
    const item = objectValue(rawItem);
    const scope = item.subtree && typeof item.subtree === "object"
      ? item.subtree as Record<string, unknown>
      : item.direct && typeof item.direct === "object" ? item.direct as Record<string, unknown> : null;
    if (!scope) invalidResponse();
    users.push({
      username: readText(item.username, 128),
      totalUsd: usdValue(scope.estimated_amount),
    });
  }
  return { username, totalUsd, users, fetchedAt };
}

export function parseKangarooAccountReading(payload: unknown, username: string, fetchedAt: string): KangarooAccountReading {
  const root = objectValue(payload);
  const unsettled = usdValue(root.unsettled_amount);
  const pending = root.pending_amount === undefined || root.pending_amount === null ? "0.0000" : usdValue(root.pending_amount);
  const settled = usdValue(root.paid_amount);
  const unsettledUsd = addUsd(unsettled, pending);
  const totalUsd = addUsd(settled, unsettledUsd);
  return {
    username,
    totalUsd,
    settledUsd: settled,
    unsettledUsd,
    entryCount: 0,
    fetchedAt,
  };
}

function parseChildrenPage(payload: unknown): { usernames: string[]; total: number } {
  const root = objectValue(payload);
  if (!Array.isArray(root.items) || root.items.length > maxItems) invalidResponse();
  if (typeof root.total !== "number" || !Number.isSafeInteger(root.total) || root.total < 0 || root.total > maxItems) {
    invalidResponse();
  }
  const usernames: string[] = [];
  for (const rawItem of root.items) {
    const item = objectValue(rawItem);
    usernames.push(readText(item.username, 128));
  }
  return { usernames, total: root.total };
}

async function fetchSelf(fetcher: typeof fetch, cookie: string, deadline: number): Promise<KangarooSelf> {
  return parseSelf(await requestJson(fetcher, cookie, meUrl, { method: "GET" }, deadline));
}

async function fetchAllChildren(fetcher: typeof fetch, cookie: string, deadline: number): Promise<string[]> {
  const usernames: string[] = [];
  const seen = new Set<string>();
  let total = Infinity;
  for (let page = 1; page <= 100 && usernames.length < total; page++) {
    const url = `${vendorsUrl}?page=${page}&limit=${pageSize}&parent_id=root`;
    const parsed = parseChildrenPage(await requestJson(fetcher, cookie, url, { method: "GET" }, deadline));
    total = parsed.total;
    let added = 0;
    for (const name of parsed.usernames) {
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      usernames.push(name);
      added++;
    }
    if (!added) break;
  }
  if (usernames.length > maxItems) invalidResponse();
  return usernames;
}

// Upstream only accepts today, yesterday, 7d, 30d, this_month or last_month;
// "all" is rejected with 400 invalid_filter.
const usageSummaryWindow = "30d";

async function fetchUsageSummary(fetcher: typeof fetch, cookie: string, deadline: number): Promise<unknown> {
  return await requestJson(fetcher, cookie, `${usageSummaryUrl}?window=${usageSummaryWindow}`, { method: "GET" }, deadline);
}

async function fetchBillingSummary(fetcher: typeof fetch, cookie: string, deadline: number): Promise<unknown> {
  return await requestJson(fetcher, cookie, billingSummaryUrl, { method: "GET" }, deadline);
}

export async function readKangarooSummary(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(Date.now()),
): Promise<KangarooSummary> {
  const credentials = readCredentials(username, password);
  const deadline = Date.now() + timeoutMs;
  try {
    const cookie = await login(fetcher, credentials, deadline);
    const payload = await fetchUsageSummary(fetcher, cookie, deadline);
    return parseKangarooSummary(payload, credentials.username, now().toISOString());
  } catch (error) {
    if (error instanceof KangarooError) throw error;
    throw new KangarooError("unavailable");
  }
}

export async function readKangarooAccount(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(Date.now()),
): Promise<KangarooAccountReading> {
  const credentials = readCredentials(username, password);
  const deadline = Date.now() + timeoutMs;
  try {
    const cookie = await login(fetcher, credentials, deadline);
    const payload = await fetchBillingSummary(fetcher, cookie, deadline);
    return parseKangarooAccountReading(payload, credentials.username, now().toISOString());
  } catch (error) {
    if (error instanceof KangarooError) throw error;
    throw new KangarooError("unavailable");
  }
}

export async function openKangarooProvisionClient(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
): Promise<KangarooProvisionClient> {
  const credentials = readCredentials(username, password);
  try {
    const cookie = await login(fetcher, credentials, Date.now() + timeoutMs);
    let self: KangarooSelf | null = null;
    const readSelf = async () => {
      if (!self) self = await fetchSelf(fetcher, cookie, Date.now() + timeoutMs);
      return self;
    };
    return {
      async readSelf() {
        return await readSelf();
      },
      async listChildren() {
        const current = await readSelf();
        return { usernames: await fetchAllChildren(fetcher, cookie, Date.now() + timeoutMs), self: current };
      },
      async createChild(input: KangarooChildInput) {
        if (typeof input.username !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(input.username)) {
          throw new KangarooError("invalidUsername");
        }
        if (typeof input.password !== "string" || !input.password || input.password.length > 256 ||
            /[\p{Cc}]/u.test(input.password)) {
          throw new KangarooError("invalidPassword");
        }
        const current = await readSelf();
        if (current.paused) throw new KangarooError("paused");
        const payload = await requestJson(fetcher, cookie, vendorsUrl, {
          method: "POST",
          body: JSON.stringify({
            revision: 0,
            username: input.username,
            name: input.username,
            password: input.password,
            enabled: true,
            level: "standard",
            parent_id: current.id,
            groups: current.groups,
            settlement_rate: current.settlementRate,
          }),
        }, Date.now() + timeoutMs);
        const created = objectValue(payload);
        const createdUsername = readText(created.username, 128);
        if (createdUsername.toLowerCase() !== input.username.toLowerCase()) invalidResponse();
        return { username: createdUsername };
      },
    };
  } catch (error) {
    if (error instanceof KangarooError) throw error;
    throw new KangarooError("unavailable");
  }
}

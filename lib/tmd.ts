import "server-only";

const baseUrl = "https://tmdapi.com/vendor-portal/api/vendor/v1";
const loginUrl = `${baseUrl}/auth/login`;
const statsUrl = `${baseUrl}/stats/subs`;
const subsUrl = `${baseUrl}/subs`;
const timeoutMs = 20_000;
const maxResponseBytes = 8 * 1024 * 1024;
const maxItems = 10_000;
const maxPages = 50;
// Upstream validates page_size (large values return 422); fall back to smaller pages if rejected.
const pageSizes = [100, 50, 20] as const;
const cookieName = "vp_vendor_sid";

export type TmdErrorCode = "invalidUsername" | "invalidPassword" | "auth" | "unavailable"
  | "invalidResponse" | "rateLimited" | "conflict" | "rejected" | "forbidden";

export class TmdError extends Error {
  constructor(readonly code: TmdErrorCode) {
    // Never include upstream bodies, credentials or session cookies in an error.
    super("TMD query failed");
    this.name = "TmdError";
  }
}

export interface TmdUser {
  username: string;
  /** Four-decimal USD usage reported for the last 30 days. */
  totalUsd: string;
}

export interface TmdSummary {
  username: string;
  totalUsd: string;
  users: TmdUser[];
  fetchedAt: string;
}

export interface TmdAccountReading {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  fetchedAt: string;
}

export interface TmdChild {
  id: string;
  name: string;
  login: string;
}

export interface TmdChildInput {
  name: string;
}

export interface TmdProvisionClient {
  listChildren(): Promise<{ children: TmdChild[] }>;
  createChild(input: TmdChildInput): Promise<{ username: string; password: string }>;
}

function invalidResponse(): never {
  throw new TmdError("invalidResponse");
}

function readCredentials(login: unknown, password: unknown) {
  if (typeof login !== "string") throw new TmdError("invalidUsername");
  const normalized = login.trim();
  if (!normalized || normalized.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    throw new TmdError("invalidUsername");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new TmdError("invalidPassword");
  }
  return { login: normalized, password };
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
  const units = BigInt(left.replace(".", "")) + BigInt(right.replace(".", ""));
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

function mapStatus(response: Response): void {
  if (response.status === 401) throw new TmdError("auth");
  if (response.status === 403) throw new TmdError("forbidden");
  if (response.status === 409) throw new TmdError("conflict");
  if (response.status === 429) throw new TmdError("rateLimited");
  if (response.status === 400 || response.status === 422) throw new TmdError("rejected");
  if (!response.ok) throw new TmdError("unavailable");
}

function sessionCookie(response: Response): string {
  const raw = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  for (const line of raw) {
    for (const part of line.split(/,(?=\s*[A-Za-z0-9_-]+=)/)) {
      const pair = part.trim().split(";")[0]?.trim() ?? "";
      const index = pair.indexOf("=");
      if (index > 0 && pair.slice(0, index).trim() === cookieName) {
        const value = pair.slice(index + 1).trim();
        if (!value || value.length > 4096 || /[\s\p{Cc}]/u.test(value)) invalidResponse();
        return `${cookieName}=${value}`;
      }
    }
  }
  return invalidResponse();
}

type Session = { cookie: string; csrf: string; username: string };

async function login(
  fetcher: typeof fetch,
  credentials: { login: string; password: string },
  deadline: number,
): Promise<Session> {
  const response = await fetcher(loginUrl, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Origin: "https://tmdapi.com",
      Referer: "https://tmdapi.com/vendor-portal/",
    },
    body: JSON.stringify({ login: credentials.login, password: credentials.password }),
    redirect: "error",
    cache: "no-store",
    signal: timeoutSignal(deadline),
  });
  mapStatus(response);
  const cookie = sessionCookie(response);
  const payload = objectValue(await readJson(response));
  const user = objectValue(payload.user);
  const username = readText(user.login, 128);
  const csrf = payload.csrf_token;
  if (typeof csrf !== "string" || !csrf || csrf.length > 4096 || /[\s\p{Cc}]/u.test(csrf)) invalidResponse();
  return { cookie, csrf, username };
}

async function requestJson(
  fetcher: typeof fetch,
  session: Session,
  url: string,
  init: RequestInit,
  deadline: number,
): Promise<unknown> {
  const response = await fetcher(url, {
    ...init,
    headers: {
      Accept: "application/json",
      Cookie: session.cookie,
      ...(init.body ? {
        "Content-Type": "application/json",
        Origin: "https://tmdapi.com",
        "x-csrf-token": session.csrf,
      } : {}),
      Referer: "https://tmdapi.com/vendor-portal/",
    },
    redirect: "error",
    cache: "no-store",
    signal: timeoutSignal(deadline),
  });
  mapStatus(response);
  return await readJson(response);
}

/** Uses the local Asia/Shanghai calendar day and returns the last 30 days inclusive. */
export function tmdDateRange(now: Date = new Date()): { from: string; to: string } {
  const dayMs = 86_400_000;
  const shanghai = new Date(now.getTime() + 8 * 3_600_000);
  const todayUtc = Date.UTC(shanghai.getUTCFullYear(), shanghai.getUTCMonth(), shanghai.getUTCDate());
  const to = new Date(todayUtc).toISOString().slice(0, 10);
  const from = new Date(todayUtc - 29 * dayMs).toISOString().slice(0, 10);
  return { from, to };
}

function statsPath(from: string, to: string): string {
  const query = new URLSearchParams({ from, to, sort: "cost_total", flat: "1" });
  return `${statsUrl}?${query.toString()}`;
}

function selfCost(value: unknown): string {
  const row = objectValue(value);
  const range = row.range === undefined ? null : objectValue(row.range);
  if (range && range.cost !== undefined) return usdValue(range.cost);
  if (row.cost_total !== undefined) return usdValue(row.cost_total);
  invalidResponse();
}

function parseStatsItems(payload: unknown): { id: string; code: string; totalUsd: string }[] {
  const root = objectValue(payload);
  if (!Array.isArray(root.items) || root.items.length > maxItems) invalidResponse();
  const items: { id: string; code: string; totalUsd: string }[] = [];
  for (const rawItem of root.items) {
    const item = objectValue(rawItem);
    const vendor = objectValue(item.vendor);
    const idValue = vendor.id;
    const id = typeof idValue === "number" && Number.isSafeInteger(idValue)
      ? String(idValue) : readText(idValue, 64);
    const code = vendor.code === undefined ? "" : readText(vendor.code, 128);
    items.push({ id, code, totalUsd: selfCost(item.self ?? item) });
  }
  return items;
}

function parseChildren(payload: unknown): TmdChild[] {
  const root = objectValue(payload);
  if (!Array.isArray(root.items) || root.items.length > maxItems) invalidResponse();
  const children: TmdChild[] = [];
  for (const rawItem of root.items) {
    const item = objectValue(rawItem);
    const idValue = item.id;
    const id = typeof idValue === "number" && Number.isSafeInteger(idValue)
      ? String(idValue) : readText(idValue, 64);
    const login = readText(item.login, 128);
    const name = item.name === undefined ? "" : readText(item.name, 128);
    children.push({ id, name, login });
  }
  return children;
}

function parseAccountSelf(payload: unknown): string {
  const root = objectValue(payload);
  if (root.self === undefined) invalidResponse();
  return selfCost(root.self);
}

export function parseTmdSummary(
  payload: unknown,
  username: string,
  fetchedAt: string,
  children: readonly TmdChild[] = [],
): TmdSummary {
  const stats = parseStatsItems(payload);
  const loginById = new Map(children.map(child => [child.id, child.login] as const));
  const users: TmdUser[] = [];
  for (const item of stats) {
    const login = loginById.get(item.id) ?? item.code;
    if (!login) continue;
    users.push({ username: login, totalUsd: item.totalUsd });
  }
  let totalUsd = "0.0000";
  for (const user of users) totalUsd = addUsd(totalUsd, user.totalUsd);
  return { username, totalUsd, users, fetchedAt };
}

export function parseTmdAccountReading(
  payload: unknown,
  username: string,
  fetchedAt: string,
): TmdAccountReading {
  const amount = parseAccountSelf(payload);
  return {
    username,
    totalUsd: amount,
    settledUsd: "0.0000",
    unsettledUsd: amount,
    entryCount: 0,
    fetchedAt,
  };
}

async function fetchStats(
  fetcher: typeof fetch,
  session: Session,
  now: () => Date,
  deadline: number,
): Promise<unknown> {
  const range = tmdDateRange(now());
  return await requestJson(fetcher, session, statsPath(range.from, range.to), { method: "GET" }, deadline);
}

async function fetchChildrenPage(
  fetcher: typeof fetch,
  session: Session,
  page: number,
  pageSize: number,
  deadline: number,
): Promise<{ items: TmdChild[]; total: number | null }> {
  const query = new URLSearchParams({ all: "1", page_size: String(pageSize) });
  if (page > 1) query.set("page", String(page));
  const payload = objectValue(await requestJson(fetcher, session, `${subsUrl}?${query.toString()}`, { method: "GET" }, deadline));
  const items = parseChildren(payload);
  const totalValue = payload.total;
  const total = typeof totalValue === "number" && Number.isSafeInteger(totalValue) && totalValue >= 0
    ? totalValue : null;
  return { items, total };
}

async function fetchAllChildrenWithSize(
  fetcher: typeof fetch,
  session: Session,
  pageSize: number,
  deadline: number,
): Promise<TmdChild[]> {
  const children: TmdChild[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const { items, total } = await fetchChildrenPage(fetcher, session, page, pageSize, deadline);
    children.push(...items);
    if (!items.length || items.length < pageSize || (total !== null && children.length >= total)) break;
  }
  if (children.length > maxItems) invalidResponse();
  return children;
}

async function fetchAllChildren(
  fetcher: typeof fetch,
  session: Session,
  deadline: number,
): Promise<TmdChild[]> {
  let rejected: TmdError | null = null;
  for (const pageSize of pageSizes) {
    try {
      return await fetchAllChildrenWithSize(fetcher, session, pageSize, deadline);
    } catch (error) {
      if (!(error instanceof TmdError) || error.code !== "rejected") throw error;
      rejected = error;
    }
  }
  throw rejected ?? new TmdError("rejected");
}

export async function readTmdSummary(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(Date.now()),
): Promise<TmdSummary> {
  const credentials = readCredentials(username, password);
  const deadline = Date.now() + timeoutMs;
  try {
    const session = await login(fetcher, credentials, deadline);
    const payload = await fetchStats(fetcher, session, now, deadline);
    const children = await fetchAllChildren(fetcher, session, deadline);
    return parseTmdSummary(payload, session.username, now().toISOString(), children);
  } catch (error) {
    if (error instanceof TmdError) throw error;
    throw new TmdError("unavailable");
  }
}

export async function readTmdAccount(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(Date.now()),
): Promise<TmdAccountReading> {
  const credentials = readCredentials(username, password);
  const deadline = Date.now() + timeoutMs;
  try {
    const session = await login(fetcher, credentials, deadline);
    const payload = await fetchStats(fetcher, session, now, deadline);
    return parseTmdAccountReading(payload, session.username, now().toISOString());
  } catch (error) {
    if (error instanceof TmdError) throw error;
    throw new TmdError("unavailable");
  }
}

export async function openTmdProvisionClient(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
): Promise<TmdProvisionClient> {
  const credentials = readCredentials(username, password);
  try {
    const session = await login(fetcher, credentials, Date.now() + timeoutMs);
    return {
      async listChildren() {
        return { children: await fetchAllChildren(fetcher, session, Date.now() + timeoutMs) };
      },
      async createChild(input: TmdChildInput) {
        if (typeof input.name !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(input.name)) {
          throw new TmdError("invalidUsername");
        }
        const payload = objectValue(await requestJson(fetcher, session, subsUrl, {
          method: "POST",
          body: JSON.stringify({ name: input.name, can_create_sub: false }),
        }, Date.now() + timeoutMs));
        const createdLogin = readText(payload.login, 128);
        const password = payload.initial_password;
        if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
          invalidResponse();
        }
        return { username: createdLogin, password };
      },
    };
  } catch (error) {
    if (error instanceof TmdError) throw error;
    throw new TmdError("unavailable");
  }
}

import "server-only";

const baseUrl = "https://web.agentdata.vip";
const loginUrl = `${baseUrl}/api/auth/login`;
const subSuppliersUrl = `${baseUrl}/api/supplier/sub-suppliers`;
const meUrl = `${baseUrl}/api/me`;
const childrenUrl = `${baseUrl}/api/supplier/children`;
const scopeUrl = `${baseUrl}/api/supplier/scope`;
const timeoutMs = 20_000;
const maxResponseBytes = 8 * 1024 * 1024;
const maxUsers = 10_000;

export type G1ErrorCode = "invalidUsername" | "invalidPassword" | "auth" | "unavailable" | "invalidResponse"
  | "rateLimited" | "blocked" | "conflict" | "rejected" | "quota";

export class G1Error extends Error {
  constructor(readonly code: G1ErrorCode) {
    // Never include upstream bodies, credentials or session tokens in an error.
    super("G1 query failed");
    this.name = "G1Error";
  }
}

export interface G1User {
  username: string;
  /** Four-decimal USD amount converted from G1 micro-units. */
  totalUsd: string;
}

export interface G1Summary {
  username: string;
  totalUsd: string;
  users: G1User[];
  fetchedAt: string;
}

function invalidResponse(): never {
  throw new G1Error("invalidResponse");
}

function readCredentials(username: unknown, password: unknown) {
  if (typeof username !== "string") throw new G1Error("invalidUsername");
  const normalized = username.trim();
  if (!normalized || normalized.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    throw new G1Error("invalidUsername");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new G1Error("invalidPassword");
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

function costUnits(value: unknown): bigint {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) invalidResponse();
    return BigInt(value);
  }
  if (typeof value === "string" && /^\d{1,18}$/.test(value)) return BigInt(value);
  invalidResponse();
}

/** G1 costs are stored in micro-USD (1 USD = 1,000,000); display rounds to 4 decimals. */
function unitsToUsd(units: bigint): string {
  const rounded = (units + 50n) / 100n;
  return `${rounded / 10_000n}.${String(rounded % 10_000n).padStart(4, "0")}`;
}

export function parseG1Summary(payload: unknown, username: string, fetchedAt: string): G1Summary {
  const root = objectValue(payload);
  const summary = objectValue(root.summary);
  const usage = objectValue(summary.usage);
  const totalUsd = unitsToUsd(costUnits(usage.cost));
  if (!Array.isArray(root.items) || root.items.length > maxUsers) invalidResponse();
  const users: G1User[] = [];
  for (const rawItem of root.items) {
    const item = objectValue(rawItem);
    const itemUsage = objectValue(item.usage);
    users.push({
      username: readText(item.username, 128),
      totalUsd: unitsToUsd(costUnits(itemUsage.cost)),
    });
  }
  return { username, totalUsd, users, fetchedAt };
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

async function login(fetcher: typeof fetch, credentials: { username: string; password: string }, deadline: number): Promise<string> {
  const response = await fetcher(loginUrl, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Origin: baseUrl,
      Referer: `${baseUrl}/login`,
    },
    body: JSON.stringify({ username: credentials.username, password: credentials.password, captcha_token: "" }),
    redirect: "error",
    cache: "no-store",
    signal: timeoutSignal(deadline),
  });
  if (response.status === 401 || response.status === 403) throw new G1Error("auth");
  if (!response.ok) throw new G1Error("unavailable");
  const payload = objectValue(await readJson(response));
  const token = payload.token;
  if (typeof token !== "string" || !token || token.length > 512 || /[\s\p{Cc}]/u.test(token)) invalidResponse();
  return token;
}

async function fetchSubSuppliers(fetcher: typeof fetch, token: string, deadline: number): Promise<unknown> {
  const response = await fetcher(subSuppliersUrl, {
    method: "GET",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      Referer: `${baseUrl}/supplier/sub-stats`,
    },
    redirect: "error",
    cache: "no-store",
    signal: timeoutSignal(deadline),
  });
  if (response.status === 401 || response.status === 403) throw new G1Error("auth");
  if (!response.ok) throw new G1Error("unavailable");
  return await readJson(response);
}

export async function readG1Summary(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(Date.now()),
): Promise<G1Summary> {
  const credentials = readCredentials(username, password);
  const deadline = Date.now() + timeoutMs;
  try {
    const token = await login(fetcher, credentials, deadline);
    const payload = await fetchSubSuppliers(fetcher, token, deadline);
    return parseG1Summary(payload, credentials.username, now().toISOString());
  } catch (error) {
    if (error instanceof G1Error) throw error;
    throw new G1Error("unavailable");
  }
}

export interface G1AccountReading {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  fetchedAt: string;
}

/** Reads the signed-in G1 supplier account's cumulative earned and settled micro-USD. */
export function parseG1AccountReading(payload: unknown, username: string, fetchedAt: string): G1AccountReading {
  const root = objectValue(payload);
  const user = objectValue(root.user);
  const supplier = objectValue(root.supplier);
  const account = readText(user.username, 128);
  const total = costUnits(supplier.earned);
  const settled = costUnits(supplier.settled);
  const unsettled = total > settled ? total - settled : 0n;
  return {
    username: account || username,
    totalUsd: unitsToUsd(total),
    settledUsd: unitsToUsd(settled),
    unsettledUsd: unitsToUsd(unsettled),
    entryCount: 0,
    fetchedAt,
  };
}

async function fetchMe(fetcher: typeof fetch, token: string, deadline: number): Promise<unknown> {
  const response = await fetcher(meUrl, {
    method: "GET",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      Referer: `${baseUrl}/supplier`,
    },
    redirect: "error",
    cache: "no-store",
    signal: timeoutSignal(deadline),
  });
  if (response.status === 401 || response.status === 403) throw new G1Error("auth");
  if (!response.ok) throw new G1Error("unavailable");
  return await readJson(response);
}

export async function readG1Account(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(Date.now()),
): Promise<G1AccountReading> {
  const credentials = readCredentials(username, password);
  const deadline = Date.now() + timeoutMs;
  try {
    const token = await login(fetcher, credentials, deadline);
    const payload = await fetchMe(fetcher, token, deadline);
    return parseG1AccountReading(payload, credentials.username, now().toISOString());
  } catch (error) {
    if (error instanceof G1Error) throw error;
    throw new G1Error("unavailable");
  }
}

export interface G1ChildQuota {
  enabled: boolean;
  max: number;
  count: number;
  canCreate: boolean;
}

export interface G1ChildrenListing {
  usernames: string[];
  maxShareRatio: number;
  quota: G1ChildQuota;
}

export interface G1Scope {
  platforms: string[];
  methods: string[];
  groups: number[];
}

export interface G1ScopeListing {
  blocked: boolean;
  scope: G1Scope | null;
}

function readBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") invalidResponse();
  return value;
}

function readNonNegativeInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) invalidResponse();
  return value;
}

function readStringList(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value) || value.length > maxItems) invalidResponse();
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    const text = readText(item, maxLength);
    if (seen.has(text)) invalidResponse();
    seen.add(text);
    result.push(text);
  }
  return result;
}

function parseQuota(value: unknown): G1ChildQuota {
  const quota = objectValue(value);
  return {
    enabled: readBoolean(quota.enabled),
    max: readNonNegativeInteger(quota.max),
    count: readNonNegativeInteger(quota.count),
    canCreate: readBoolean(quota.can_create),
  };
}

export function parseG1ChildrenListing(payload: unknown): G1ChildrenListing {
  const root = objectValue(payload);
  if (!Array.isArray(root.items) || root.items.length > maxUsers) invalidResponse();
  const usernames: string[] = [];
  for (const rawItem of root.items) {
    const item = objectValue(rawItem);
    usernames.push(readText(item.username, 128));
  }
  if (typeof root.max_share_ratio !== "number" || !Number.isFinite(root.max_share_ratio) ||
      root.max_share_ratio < 0 || root.max_share_ratio > 1) invalidResponse();
  return { usernames, maxShareRatio: root.max_share_ratio, quota: parseQuota(root.quota) };
}

function parseScopeValue(value: unknown): G1Scope {
  const scope = objectValue(value);
  const platforms = readStringList(scope.platforms, 50, 64);
  const methods = readStringList(scope.methods, 50, 64);
  if (!Array.isArray(scope.groups) || scope.groups.length > 100) invalidResponse();
  const groups: number[] = [];
  const seen = new Set<number>();
  for (const group of scope.groups) {
    if (typeof group !== "number" || !Number.isSafeInteger(group) || group <= 0 || seen.has(group)) invalidResponse();
    seen.add(group);
    groups.push(group);
  }
  if (!platforms.length || !methods.length || !groups.length) invalidResponse();
  return { platforms, methods, groups };
}

export function parseG1ScopeListing(payload: unknown): G1ScopeListing {
  const root = objectValue(payload);
  if (typeof root.blocked !== "string" || root.blocked.length > 500 || /\p{Cc}/u.test(root.blocked)) invalidResponse();
  if (root.blocked.trim()) return { blocked: true, scope: null };
  return { blocked: false, scope: parseScopeValue(root.scope) };
}

export interface G1ChildInput {
  username: string;
  password: string;
  shareRatio: number;
  scope: G1Scope;
}

function validChildInput(input: G1ChildInput): G1ChildInput {
  if (typeof input.username !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(input.username)) {
    throw new G1Error("invalidUsername");
  }
  if (typeof input.password !== "string" || !input.password || input.password.length > 256 || /\p{Cc}/u.test(input.password)) {
    throw new G1Error("invalidPassword");
  }
  if (typeof input.shareRatio !== "number" || !Number.isFinite(input.shareRatio) ||
      input.shareRatio < 0 || input.shareRatio > 1) invalidResponse();
  const scope = parseScopeValue({ ...input.scope });
  return { username: input.username, password: input.password, shareRatio: input.shareRatio, scope };
}

export interface G1ProvisionClient {
  listChildren(): Promise<G1ChildrenListing>;
  readScope(): Promise<G1ScopeListing>;
  createChild(input: G1ChildInput): Promise<{ username: string }>;
}

async function requestJson(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  deadline: number,
  conflictCode: G1ErrorCode = "unavailable",
): Promise<unknown> {
  const response = await fetcher(url, {
    ...init,
    redirect: "error",
    cache: "no-store",
    signal: timeoutSignal(deadline),
  });
  if (response.status === 401 || response.status === 403) throw new G1Error("auth");
  if (response.status === 409) throw new G1Error(conflictCode);
  if (response.status === 429) throw new G1Error("rateLimited");
  if (response.status === 400 || response.status === 422) throw new G1Error("rejected");
  if (!response.ok) throw new G1Error("unavailable");
  return await readJson(response);
}

async function getChildren(fetcher: typeof fetch, token: string, deadline: number): Promise<unknown> {
  return await requestJson(fetcher, childrenUrl, {
    method: "GET",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      Referer: `${baseUrl}/supplier/children`,
    },
  }, deadline);
}

async function getScope(fetcher: typeof fetch, token: string, deadline: number): Promise<unknown> {
  return await requestJson(fetcher, scopeUrl, {
    method: "GET",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      Referer: `${baseUrl}/supplier/children`,
    },
  }, deadline);
}

async function postChild(fetcher: typeof fetch, token: string, input: G1ChildInput, deadline: number): Promise<unknown> {
  return await requestJson(fetcher, childrenUrl, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      Origin: baseUrl,
      Referer: `${baseUrl}/supplier/children`,
    },
    body: JSON.stringify({
      username: input.username,
      password: input.password,
      name: input.username,
      share_ratio: input.shareRatio,
      note: "",
      status: "active",
      account_scope: {
        platforms: input.scope.platforms,
        methods: input.scope.methods,
        groups: input.scope.groups,
      },
    }),
  }, deadline, "conflict");
}

/** Signs in once and exposes the child-account endpoints used for automatic provisioning. */
export async function openG1ProvisionClient(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
): Promise<G1ProvisionClient> {
  const credentials = readCredentials(username, password);
  try {
    const token = await login(fetcher, credentials, Date.now() + timeoutMs);
    return {
      async listChildren() {
        const payload = await getChildren(fetcher, token, Date.now() + timeoutMs);
        return parseG1ChildrenListing(payload);
      },
      async readScope() {
        const payload = await getScope(fetcher, token, Date.now() + timeoutMs);
        return parseG1ScopeListing(payload);
      },
      async createChild(input: G1ChildInput) {
        const valid = validChildInput(input);
        const payload = await postChild(fetcher, token, valid, Date.now() + timeoutMs);
        const created = objectValue(payload);
        const createdUsername = readText(created.username, 128);
        if (createdUsername.toLowerCase() !== valid.username.toLowerCase()) invalidResponse();
        return { username: createdUsername };
      },
    };
  } catch (error) {
    if (error instanceof G1Error) throw error;
    throw new G1Error("unavailable");
  }
}

import "server-only";

const baseUrl = "https://nonoai.ai";
const loginUrl = `${baseUrl}/api/auth/login`;
const treeUrl = `${baseUrl}/api/subsite/tree`;
const usersUrl = `${baseUrl}/api/subsite/users`;
const timeoutMs = 20_000;
const maxResponseBytes = 8 * 1024 * 1024;
const maxItems = 10_000;

export type NonoapiErrorCode = "invalidUsername" | "invalidPassword" | "auth" | "unavailable"
  | "invalidResponse" | "rateLimited" | "conflict" | "rejected" | "forbidden";

export class NonoapiError extends Error {
  constructor(readonly code: NonoapiErrorCode) {
    // Never include upstream bodies, credentials or access tokens in an error.
    super("NonoAPI query failed");
    this.name = "NonoapiError";
  }
}

export interface NonoapiUser {
  username: string;
  /** Four-decimal USD usage reported by the subsite tree. */
  totalUsd: string;
}

export interface NonoapiSummary {
  username: string;
  totalUsd: string;
  users: NonoapiUser[];
  fetchedAt: string;
}

export interface NonoapiAccountReading {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  fetchedAt: string;
}

export interface NonoapiChild {
  id: string;
  username: string;
  tierDepth: number;
}

export interface NonoapiProvisionClient {
  listChildren(): Promise<{ children: NonoapiChild[] }>;
  createChild(input: { username: string; password: string }): Promise<{ username: string; password: string }>;
}

type ProductAccess = {
  productKey: string;
  enabled: boolean;
  settlementRate: number;
};

type TreeItem = NonoapiChild & {
  tokenCostUsd: string;
  productAccess: ProductAccess[];
  defaultSettlementRate: number;
};

type RootConfig = {
  defaultSettlementRate: number;
  productAccess: ProductAccess[];
};

function invalidResponse(): never {
  throw new NonoapiError("invalidResponse");
}

function readCredentials(username: unknown, password: unknown) {
  if (typeof username !== "string") throw new NonoapiError("invalidUsername");
  const normalized = username.trim();
  if (!normalized || normalized.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    throw new NonoapiError("invalidUsername");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new NonoapiError("invalidPassword");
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

function readOptionalText(value: unknown, max: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > max || /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value)) invalidResponse();
  return value.trim();
}

function readId(value: unknown): string {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  return readText(value, 64);
}

function readCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) invalidResponse();
  return value;
}

function rateValue(value: unknown): number {
  const number = typeof value === "number" ? value
    : typeof value === "string" && value.trim() ? Number(value.trim()) : Number.NaN;
  if (!Number.isFinite(number) || number < 0 || number > 1_000_000) invalidResponse();
  return number;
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

function mapStatus(response: Response, login = false): void {
  if (response.status === 401) throw new NonoapiError("auth");
  if (response.status === 403) throw new NonoapiError(login ? "auth" : "forbidden");
  if (response.status === 409) throw new NonoapiError("conflict");
  if (response.status === 429) throw new NonoapiError("rateLimited");
  if (response.status === 400 || response.status === 422) throw new NonoapiError("rejected");
  if (!response.ok) throw new NonoapiError("unavailable");
}

function readProductAccess(value: unknown): ProductAccess[] {
  if (!Array.isArray(value) || value.length > 100) invalidResponse();
  const result: ProductAccess[] = [];
  for (const rawItem of value) {
    const item = objectValue(rawItem);
    const enabledValue = item.enabled;
    const enabled = typeof enabledValue === "boolean" ? enabledValue
      : enabledValue === 1 || enabledValue === 0 ? enabledValue === 1 : invalidResponse();
    result.push({
      productKey: readText(item.product_key, 128),
      enabled,
      settlementRate: rateValue(item.settlement_rate),
    });
  }
  return result;
}

function parseTreeItems(payload: unknown): TreeItem[] {
  const root = objectValue(payload);
  if (!Array.isArray(root.items) || root.items.length > maxItems) invalidResponse();
  const items: TreeItem[] = [];
  for (const rawItem of root.items) {
    const item = objectValue(rawItem);
    const tierDepth = readCount(item.tier_depth);
    items.push({
      id: readId(item.id),
      username: readText(item.username, 128),
      tierDepth,
      tokenCostUsd: usdValue(item.token_cost_usd),
      productAccess: item.product_access === undefined || item.product_access === null ? [] : readProductAccess(item.product_access),
      defaultSettlementRate: item.default_settlement_rate === undefined || item.default_settlement_rate === null
        ? 0 : rateValue(item.default_settlement_rate),
    });
  }
  return items;
}

function findSelf(items: readonly TreeItem[], username: string): TreeItem | null {
  const normalized = username.toLowerCase();
  return items.find(item => item.tierDepth === 0 && item.username.toLowerCase() === normalized)
    ?? items.find(item => item.username.toLowerCase() === normalized)
    ?? items.find(item => item.tierDepth === 0)
    ?? null;
}

const defaultChildRateSpread = 4;
const minimumSettlementRate = 0.01;
// Every new child account must be able to use Google AI Studio and GCP Vertex.
export const NONOAPI_DEFAULT_GAS_RATE = 76;
export const NONOAPI_DEFAULT_GCP_RATE = 34;
const googleAiStudioProductKey = "google_ai_studio:default";
const gcpVertexProductKey = "vertex:series3";

export interface NonoapiProvisionRates {
  gasRate: number;
  gcpRate: number;
}

function validRate(value: unknown, fallback: number): number {
  const number = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(number) || number < 0 || number > 100) return fallback;
  return Math.round(number * 1000) / 1000;
}

function roundRate(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/** Reuse the lowest-level rate already granted to an existing child so new accounts keep the same spread. */
function existingDescendantRate(
  items: readonly TreeItem[],
  self: TreeItem,
  productKey: string,
  parentRate: number,
): number | null {
  let best: number | null = null;
  for (const item of items) {
    if (item.tierDepth <= self.tierDepth) continue;
    if (item.username.toLowerCase() === self.username.toLowerCase()) continue;
    const access = item.productAccess.find(entry => entry.productKey === productKey);
    if (!access || !access.enabled || access.settlementRate <= 0 || access.settlementRate >= parentRate) continue;
    if (best === null || access.settlementRate > best) best = access.settlementRate;
  }
  return best;
}

function buildChildConfig(
  rootConfig: RootConfig,
  items: readonly TreeItem[],
  self: TreeItem | null,
  rates?: Partial<NonoapiProvisionRates>,
): RootConfig {
  if (!self) return rootConfig;
  const gasRate = validRate(rates?.gasRate, NONOAPI_DEFAULT_GAS_RATE);
  const gcpRate = validRate(rates?.gcpRate, NONOAPI_DEFAULT_GCP_RATE);
  const productAccess = rootConfig.productAccess.map(item => {
    if (!item.enabled) return item;
    const inherited = existingDescendantRate(items, self, item.productKey, item.settlementRate);
    const settlementRate = inherited
      ?? Math.max(minimumSettlementRate, roundRate(item.settlementRate - defaultChildRateSpread));
    return settlementRate < item.settlementRate ? { ...item, settlementRate } : item;
  });
  const applyRate = (productKey: string, configured: number) => {
    const parent = rootConfig.productAccess.find(item => item.productKey === productKey);
    const settlementRate = parent && parent.enabled ? Math.min(configured, parent.settlementRate) : configured;
    const access: ProductAccess = { productKey, enabled: true, settlementRate };
    const existing = productAccess.findIndex(item => item.productKey === productKey);
    if (existing >= 0) productAccess[existing] = access;
    else productAccess.push(access);
  };
  applyRate(googleAiStudioProductKey, gasRate);
  applyRate(gcpVertexProductKey, gcpRate);
  return {
    defaultSettlementRate: rootConfig.defaultSettlementRate,
    productAccess,
  };
}

export function parseNonoapiSummary(
  payload: unknown,
  username: string,
  fetchedAt: string,
): NonoapiSummary {
  const items = parseTreeItems(payload);
  const users: NonoapiUser[] = [];
  for (const item of items) {
    if (item.tierDepth < 1) continue;
    users.push({ username: item.username, totalUsd: item.tokenCostUsd });
  }
  let totalUsd = "0.0000";
  for (const user of users) totalUsd = addUsd(totalUsd, user.totalUsd);
  return { username, totalUsd, users, fetchedAt };
}

export function parseNonoapiAccountReading(
  payload: unknown,
  username: string,
  fetchedAt: string,
): NonoapiAccountReading {
  const items = parseTreeItems(payload);
  const self = findSelf(items, username);
  if (!self) invalidResponse();
  return {
    username,
    totalUsd: self.tokenCostUsd,
    settledUsd: "0.0000",
    unsettledUsd: self.tokenCostUsd,
    entryCount: 0,
    fetchedAt,
  };
}

async function login(
  fetcher: typeof fetch,
  credentials: { username: string; password: string },
  deadline: number,
): Promise<{ token: string; username: string; rootConfig: RootConfig | null }> {
  const response = await fetcher(loginUrl, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Origin: baseUrl,
      Referer: `${baseUrl}/`,
    },
    body: JSON.stringify({ username: credentials.username, password: credentials.password }),
    redirect: "error",
    cache: "no-store",
    signal: timeoutSignal(deadline),
  });
  mapStatus(response, true);
  const payload = objectValue(await readJson(response));
  const token = payload.access_token;
  if (typeof token !== "string" || !token || token.length > 4096 || /[\s\p{Cc}]/u.test(token)) invalidResponse();
  const user = payload.user === undefined ? {} : objectValue(payload.user);
  const username = user.username === undefined ? credentials.username : readText(user.username, 128);
  let rootConfig: RootConfig | null = null;
  try {
    if (user.product_access !== undefined && user.product_access !== null) {
      const productAccess = readProductAccess(user.product_access);
      if (productAccess.length > 0) {
        rootConfig = {
          defaultSettlementRate: user.default_settlement_rate === undefined || user.default_settlement_rate === null
            ? 0 : rateValue(user.default_settlement_rate),
          productAccess,
        };
      }
    }
  } catch {
    // The login payload's product list is only a fallback; the tree remains authoritative.
    rootConfig = null;
  }
  return { token, username, rootConfig };
}

async function requestJson(
  fetcher: typeof fetch,
  token: string,
  url: string,
  init: RequestInit,
  deadline: number,
): Promise<unknown> {
  const response = await fetcher(url, {
    ...init,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      ...(init.body ? { "Content-Type": "application/json", Origin: baseUrl } : {}),
      Referer: `${baseUrl}/`,
    },
    redirect: "error",
    cache: "no-store",
    signal: timeoutSignal(deadline),
  });
  mapStatus(response);
  return await readJson(response);
}

async function fetchTree(fetcher: typeof fetch, token: string, deadline: number): Promise<unknown> {
  return await requestJson(fetcher, token, treeUrl, { method: "GET" }, deadline);
}

export async function readNonoapiSummary(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(Date.now()),
): Promise<NonoapiSummary> {
  const credentials = readCredentials(username, password);
  const deadline = Date.now() + timeoutMs;
  try {
    const session = await login(fetcher, credentials, deadline);
    const payload = await fetchTree(fetcher, session.token, deadline);
    return parseNonoapiSummary(payload, session.username, now().toISOString());
  } catch (error) {
    if (error instanceof NonoapiError) throw error;
    throw new NonoapiError("unavailable");
  }
}

export async function readNonoapiAccount(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(Date.now()),
): Promise<NonoapiAccountReading> {
  const credentials = readCredentials(username, password);
  const deadline = Date.now() + timeoutMs;
  try {
    const session = await login(fetcher, credentials, deadline);
    const payload = await fetchTree(fetcher, session.token, deadline);
    return parseNonoapiAccountReading(payload, session.username, now().toISOString());
  } catch (error) {
    if (error instanceof NonoapiError) throw error;
    throw new NonoapiError("unavailable");
  }
}

export async function openNonoapiProvisionClient(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  rates?: Partial<NonoapiProvisionRates>,
): Promise<NonoapiProvisionClient> {
  const credentials = readCredentials(username, password);
  try {
    const session = await login(fetcher, credentials, Date.now() + timeoutMs);
    let rootConfig: RootConfig | null = session.rootConfig;
    let childConfig: RootConfig | null = null;
    const loadTree = async () => {
      const items = parseTreeItems(await fetchTree(fetcher, session.token, Date.now() + timeoutMs));
      const self = findSelf(items, session.username);
      if (self && (self.productAccess.length > 0 || !rootConfig)) {
        rootConfig = {
          defaultSettlementRate: self.defaultSettlementRate,
          productAccess: self.productAccess,
        };
      }
      if (rootConfig) childConfig = buildChildConfig(rootConfig, items, self, rates);
      return items;
    };
    return {
      async listChildren() {
        const items = await loadTree();
        return {
          children: items.map(item => ({
            id: item.id,
            username: item.username,
            tierDepth: item.tierDepth,
          })),
        };
      },
      async createChild(input) {
        if (typeof input.username !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(input.username)) {
          throw new NonoapiError("invalidUsername");
        }
        if (typeof input.password !== "string" || !input.password || input.password.length > 256 ||
            /[\p{Cc}]/u.test(input.password)) {
          throw new NonoapiError("invalidPassword");
        }
        if (!rootConfig || !childConfig) await loadTree();
        if (!rootConfig || !childConfig) invalidResponse();
        const payload = objectValue(await requestJson(fetcher, session.token, usersUrl, {
          method: "POST",
          body: JSON.stringify({
            display_name: input.username,
            default_settlement_rate: childConfig.defaultSettlementRate,
            product_access: childConfig.productAccess.map(item => ({
              product_key: item.productKey,
              enabled: item.enabled,
              settlement_rate: item.settlementRate,
            })),
            can_create_subsite: true,
            is_active: true,
            username: input.username,
            password: input.password,
          }),
        }, Date.now() + timeoutMs));
        const createdUsername = readText(payload.username, 128);
        if (createdUsername.toLowerCase() !== input.username.toLowerCase()) invalidResponse();
        return { username: createdUsername, password: input.password };
      },
    };
  } catch (error) {
    if (error instanceof NonoapiError) throw error;
    throw new NonoapiError("unavailable");
  }
}

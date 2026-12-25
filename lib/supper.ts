import "server-only";

const baseUrl = "https://supper.ccgateways.com";
const loginUrl = `${baseUrl}/api/auth/admin-login`;
const vendorsUrl = `${baseUrl}/api/admin/vendors`;
const timeoutMs = 20_000;
const maxResponseBytes = 8 * 1024 * 1024;
const maxItems = 10_000;

export type SupperErrorCode = "invalidUsername" | "invalidPassword" | "auth" | "unavailable"
  | "invalidResponse" | "rateLimited" | "conflict" | "rejected";

export class SupperError extends Error {
  constructor(readonly code: SupperErrorCode) {
    // Never include upstream bodies, credentials or access tokens in an error.
    super("Supper query failed");
    this.name = "SupperError";
  }
}

export interface SupperUser {
  username: string;
  /** Four-decimal USD usage reported for the last 30 days. */
  totalUsd: string;
}

export interface SupperSummary {
  username: string;
  totalUsd: string;
  users: SupperUser[];
  fetchedAt: string;
}

export interface SupperAccountReading {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  fetchedAt: string;
}

export interface SupperChildInput {
  username: string;
  password: string;
}

export interface SupperProvisionClient {
  listChildren(): Promise<{ usernames: string[] }>;
  createChild(input: SupperChildInput): Promise<{ username: string }>;
}

function invalidResponse(): never {
  throw new SupperError("invalidResponse");
}

function readCredentials(username: unknown, password: unknown) {
  if (typeof username !== "string") throw new SupperError("invalidUsername");
  const normalized = username.trim();
  if (!normalized || normalized.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    throw new SupperError("invalidUsername");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new SupperError("invalidPassword");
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
  if (response.status === 401 || response.status === 403) throw new SupperError("auth");
  if (response.status === 409) throw new SupperError("conflict");
  if (response.status === 429) throw new SupperError("rateLimited");
  if (response.status === 400 || response.status === 422) throw new SupperError("rejected");
  if (!response.ok) throw new SupperError("unavailable");
}

async function login(
  fetcher: typeof fetch,
  credentials: { username: string; password: string },
  deadline: number,
): Promise<string> {
  const response = await fetcher(loginUrl, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Origin: baseUrl,
      Referer: `${baseUrl}/`,
    },
    body: JSON.stringify({
      identifier: credentials.username,
      email: credentials.username,
      password: credentials.password,
      captcha_token: "",
    }),
    redirect: "error",
    cache: "no-store",
    signal: timeoutSignal(deadline),
  });
  mapStatus(response);
  const payload = objectValue(await readJson(response));
  objectValue(payload.user);
  const token = payload.accessToken;
  if (typeof token !== "string" || !token || token.length > 4096 || /[\s\p{Cc}]/u.test(token)) invalidResponse();
  return token;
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

function parseUsers(payload: unknown): { users: SupperUser[]; totalUsd: string } {
  const root = objectValue(payload);
  if (!Array.isArray(root.items) || root.items.length > maxItems) invalidResponse();
  const users: SupperUser[] = [];
  for (const rawItem of root.items) {
    const item = objectValue(rawItem);
    const usage = objectValue(item.usage);
    users.push({
      username: readText(item.username, 128),
      totalUsd: usdValue(usage.cost_30d),
    });
  }
  if (root.usage_totals !== undefined) {
    const totals = objectValue(root.usage_totals);
    return { users, totalUsd: usdValue(totals.cost_30d) };
  }
  let totalUsd = "0.0000";
  for (const user of users) totalUsd = addUsd(totalUsd, user.totalUsd);
  return { users, totalUsd };
}

export function parseSupperSummary(payload: unknown, username: string, fetchedAt: string): SupperSummary {
  const { users, totalUsd } = parseUsers(payload);
  return { username, totalUsd, users, fetchedAt };
}

/** Reads the signed-in vendor's own 30-day usage from the vendor list (or totals fallback). */
export function parseSupperAccountReading(payload: unknown, username: string, fetchedAt: string): SupperAccountReading {
  const { users, totalUsd } = parseUsers(payload);
  const own = users.find(user => user.username.toLowerCase() === username.toLowerCase());
  const amount = own?.totalUsd ?? totalUsd;
  return {
    username,
    totalUsd: amount,
    settledUsd: "0.0000",
    unsettledUsd: amount,
    entryCount: 0,
    fetchedAt,
  };
}

async function fetchVendors(fetcher: typeof fetch, token: string, deadline: number): Promise<unknown> {
  return await requestJson(fetcher, token, `${vendorsUrl}?include_usage=true`, { method: "GET" }, deadline);
}

export async function readSupperSummary(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(Date.now()),
): Promise<SupperSummary> {
  const credentials = readCredentials(username, password);
  const deadline = Date.now() + timeoutMs;
  try {
    const token = await login(fetcher, credentials, deadline);
    const payload = await fetchVendors(fetcher, token, deadline);
    return parseSupperSummary(payload, credentials.username, now().toISOString());
  } catch (error) {
    if (error instanceof SupperError) throw error;
    throw new SupperError("unavailable");
  }
}

export async function readSupperAccount(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(Date.now()),
): Promise<SupperAccountReading> {
  const credentials = readCredentials(username, password);
  const deadline = Date.now() + timeoutMs;
  try {
    const token = await login(fetcher, credentials, deadline);
    const payload = await fetchVendors(fetcher, token, deadline);
    return parseSupperAccountReading(payload, credentials.username, now().toISOString());
  } catch (error) {
    if (error instanceof SupperError) throw error;
    throw new SupperError("unavailable");
  }
}

function childEmail(username: string): string {
  return `${username.toLowerCase()}@paofu.one`;
}

export async function openSupperProvisionClient(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
): Promise<SupperProvisionClient> {
  const credentials = readCredentials(username, password);
  try {
    const token = await login(fetcher, credentials, Date.now() + timeoutMs);
    return {
      async listChildren() {
        const payload = objectValue(await requestJson(fetcher, token, vendorsUrl, { method: "GET" }, Date.now() + timeoutMs));
        if (!Array.isArray(payload.items) || payload.items.length > maxItems) invalidResponse();
        const usernames: string[] = [];
        for (const rawItem of payload.items) {
          usernames.push(readText(objectValue(rawItem).username, 128));
        }
        return { usernames };
      },
      async createChild(input: SupperChildInput) {
        if (typeof input.username !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(input.username)) {
          throw new SupperError("invalidUsername");
        }
        if (typeof input.password !== "string" || !input.password || input.password.length > 256 ||
            /[\p{Cc}]/u.test(input.password)) {
          throw new SupperError("invalidPassword");
        }
        const payload = objectValue(await requestJson(fetcher, token, vendorsUrl, {
          method: "POST",
          body: JSON.stringify({
            username: input.username,
            email: childEmail(input.username),
            password: input.password,
            account_policy_access: null,
          }),
        }, Date.now() + timeoutMs));
        const createdUsername = readText(payload.username, 128);
        if (createdUsername.toLowerCase() !== input.username.toLowerCase()) invalidResponse();
        return { username: createdUsername };
      },
    };
  } catch (error) {
    if (error instanceof SupperError) throw error;
    throw new SupperError("unavailable");
  }
}

import "server-only";

import { responseGuardCookie, withApiHubGuardCookieLock, type ApiHubCookieJar } from "./apihub-guard-lock";

const baseUrl = "https://apihub.nicoai.store";
const loginUrl = `${baseUrl}/api/v1/auth/login`;
const organizationsUrl = `${baseUrl}/api/v1/organizations`;
const usersUrl = `${baseUrl}/api/v1/users`;
const timeoutMs = 20_000;
const maxLoginBytes = 64 * 1024;
const maxListBytes = 8 * 1024 * 1024;
const maxUsers = 50_000;

export type ApiHubProvisionErrorCode =
  | "invalidUsername" | "invalidPassword" | "auth" | "forbidden" | "organization"
  | "unavailable" | "verification" | "invalidResponse" | "rateLimited" | "conflict" | "rejected";

export class ApiHubProvisionError extends Error {
  constructor(readonly code: ApiHubProvisionErrorCode) {
    // Never include upstream bodies, credentials or session tokens in an error.
    super("APIHub provisioning failed");
    this.name = "ApiHubProvisionError";
  }
}

function invalidResponse(): never {
  throw new ApiHubProvisionError("invalidResponse");
}

function discard(response: Response) {
  try { void response.body?.cancel().catch(() => {}); } catch { /* body intentionally ignored */ }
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

function readCredentials(username: unknown, password: unknown) {
  if (typeof username !== "string") throw new ApiHubProvisionError("invalidUsername");
  const normalized = username.trim();
  if (!normalized || normalized.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    throw new ApiHubProvisionError("invalidUsername");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new ApiHubProvisionError("invalidPassword");
  }
  return { username: normalized, password };
}

async function looksLikeGuardPage(response: Response): Promise<boolean> {
  if (!response.body) return false;
  const reader = response.body.getReader();
  const bytes = new Uint8Array(4096);
  let length = 0;
  try {
    while (length < bytes.length) {
      const { done, value } = await reader.read();
      if (done || !value) break;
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
  if (response.redirected) {
    discard(response);
    invalidResponse();
  }
  const contentType = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    if (contentType === "text/html" && await looksLikeGuardPage(response)) {
      throw new ApiHubProvisionError("verification");
    }
    discard(response);
    invalidResponse();
  }
  const declared = response.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) invalidResponse();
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
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length))) as unknown;
  } catch (error) {
    if (error instanceof ApiHubProvisionError) throw error;
    return invalidResponse();
  }
}

async function requestJson(
  fetcher: typeof fetch,
  cookies: ApiHubCookieJar | undefined,
  url: string,
  init: { method: "GET" | "POST"; token?: string; body?: unknown; referer?: string },
  maxBytes: number,
  mapStatus: (status: number) => ApiHubProvisionErrorCode,
): Promise<unknown> {
  return await withApiHubGuardCookieLock(cookies, async () => {
    let cookie: string | null = null;
    try {
      cookie = cookies ? await cookies.read() : null;
    } catch {
      throw new ApiHubProvisionError("unavailable");
    }
    const headers: Record<string, string> = { Accept: "application/json" };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    if (init.token) headers.Authorization = `Bearer ${init.token}`;
    if (init.referer) {
      headers.Origin = baseUrl;
      headers.Referer = `${baseUrl}${init.referer}`;
    }
    if (cookie) headers.Cookie = `_ok3_=${cookie}`;

    let response: Response;
    try {
      response = await fetcher(url, {
        method: init.method,
        headers,
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new ApiHubProvisionError("unavailable");
    }

    const rotated = responseGuardCookie(response);
    if (rotated && cookies) {
      try {
        await cookies.write(rotated);
      } catch {
        discard(response);
        throw new ApiHubProvisionError("unavailable");
      }
    }
    if (response.status !== 200 && response.status !== 201) {
      const code = mapStatus(response.status);
      discard(response);
      throw new ApiHubProvisionError(code);
    }
    return await readJson(response, maxBytes);
  });
}

function parseOrganizations(payload: unknown): Array<{ id: string; status: string }> {
  const root = objectValue(payload);
  if (!Array.isArray(root.items) || root.items.length > 10_000) invalidResponse();
  const result: Array<{ id: string; status: string }> = [];
  for (const raw of root.items) {
    const item = objectValue(raw);
    const id = readText(item.id, 128);
    const status = readText(item.status, 32);
    result.push({ id, status });
  }
  return result;
}

function parseUsernames(payload: unknown): string[] {
  const root = objectValue(payload);
  if (!Array.isArray(root.items) || root.items.length > maxUsers) invalidResponse();
  const usernames: string[] = [];
  for (const raw of root.items) {
    const item = objectValue(raw);
    usernames.push(readText(item.username, 128));
  }
  return usernames;
}

function parseCreatedId(payload: unknown): string {
  const root = objectValue(payload);
  return readText(root.id, 128);
}

export interface ApiHubProvisionClient {
  /** Lists every existing APIHub username so sequential numbering continues after the highest one. */
  listUsernames(): Promise<string[]>;
  createSupplier(input: { username: string; password: string }): Promise<{ id: string }>;
}

function mapLoginStatus(status: number): ApiHubProvisionErrorCode {
  if (status === 400 || status === 401 || status === 403 || status === 422) return "auth";
  if (status === 429) return "rateLimited";
  return "unavailable";
}

function mapReadStatus(status: number): ApiHubProvisionErrorCode {
  if (status === 401) return "auth";
  if (status === 403) return "forbidden";
  if (status === 429) return "rateLimited";
  return "unavailable";
}

function mapCreateStatus(status: number): ApiHubProvisionErrorCode {
  if (status === 401) return "auth";
  if (status === 403) return "forbidden";
  if (status === 409) return "conflict";
  if (status === 400 || status === 422) return "rejected";
  if (status === 429) return "rateLimited";
  return "unavailable";
}

/** Signs in once and exposes the APIHub org_admin user-management endpoints. */
export async function openApiHubProvisionClient(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  cookies?: ApiHubCookieJar,
): Promise<ApiHubProvisionClient> {
  const credentials = readCredentials(username, password);
  try {
    const loginPayload = objectValue(await requestJson(
      fetcher, cookies, loginUrl,
      { method: "POST", body: credentials },
      maxLoginBytes, mapLoginStatus,
    ));
    const token = loginPayload.token;
    if (typeof token !== "string" || token.length < 8 || token.length > 8192 || !/^[\x21-\x7e]+$/.test(token)) {
      invalidResponse();
    }
    const user = objectValue(loginPayload.user);
    const preferredOrgId = typeof user.org_id === "string"
      && /^[A-Za-z0-9_-]{1,128}$/.test(user.org_id) ? user.org_id : null;

    const organizations = parseOrganizations(await requestJson(
      fetcher, cookies, organizationsUrl,
      { method: "GET", token, referer: "/users" },
      maxListBytes, mapReadStatus,
    ));
    const active = organizations.filter(org => org.status === "active");
    const selected = (preferredOrgId ? active.find(org => org.id === preferredOrgId) : undefined)
      ?? (active.length === 1 ? active[0] : undefined);
    if (!selected) throw new ApiHubProvisionError("organization");
    const orgId = selected.id;

    return {
      async listUsernames() {
        const payload = await requestJson(
          fetcher, cookies, usersUrl,
          { method: "GET", token, referer: "/users" },
          maxListBytes, mapReadStatus,
        );
        return parseUsernames(payload);
      },
      async createSupplier(input) {
        if (!input || typeof input !== "object" ||
            typeof input.username !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(input.username)) {
          throw new ApiHubProvisionError("invalidUsername");
        }
        if (typeof input.password !== "string" || !input.password || input.password.length > 256 ||
            /[\p{Cc}\p{Cf}]/u.test(input.password)) {
          throw new ApiHubProvisionError("invalidPassword");
        }
        const payload = await requestJson(
          fetcher, cookies, usersUrl,
          {
            method: "POST",
            token,
            referer: "/users",
            body: {
              username: input.username,
              name: input.username,
              password: input.password,
              role: "supplier",
              org_id: orgId,
              price_multiplier: 1,
              nevermore_mode: "stage",
            },
          },
          maxLoginBytes, mapCreateStatus,
        );
        return { id: parseCreatedId(payload) };
      },
    };
  } catch (error) {
    if (error instanceof ApiHubProvisionError) throw error;
    throw new ApiHubProvisionError("unavailable");
  }
}

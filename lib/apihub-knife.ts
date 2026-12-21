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
  | "invalidResponse";

export class ApiHubKnifeError extends Error {
  constructor(readonly code: ApiHubKnifeErrorCode) {
    // Never include upstream bodies, credentials or tokens in an error.
    super("APIHub query failed");
    this.name = "ApiHubKnifeError";
  }
}

export interface ApiHubKnifeSummary {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  fetchedAt: string;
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
  if (contentType !== "application/json") invalidResponse();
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

export async function readApiHubKnife(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): Promise<ApiHubKnifeSummary> {
  const credentials = readCredentials(username, password);
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const loginResponse = await fetcher(loginUrl, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
      redirect: "error",
      cache: "no-store",
      signal,
    });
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

    const statementsResponse = await fetcher(statementsUrl, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
      redirect: "error",
      cache: "no-store",
      signal,
    });
    if (statementsResponse.status === 401) {
      discard(statementsResponse);
      throw new ApiHubKnifeError("auth");
    }
    if (statementsResponse.status === 403) {
      discard(statementsResponse);
      throw new ApiHubKnifeError("notSupplier");
    }
    const summary = summarizeStatements(await readJson(statementsResponse, maxStatementsBytes));
    return { username: credentials.username, ...summary, fetchedAt: now().toISOString() };
  } catch (error) {
    if (error instanceof ApiHubKnifeError) throw error;
    throw new ApiHubKnifeError("unavailable");
  }
}

import "server-only";
import { knifeUnitsToFour } from "./knife-usd";

export type HotkeyErrorCode =
  | "invalidUsername"
  | "invalidPassword"
  | "auth"
  | "unavailable"
  | "timeout"
  | "network"
  | "upstream"
  | "invalidResponse";

export class HotkeyError extends Error {
  constructor(readonly code: HotkeyErrorCode) {
    super("Hotkey query failed");
    this.name = "HotkeyError";
  }
}

export type HotkeySummary = {
  username: string;
  totalUsd: string;
  todayUsd: string;
  yesterdayUsd: string;
  range14dUsd: string;
  dailyAvgUsd: string;
  entryCount: number;
  accountCount: number;
  activeCount: number;
  fetchedAt: string;
};

export type HotkeyPrincipalMember = {
  username: string;
  alias: string;
  accountCount: number;
  effectiveAccountCount: number;
  totalUsd: string;
  settledUsd: string;
  settleableUsd: string;
  disabled: boolean;
};

export type HotkeyPrincipalSummary = {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  members: HotkeyPrincipalMember[];
  fetchedAt: string;
};

const BASE_URL = "https://g.hotkey.top";
const TIMEOUT_MS = 20_000;
const unitScale = 18;
const maxAbsoluteUnits = 10n ** 33n;

function readCredentials(username: unknown, password: unknown) {
  if (typeof username !== "string") throw new HotkeyError("invalidUsername");
  const normalized = username.trim();
  if (!normalized || normalized.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    throw new HotkeyError("invalidUsername");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new HotkeyError("invalidPassword");
  }
  return { username: normalized, password };
}

function exactUnits(raw: unknown): bigint {
  let text: string;
  if (typeof raw === "string") text = raw.trim();
  else if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) text = String(raw);
  else throw new HotkeyError("invalidResponse");
  if (!/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text) || text.length > 64) throw new HotkeyError("invalidResponse");
  const [mantissa, exponentText] = text.toLowerCase().split("e");
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 30) throw new HotkeyError("invalidResponse");
  const [whole, fraction = ""] = mantissa.split(".");
  if (whole.length + fraction.length > 36) throw new HotkeyError("invalidResponse");
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return 0n;
  const scaledExponent = exponent - fraction.length + unitScale;
  let units: bigint;
  if (scaledExponent >= 0) {
    if (scaledExponent > 36) throw new HotkeyError("invalidResponse");
    units = BigInt(digits) * 10n ** BigInt(scaledExponent);
  } else {
    const dropped = -scaledExponent;
    if (dropped >= digits.length) return 0n;
    units = BigInt(digits.slice(0, -dropped));
  }
  if (units > maxAbsoluteUnits) throw new HotkeyError("invalidResponse");
  return units;
}

function toFour(raw: unknown): string {
  return knifeUnitsToFour(exactUnits(raw));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function safeCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 10_000_000) {
    throw new HotkeyError("invalidResponse");
  }
  return value;
}

function readCookieHeader(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const raw = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [response.headers.get("set-cookie") ?? ""];
  const cookies = raw
    .flatMap(line => line.split(/,(?=\s*[^;,=]+=)/))
    .map(line => line.split(";")[0]?.trim() ?? "")
    .filter(line => /^[A-Za-z0-9_.-]+=[^;\r\n]*$/.test(line));
  if (!cookies.length) return "";
  return cookies.join("; ");
}

async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store", redirect: "manual" });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new HotkeyError("timeout");
    }
    throw new HotkeyError("network");
  }
}

async function readJson(response: Response): Promise<unknown> {
  try { return await response.json(); } catch { throw new HotkeyError("invalidResponse"); }
}

async function login(username: string, password: string): Promise<string> {
  const response = await request(`${BASE_URL}/api/login`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (response.status === 401 || response.status === 403) throw new HotkeyError("auth");
  if (!response.ok) throw new HotkeyError("upstream");
  const body = await readJson(response);
  if (!isObject(body) || body.ok === false) throw new HotkeyError("auth");
  const cookie = readCookieHeader(response);
  if (!cookie) throw new HotkeyError("auth");
  return cookie;
}

/** Logs into one Hotkey/GCP Vertex subaccount and reads its usage summary. */
export async function readHotkeySummary(usernameInput: string, passwordInput: string): Promise<HotkeySummary> {
  const { username, password } = readCredentials(usernameInput, passwordInput);
  const cookie = await login(username, password);
  const headers = { accept: "application/json", cookie };
  const [usageResponse, accountsResponse] = await Promise.all([
    request(`${BASE_URL}/api/usage/summary?days=14&tz_offset=480`, { headers }),
    request(`${BASE_URL}/api/accounts?tab=list&page=1&page_size=1`, { headers }),
  ]);
  if (usageResponse.status === 401 || usageResponse.status === 403 ||
      accountsResponse.status === 401 || accountsResponse.status === 403) throw new HotkeyError("auth");
  if (!usageResponse.ok || !accountsResponse.ok) throw new HotkeyError("upstream");
  const usage = await readJson(usageResponse);
  const accounts = await readJson(accountsResponse);
  if (!isObject(usage) || !isObject(accounts)) throw new HotkeyError("invalidResponse");

  const days = safeCount(usage.days ?? 14);
  if (days < 1 || days > 365) throw new HotkeyError("invalidResponse");
  const totalUnits = exactUnits(usage.total_usage);
  const todayUnits = exactUnits(usage.today_usage);
  const yesterdayUnits = exactUnits(usage.yesterday_usage);
  const rangeUnits = exactUnits(usage.range_usage);
  const dailyAvgUnits = rangeUnits / BigInt(days);
  const daily = Array.isArray(usage.daily) ? usage.daily.length : 0;
  const accountSummary = isObject(accounts.summary) ? accounts.summary : {};
  const accountCount = safeCount(accounts.total ?? accountSummary.total ?? usage.total_accounts ?? 0);
  const activeCount = safeCount(accountSummary.active ?? usage.effective_accounts ?? 0);

  return {
    username,
    totalUsd: knifeUnitsToFour(totalUnits),
    todayUsd: knifeUnitsToFour(todayUnits),
    yesterdayUsd: knifeUnitsToFour(yesterdayUnits),
    range14dUsd: knifeUnitsToFour(rangeUnits),
    dailyAvgUsd: knifeUnitsToFour(dailyAvgUnits),
    entryCount: daily,
    accountCount,
    activeCount,
    fetchedAt: new Date().toISOString(),
  };
}

function readText(value: unknown, max = 128): string {
  if (typeof value !== "string" || value.length > max || /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value)) {
    throw new HotkeyError("invalidResponse");
  }
  return value;
}

/** Logs in with a Hotkey principal/manager account and reads its subaccount list. */
export async function readHotkeyPrincipalSummary(
  usernameInput: string,
  passwordInput: string,
): Promise<HotkeyPrincipalSummary> {
  const { username, password } = readCredentials(usernameInput, passwordInput);
  const cookie = await login(username, password);
  const response = await request(`${BASE_URL}/api/principal/members`, {
    headers: { accept: "application/json", cookie },
  });
  if (response.status === 401 || response.status === 403) throw new HotkeyError("auth");
  if (!response.ok) throw new HotkeyError("upstream");
  const body = await readJson(response);
  if (!isObject(body) || !Array.isArray(body.members) || body.members.length > 10_000) {
    throw new HotkeyError("invalidResponse");
  }
  let totalUnits = 0n;
  let settledUnits = 0n;
  let settleableUnits = 0n;
  const members: HotkeyPrincipalMember[] = [];
  for (const raw of body.members) {
    if (!isObject(raw)) throw new HotkeyError("invalidResponse");
    if (typeof raw.disabled !== "boolean") throw new HotkeyError("invalidResponse");
    const memberUsername = readText(raw.username);
    const alias = typeof raw.alias === "string" ? readText(raw.alias) : "";
    if (!memberUsername) throw new HotkeyError("invalidResponse");
    const total = exactUnits(raw.total_usage);
    const settled = exactUnits(raw.settled_amount);
    const settleable = exactUnits(raw.settleable_amount);
    totalUnits += total;
    settledUnits += settled;
    settleableUnits += settleable;
    members.push({
      username: memberUsername,
      alias,
      accountCount: safeCount(raw.account_count ?? 0),
      effectiveAccountCount: safeCount(raw.effective_account_count ?? 0),
      totalUsd: knifeUnitsToFour(total),
      settledUsd: knifeUnitsToFour(settled),
      settleableUsd: knifeUnitsToFour(settleable),
      disabled: raw.disabled,
    });
  }
  return {
    username,
    totalUsd: knifeUnitsToFour(totalUnits),
    settledUsd: knifeUnitsToFour(settledUnits),
    unsettledUsd: knifeUnitsToFour(settleableUnits),
    entryCount: members.length,
    members,
    fetchedAt: new Date().toISOString(),
  };
}

import "server-only";

import { knifeUnitsToFour } from "./knife-usd";

export type Gateway8088ErrorCode =
  | "invalidUsername"
  | "invalidPassword"
  | "auth"
  | "unavailable"
  | "timeout"
  | "network"
  | "upstream"
  | "invalidResponse"
  | "conflict"
  | "forbidden"
  | "rejected"
  | "rateLimited";

export class Gateway8088Error extends Error {
  constructor(readonly code: Gateway8088ErrorCode) {
    // Never include upstream bodies, credentials or session cookies in an error.
    super("8088 query failed");
    this.name = "Gateway8088Error";
  }
}

export type Gateway8088Member = {
  id: number;
  username: string;
  displayName: string;
  role: string;
  active: boolean;
  allowFastBrush: boolean;
  allowedProviders: string[];
  canCreateUser: boolean;
  parentId: number | null;
  depth: number;
  accountCount: number;
  accountCountTotal: number;
  costUsd: string;
  costUsdTotal: string;
  descendantCount: number;
  createdAt: string;
};

export type Gateway8088Overview = {
  todayCostCny: string;
  weekCostCny: string;
  totalCostBeforeCutover: string;
  totalCostFromCutover: string;
};

export type Gateway8088Summary = {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  memberCount: number;
  activeCount: number;
  members: Gateway8088Member[];
  overview: Gateway8088Overview | null;
  fetchedAt: string;
};

export type Gateway8088AccountReading = {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  fetchedAt: string;
};

const BASE_URL = "http://202.189.12.178:8088";
const TIMEOUT_MS = 20_000;
const MAX_MEMBERS = 10_000;
const COOKIE_NAME = "account_gateway_session";
const unitScale = 18;
const maxAbsoluteUnits = 10n ** 33n;

function readCredentials(username: unknown, password: unknown) {
  if (typeof username !== "string") throw new Gateway8088Error("invalidUsername");
  const normalized = username.trim();
  if (!normalized || normalized.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    throw new Gateway8088Error("invalidUsername");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new Gateway8088Error("invalidPassword");
  }
  return { username: normalized, password };
}

function exactUnits(raw: unknown): bigint {
  let text: string;
  if (typeof raw === "string") text = raw.trim();
  else if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) text = String(raw);
  else if (raw === undefined || raw === null) return 0n;
  else throw new Gateway8088Error("invalidResponse");
  if (!/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text) || text.length > 64) throw new Gateway8088Error("invalidResponse");
  const [mantissa, exponentText] = text.toLowerCase().split("e");
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 30) throw new Gateway8088Error("invalidResponse");
  const [whole, fraction = ""] = mantissa.split(".");
  if (whole.length + fraction.length > 36) throw new Gateway8088Error("invalidResponse");
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return 0n;
  const scaledExponent = exponent - fraction.length + unitScale;
  let units: bigint;
  if (scaledExponent >= 0) {
    if (scaledExponent > 36) throw new Gateway8088Error("invalidResponse");
    units = BigInt(digits) * 10n ** BigInt(scaledExponent);
  } else {
    const dropped = -scaledExponent;
    if (dropped >= digits.length) return 0n;
    units = BigInt(digits.slice(0, -dropped));
  }
  if (units > maxAbsoluteUnits) throw new Gateway8088Error("invalidResponse");
  return units;
}

function toFour(raw: unknown): string {
  return knifeUnitsToFour(exactUnits(raw));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function readText(value: unknown, max = 256): string {
  if (typeof value !== "string" || value.length > max || /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value)) {
    throw new Gateway8088Error("invalidResponse");
  }
  return value;
}

function safeCount(value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 10_000_000) {
    throw new Gateway8088Error("invalidResponse");
  }
  return value;
}

function optionalCount(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  return safeCount(value);
}

function readStringList(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 64) throw new Gateway8088Error("invalidResponse");
  return raw.map(item => {
    if (typeof item !== "string" || !/^[A-Za-z0-9_.-]{1,40}$/.test(item)) throw new Gateway8088Error("invalidResponse");
    return item;
  });
}

async function request(url: string, init: RequestInit, fetcher: typeof fetch = fetch): Promise<Response> {
  try {
    return await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store", redirect: "manual" });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new Gateway8088Error("timeout");
    }
    throw new Gateway8088Error("network");
  }
}

async function readJson(response: Response): Promise<unknown> {
  try { return await response.json(); } catch { throw new Gateway8088Error("invalidResponse"); }
}

function sessionCookie(response: Response): string {
  const raw = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  for (const line of raw) {
    for (const part of line.split(/,(?=\s*[A-Za-z0-9_-]+=)/)) {
      const pair = part.trim().split(";")[0]?.trim() ?? "";
      const index = pair.indexOf("=");
      if (index > 0 && pair.slice(0, index).trim() === COOKIE_NAME) {
        const value = pair.slice(index + 1).trim();
        if (!value || value.length > 4096 || /[\s\p{Cc}]/u.test(value)) throw new Gateway8088Error("invalidResponse");
        return `${COOKIE_NAME}=${value}`;
      }
    }
  }
  throw new Gateway8088Error("invalidResponse");
}

type Session = { cookie: string; userId: number };

async function loginSession(
  username: string,
  password: string,
  fetcher: typeof fetch = fetch,
): Promise<Session> {
  const response = await request(`${BASE_URL}/api/login`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ username, password }),
  }, fetcher);
  if (response.status === 401 || response.status === 403) throw new Gateway8088Error("auth");
  if (response.status === 429) throw new Gateway8088Error("rateLimited");
  if (!response.ok) throw new Gateway8088Error("upstream");
  const body = await readJson(response);
  if (!isObject(body) || !isObject(body.user)) throw new Gateway8088Error("auth");
  const userId = safeCount(body.user.id);
  if (!userId) throw new Gateway8088Error("auth");
  return { cookie: sessionCookie(response), userId };
}

function parseMember(raw: unknown): Gateway8088Member {
  if (!isObject(raw)) throw new Gateway8088Error("invalidResponse");
  const id = safeCount(raw.id);
  const username = readText(raw.username, 128).trim();
  if (!username) throw new Gateway8088Error("invalidResponse");
  const displayName = raw.display_name === undefined || raw.display_name === null ? "" : readText(raw.display_name, 128);
  const role = typeof raw.role === "string" && /^[A-Za-z_]{1,32}$/.test(raw.role) ? raw.role : "";
  const createdAt = typeof raw.created_at === "string" && raw.created_at.length <= 64 ? raw.created_at : "";
  return {
    id,
    username,
    displayName,
    role,
    active: raw.active === true,
    allowFastBrush: raw.allow_fast_brush === true,
    allowedProviders: readStringList(raw.allowed_providers),
    canCreateUser: raw.can_create_user === true,
    parentId: optionalCount(raw.parent_id),
    depth: safeCount(raw.depth),
    accountCount: safeCount(raw.account_count),
    accountCountTotal: safeCount(raw.account_count_total),
    costUsd: toFour(raw.cost_usd),
    costUsdTotal: toFour(raw.cost_usd_total),
    descendantCount: safeCount(raw.descendant_count),
    createdAt,
  };
}

async function fetchMembers(session: Session, fetcher: typeof fetch): Promise<Gateway8088Member[]> {
  const response = await request(`${BASE_URL}/api/users`, {
    headers: { accept: "application/json", cookie: session.cookie },
  }, fetcher);
  if (response.status === 401 || response.status === 403) throw new Gateway8088Error("auth");
  if (response.status === 429) throw new Gateway8088Error("rateLimited");
  if (!response.ok) throw new Gateway8088Error("upstream");
  const body = await readJson(response);
  if (!isObject(body) || !Array.isArray(body.users) || body.users.length > MAX_MEMBERS) {
    throw new Gateway8088Error("invalidResponse");
  }
  return body.users.map(parseMember);
}

async function fetchOverview(session: Session, fetcher: typeof fetch): Promise<Gateway8088Overview | null> {
  let response: Response;
  try {
    response = await request(`${BASE_URL}/api/overview?days=7`, {
      headers: { accept: "application/json", cookie: session.cookie },
    }, fetcher);
  } catch {
    return null;
  }
  if (!response.ok) return null;
  let body: unknown;
  try { body = await response.json(); } catch { return null; }
  if (!isObject(body)) return null;
  const totals = isObject(body.totals) ? body.totals : {};
  const today = isObject(body.today) ? body.today : {};
  const days = Array.isArray(body.days) ? body.days : [];
  let weekUnits = 0n;
  for (const day of days.slice(0, 31)) {
    if (!isObject(day)) continue;
    try { weekUnits += exactUnits(day.cost_cny); } catch { return null; }
  }
  try {
    return {
      todayCostCny: toFour(today.cost_cny),
      weekCostCny: knifeUnitsToFour(weekUnits),
      totalCostBeforeCutover: toFour(totals.cost_before_cutover),
      totalCostFromCutover: toFour(totals.cost_from_cutover),
    };
  } catch {
    return null;
  }
}

function sumUsd(values: readonly string[]): string {
  let units = 0n;
  for (const value of values) units += exactUnits(value);
  return knifeUnitsToFour(units);
}

/** Logs in with an 8088 supplier account and reads its member accounts and cost overview. */
export async function readGateway8088Summary(
  usernameInput: unknown,
  passwordInput: unknown,
  fetcher: typeof fetch = fetch,
): Promise<Gateway8088Summary> {
  const { username, password } = readCredentials(usernameInput, passwordInput);
  const session = await loginSession(username, password, fetcher);
  const [members, overview] = await Promise.all([
    fetchMembers(session, fetcher),
    fetchOverview(session, fetcher),
  ]);
  const self = members.find(member => member.id === session.userId);
  const totalUsd = self ? self.costUsdTotal : sumUsd(members.map(member => member.costUsd));
  const activeCount = members.filter(member => member.active).length;
  return {
    username,
    totalUsd,
    settledUsd: "0.0000",
    unsettledUsd: totalUsd,
    entryCount: members.length,
    memberCount: members.length,
    activeCount,
    members,
    overview,
    fetchedAt: new Date().toISOString(),
  };
}

/** Reads one 8088 member account by username for member binding and claim snapshots. */
export async function readGateway8088Account(
  usernameInput: unknown,
  passwordInput: unknown,
  fetcher: typeof fetch = fetch,
): Promise<Gateway8088AccountReading> {
  const { username, password } = readCredentials(usernameInput, passwordInput);
  const session = await loginSession(username, password, fetcher);
  const members = await fetchMembers(session, fetcher);
  const normalized = username.toLowerCase();
  const member = members.find(item => item.id !== session.userId && item.username.toLowerCase() === normalized)
    ?? members.find(item => item.username.toLowerCase() === normalized);
  if (!member) throw new Gateway8088Error("invalidResponse");
  return {
    username: member.username,
    totalUsd: member.costUsdTotal,
    settledUsd: "0.0000",
    unsettledUsd: member.costUsdTotal,
    entryCount: 1,
    fetchedAt: new Date().toISOString(),
  };
}

export interface Gateway8088ProvisionMemberInput {
  username: string;
  password: string;
  displayName?: string;
}

export interface Gateway8088ProvisionClient {
  listMembers(): Promise<{ usernames: string[] }>;
  createMember(input: Gateway8088ProvisionMemberInput): Promise<{ username: string }>;
}

function validProvisionInput(input: Gateway8088ProvisionMemberInput): Required<Gateway8088ProvisionMemberInput> {
  if (typeof input.username !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(input.username)) {
    throw new Gateway8088Error("invalidUsername");
  }
  if (typeof input.password !== "string" || input.password.length < 8 || input.password.length > 128 ||
      /[\p{Cc}]/u.test(input.password)) {
    throw new Gateway8088Error("invalidPassword");
  }
  const displayName = input.displayName === undefined ? input.username : input.displayName;
  if (typeof displayName !== "string" || !displayName || displayName.length > 128 ||
      /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(displayName)) {
    throw new Gateway8088Error("invalidResponse");
  }
  return { username: input.username, password: input.password, displayName };
}

async function isDuplicateResponse(response: Response): Promise<boolean> {
  try {
    const text = (await response.clone().text()).slice(0, 2048);
    return /exists|already|duplicate|taken|已存在|重复/i.test(text);
  } catch {
    return false;
  }
}

/** Signs in once with the saved 8088 supplier account and exposes member endpoints. */
export async function openGateway8088ProvisionClient(
  usernameInput: unknown,
  passwordInput: unknown,
  fetcher: typeof fetch = fetch,
): Promise<Gateway8088ProvisionClient> {
  const { username, password } = readCredentials(usernameInput, passwordInput);
  try {
    const session = await loginSession(username, password, fetcher);
    const headers = { accept: "application/json", cookie: session.cookie };
    return {
      async listMembers() {
        const members = await fetchMembers(session, fetcher);
        return { usernames: members.map(member => member.username) };
      },
      async createMember(input: Gateway8088ProvisionMemberInput) {
        const valid = validProvisionInput(input);
        const response = await request(`${BASE_URL}/api/users`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            username: valid.username,
            display_name: valid.displayName,
            password: valid.password,
            allow_fast_brush: false,
            allowed_providers: ["copilot"],
          }),
        }, fetcher);
        if (response.status === 401 || response.status === 403) throw new Gateway8088Error("forbidden");
        if (response.status === 409) throw new Gateway8088Error("conflict");
        if (response.status === 429) throw new Gateway8088Error("rateLimited");
        if (response.status === 400 || response.status === 422) {
          if (await isDuplicateResponse(response)) throw new Gateway8088Error("conflict");
          throw new Gateway8088Error("rejected");
        }
        if (response.status !== 200 && response.status !== 201) throw new Gateway8088Error("upstream");
        const body = await readJson(response);
        const created = isObject(body) && isObject(body.user) ? body.user : body;
        if (!isObject(created) || typeof created.username !== "string") {
          throw new Gateway8088Error("invalidResponse");
        }
        const createdName = readText(created.username, 128).trim();
        if (createdName.toLowerCase() !== valid.username.toLowerCase()) throw new Gateway8088Error("invalidResponse");
        return { username: createdName };
      },
    };
  } catch (error) {
    if (error instanceof Gateway8088Error) throw error;
    throw new Gateway8088Error("unavailable");
  }
}

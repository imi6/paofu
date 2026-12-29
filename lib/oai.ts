import "server-only";
import { knifeUnitsToFour } from "./knife-usd";

export type OaiErrorCode =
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

export class OaiError extends Error {
  constructor(readonly code: OaiErrorCode) {
    super("OAI query failed");
    this.name = "OaiError";
  }
}

export type OaiMember = {
  id: number;
  username: string;
  displayName: string;
  principalName: string;
  status: string;
  enabledKeyTypes: string[];
  totalUsage: string;
  pendingUsage: string;
  paidByCurrency: Record<string, string>;
};

export type OaiSettlement = {
  id: number;
  targetId: number;
  targetName: string;
  principalName: string;
  billingMode: string;
  incrementalUsage: string;
  settledAmount: string;
  currencyCode: string;
  status: string;
  remark: string;
  createdAt: string;
};

export type OaiSummary = {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  memberCount: number;
  activeCount: number;
  paidByCurrency: Record<string, string>;
  members: OaiMember[];
  settlements: OaiSettlement[];
  fetchedAt: string;
};

const BASE_URL = "https://k.hotkey.top";
const TIMEOUT_MS = 20_000;
const unitScale = 18;
const maxAbsoluteUnits = 10n ** 33n;
const MAX_MEMBERS = 10_000;
const MAX_SETTLEMENTS = 500;
const PAGE_SIZE = 100;

function readCredentials(username: unknown, password: unknown) {
  if (typeof username !== "string") throw new OaiError("invalidUsername");
  const normalized = username.trim();
  if (!normalized || normalized.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    throw new OaiError("invalidUsername");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new OaiError("invalidPassword");
  }
  return { username: normalized, password };
}

function exactUnits(raw: unknown): bigint {
  let text: string;
  if (typeof raw === "string") text = raw.trim();
  else if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) text = String(raw);
  else if (raw === undefined || raw === null) return 0n;
  else throw new OaiError("invalidResponse");
  if (!/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text) || text.length > 64) throw new OaiError("invalidResponse");
  const [mantissa, exponentText] = text.toLowerCase().split("e");
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 30) throw new OaiError("invalidResponse");
  const [whole, fraction = ""] = mantissa.split(".");
  if (whole.length + fraction.length > 36) throw new OaiError("invalidResponse");
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return 0n;
  const scaledExponent = exponent - fraction.length + unitScale;
  let units: bigint;
  if (scaledExponent >= 0) {
    if (scaledExponent > 36) throw new OaiError("invalidResponse");
    units = BigInt(digits) * 10n ** BigInt(scaledExponent);
  } else {
    const dropped = -scaledExponent;
    if (dropped >= digits.length) return 0n;
    units = BigInt(digits.slice(0, -dropped));
  }
  if (units > maxAbsoluteUnits) throw new OaiError("invalidResponse");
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
    throw new OaiError("invalidResponse");
  }
  return value;
}

function safeCount(value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 10_000_000) {
    throw new OaiError("invalidResponse");
  }
  return value;
}

function readCurrencyMap(raw: unknown): Record<string, string> {
  if (raw === undefined || raw === null) return {};
  if (!isObject(raw)) throw new OaiError("invalidResponse");
  const result: Record<string, string> = {};
  for (const [currency, amount] of Object.entries(raw)) {
    if (!/^[A-Za-z]{3,8}$/.test(currency)) throw new OaiError("invalidResponse");
    result[currency] = toFour(amount);
  }
  return result;
}

function mergeCurrencyMaps(target: Record<string, bigint>, source: Record<string, string>) {
  for (const [currency, amount] of Object.entries(source)) {
    target[currency] = (target[currency] ?? 0n) + exactUnits(amount);
  }
}

async function request(url: string, init: RequestInit, fetcher: typeof fetch = fetch): Promise<Response> {
  try {
    return await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store", redirect: "manual" });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new OaiError("timeout");
    }
    throw new OaiError("network");
  }
}

async function readJson(response: Response): Promise<unknown> {
  try { return await response.json(); } catch { throw new OaiError("invalidResponse"); }
}

async function loginSession(
  username: string,
  password: string,
  fetcher: typeof fetch = fetch,
): Promise<{ token: string; userId: number }> {
  const response = await request(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ username, password }),
  }, fetcher);
  if (response.status === 401 || response.status === 403) throw new OaiError("auth");
  if (response.status === 429) throw new OaiError("rateLimited");
  if (!response.ok) throw new OaiError("upstream");
  const body = await readJson(response);
  if (!isObject(body) || typeof body.token !== "string" || !body.token || body.token.length > 8192) {
    throw new OaiError("auth");
  }
  const userId = safeCount(body.user_id);
  return { token: body.token, userId };
}

async function login(username: string, password: string, fetcher: typeof fetch = fetch): Promise<string> {
  return (await loginSession(username, password, fetcher)).token;
}

function parseMember(raw: unknown): OaiMember {
  if (!isObject(raw)) throw new OaiError("invalidResponse");
  const id = safeCount(raw.id);
  const username = readText(raw.username, 128);
  if (!username) throw new OaiError("invalidResponse");
  const displayName = raw.display_name === undefined || raw.display_name === null ? "" : readText(raw.display_name, 128);
  const principalName = raw.principal_name === undefined || raw.principal_name === null ? "" : readText(raw.principal_name, 128);
  const status = typeof raw.status === "string" && /^[a-z_]{1,32}$/.test(raw.status) ? raw.status : "active";
  const enabledKeyTypes = Array.isArray(raw.enabled_key_types)
    ? raw.enabled_key_types.map(item => {
      if (typeof item !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(item)) throw new OaiError("invalidResponse");
      return item;
    }).slice(0, 50)
    : [];
  return {
    id,
    username,
    displayName,
    principalName,
    status,
    enabledKeyTypes,
    totalUsage: toFour(raw.total_usage),
    pendingUsage: toFour(raw.pending_usage),
    paidByCurrency: readCurrencyMap(raw.paid_amount_by_currency),
  };
}

function parseSettlement(raw: unknown): OaiSettlement {
  if (!isObject(raw)) throw new OaiError("invalidResponse");
  const id = safeCount(raw.id);
  const targetId = safeCount(raw.target_id);
  const targetName = typeof raw.target_name === "string" ? readText(raw.target_name, 128) : "";
  const principalName = typeof raw.principal_name === "string" ? readText(raw.principal_name, 128) : "";
  const billingMode = typeof raw.billing_mode === "string" && /^[a-z_]{1,32}$/.test(raw.billing_mode) ? raw.billing_mode : "";
  const currencyCode = typeof raw.currency_code === "string" && /^[A-Za-z]{3,8}$/.test(raw.currency_code) ? raw.currency_code : "";
  const status = typeof raw.batch_status === "string" && /^[a-z_]{1,32}$/.test(raw.batch_status) ? raw.batch_status : "";
  const remark = typeof raw.remark === "string" ? readText(raw.remark, 512) : "";
  const timeCandidate = [raw.created_at, raw.settle_time, raw.settled_at].find(value => typeof value === "string" && value.length <= 64);
  const createdAt = typeof timeCandidate === "string" ? timeCandidate : "";
  return {
    id,
    targetId,
    targetName,
    principalName,
    billingMode,
    incrementalUsage: toFour(raw.incremental_usage),
    settledAmount: toFour(raw.settled_amount),
    currencyCode,
    status,
    remark,
    createdAt,
  };
}

async function fetchMembers(token: string, fetcher: typeof fetch): Promise<{ members: OaiMember[]; total: number }> {
  const members: OaiMember[] = [];
  let page = 1;
  let total = 0;
  for (; page <= Math.ceil(MAX_MEMBERS / PAGE_SIZE); page++) {
    const response = await request(
      `${BASE_URL}/api/suppliers/members?page=${page}&page_size=${PAGE_SIZE}&sort_by=id&sort_order=desc`,
      { headers: { accept: "application/json", authorization: `Bearer ${token}` } },
      fetcher,
    );
    if (response.status === 401 || response.status === 403) throw new OaiError("auth");
    if (response.status === 429) throw new OaiError("rateLimited");
    if (!response.ok) throw new OaiError("upstream");
    const body = await readJson(response);
    if (!isObject(body) || !Array.isArray(body.items) || body.items.length > PAGE_SIZE) {
      throw new OaiError("invalidResponse");
    }
    total = safeCount(body.total);
    if (total > MAX_MEMBERS) throw new OaiError("invalidResponse");
    for (const item of body.items) members.push(parseMember(item));
    if (!body.items.length || members.length >= total) break;
  }
  return { members: members.slice(0, MAX_MEMBERS), total: Math.min(total, MAX_MEMBERS) };
}

async function fetchSettlements(token: string, fetcher: typeof fetch): Promise<OaiSettlement[]> {
  const settlements: OaiSettlement[] = [];
  for (let page = 1; page <= Math.ceil(MAX_SETTLEMENTS / PAGE_SIZE); page++) {
    let response: Response;
    try {
      response = await request(
        `${BASE_URL}/api/settlements?target_type=member&page=${page}&page_size=${PAGE_SIZE}&time_order=desc`,
        { headers: { accept: "application/json", authorization: `Bearer ${token}` } },
        fetcher,
      );
    } catch {
      // Settlement history is auxiliary; keep member data when it is unavailable.
      break;
    }
    if (!response.ok) break;
    let body: unknown;
    try { body = await response.json(); } catch { break; }
    if (!isObject(body) || !Array.isArray(body.items)) break;
    for (const item of body.items.slice(0, PAGE_SIZE)) {
      try { settlements.push(parseSettlement(item)); } catch { /* skip malformed settlement row */ }
    }
    if (body.items.length < PAGE_SIZE) break;
  }
  return settlements.slice(0, MAX_SETTLEMENTS);
}

/** Logs in with an OAI supplier admin account and reads its members and settlement history. */
export async function readOaiSummary(
  usernameInput: unknown,
  passwordInput: unknown,
  fetcher: typeof fetch = fetch,
): Promise<OaiSummary> {
  const { username, password } = readCredentials(usernameInput, passwordInput);
  const token = await login(username, password, fetcher);
  const [{ members }, settlements] = await Promise.all([
    fetchMembers(token, fetcher),
    fetchSettlements(token, fetcher),
  ]);
  let totalUnits = 0n;
  let pendingUnits = 0n;
  let activeCount = 0;
  const paidTotals: Record<string, bigint> = {};
  for (const member of members) {
    const total = exactUnits(member.totalUsage);
    const pending = exactUnits(member.pendingUsage);
    totalUnits += total;
    pendingUnits += pending;
    if (member.status === "active") activeCount++;
    mergeCurrencyMaps(paidTotals, member.paidByCurrency);
  }
  const settledUnits = totalUnits > pendingUnits ? totalUnits - pendingUnits : 0n;
  const paidByCurrency: Record<string, string> = {};
  for (const [currency, amount] of Object.entries(paidTotals)) paidByCurrency[currency] = knifeUnitsToFour(amount);
  return {
    username,
    totalUsd: knifeUnitsToFour(totalUnits),
    settledUsd: knifeUnitsToFour(settledUnits),
    unsettledUsd: knifeUnitsToFour(pendingUnits),
    entryCount: members.length,
    memberCount: members.length,
    activeCount,
    paidByCurrency,
    members,
    settlements,
    fetchedAt: new Date().toISOString(),
  };
}

export interface OaiProvisionMemberInput {
  username: string;
  password: string;
  displayName?: string;
}

export interface OaiProvisionClient {
  listMembers(): Promise<{ usernames: string[] }>;
  createMember(input: OaiProvisionMemberInput): Promise<{ username: string }>;
}

function validProvisionInput(input: OaiProvisionMemberInput): Required<OaiProvisionMemberInput> {
  if (typeof input.username !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(input.username)) {
    throw new OaiError("invalidUsername");
  }
  if (typeof input.password !== "string" || input.password.length < 8 || input.password.length > 128 ||
      /[\p{Cc}]/u.test(input.password)) {
    throw new OaiError("invalidPassword");
  }
  const displayName = input.displayName === undefined ? input.username : input.displayName;
  if (typeof displayName !== "string" || !displayName || displayName.length > 128 ||
      /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(displayName)) {
    throw new OaiError("invalidResponse");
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

/** Signs in once with the saved OAI supplier admin account and exposes member endpoints. */
export async function openOaiProvisionClient(
  usernameInput: unknown,
  passwordInput: unknown,
  fetcher: typeof fetch = fetch,
): Promise<OaiProvisionClient> {
  const { username, password } = readCredentials(usernameInput, passwordInput);
  try {
    const { token, userId } = await loginSession(username, password, fetcher);
    if (!userId) throw new OaiError("invalidResponse");
    const headers = { accept: "application/json", authorization: `Bearer ${token}` };
    return {
      async listMembers() {
        const { members } = await fetchMembers(token, fetcher);
        return { usernames: members.map(member => member.username) };
      },
      async createMember(input: OaiProvisionMemberInput) {
        const valid = validProvisionInput(input);
        const response = await request(`${BASE_URL}/api/suppliers/members`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            username: valid.username,
            password: valid.password,
            display_name: valid.displayName,
            principal_name: "",
            parent_id: userId,
            enabled_key_types: ["oaix"],
          }),
        }, fetcher);
        if (response.status === 401 || response.status === 403) throw new OaiError("forbidden");
        if (response.status === 409) throw new OaiError("conflict");
        if (response.status === 429) throw new OaiError("rateLimited");
        if (response.status === 400 || response.status === 422) {
          if (await isDuplicateResponse(response)) throw new OaiError("conflict");
          throw new OaiError("rejected");
        }
        if (response.status !== 200 && response.status !== 201) throw new OaiError("upstream");
        const body = await readJson(response);
        const created = isObject(body) && isObject(body.member) ? body.member : body;
        if (!isObject(created) || typeof created.username !== "string" || typeof created.status !== "string") {
          throw new OaiError("invalidResponse");
        }
        const createdName = readText(created.username, 128);
        if (createdName.toLowerCase() !== valid.username.toLowerCase()) throw new OaiError("invalidResponse");
        return { username: createdName };
      },
    };
  } catch (error) {
    if (error instanceof OaiError) throw error;
    throw new OaiError("unavailable");
  }
}

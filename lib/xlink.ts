import "server-only";

import { knifeUnitsToFour, remainingKnifeUsd } from "./knife-usd";
import { solveYesCaptchaTurnstile, YesCaptchaError } from "./yescaptcha";
import { YesCaptchaConfigError, type YesCaptchaConfig } from "./yescaptcha-config";
import { getYesCaptchaConfig } from "./yescaptcha-settings";

export type XlinkErrorCode =
  | "invalidUsername"
  | "invalidPassword"
  | "auth"
  | "session"
  | "unavailable"
  | "timeout"
  | "network"
  | "upstream"
  | "invalidResponse"
  | "conflict"
  | "forbidden"
  | "rejected"
  | "rateLimited"
  | "captchaRequired"
  | "captcha_not_configured"
  | `captcha_${"config" | "balance" | "proxy" | "challenge" | "timeout" | "unavailable" | "invalidResponse"}`;

export class XlinkError extends Error {
  constructor(readonly code: XlinkErrorCode) {
    // Never include upstream bodies, credentials or session cookies in an error.
    super("Xlink query failed");
    this.name = "XlinkError";
  }
}

export type XlinkMember = {
  username: string;
  displayName: string;
  role: string;
  enabled: boolean;
  maxChildren: number;
  activeAccounts: number;
  totalAccounts: number;
  selfUsd: string;
  subtreeUsd: string;
  createdAt: string;
};

export type XlinkWithdrawSummary = {
  totalUsageUsd: string;
  settledUsageUsd: string;
  pendingUsageUsd: string;
  availableUsageUsd: string;
  availablePayoutUsd: string;
  minWithdrawUsd: string;
  withdrawEnabled: boolean;
  hasPendingOrder: boolean;
  customerRate: string;
  fxRate: string;
};

export type XlinkSummary = {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  memberCount: number;
  activeCount: number;
  members: XlinkMember[];
  withdraw: XlinkWithdrawSummary | null;
  fetchedAt: string;
};

export type XlinkAccountReading = {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  fetchedAt: string;
};

const BASE_URL = "https://paofu.run";
const TIMEOUT_MS = 20_000;
const MAX_MEMBERS = 10_000;
const COOKIE_NAME = "xlink_relay_sid";
const unitScale = 18;
const maxAbsoluteUnits = 10n ** 33n;
// Public Turnstile site key used by the paofu.run sign-in page.
const DEFAULT_TURNSTILE_SITE_KEY = "0x4AAAAAAADnPIDROrmt1Wwj";

function turnstileSiteKey(): string {
  const raw = process.env.XLINK_TURNSTILE_SITE_KEY?.trim();
  return raw && /^[\x21-\x7e]{1,256}$/.test(raw) ? raw : DEFAULT_TURNSTILE_SITE_KEY;
}

function baseUrl(): string {
  const raw = process.env.XLINK_BASE_URL?.trim();
  if (raw && /^https:\/\/[^\s\p{Cc}]+$/u.test(raw)) return raw.replace(/\/+$/, "");
  return BASE_URL;
}

function readCredentials(username: unknown, password: unknown) {
  if (typeof username !== "string") throw new XlinkError("invalidUsername");
  const normalized = username.trim();
  if (!normalized || normalized.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    throw new XlinkError("invalidUsername");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new XlinkError("invalidPassword");
  }
  return { username: normalized, password };
}

function exactUnits(raw: unknown): bigint {
  let text: string;
  if (typeof raw === "string") text = raw.trim();
  else if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) text = String(raw);
  else if (raw === undefined || raw === null) return 0n;
  else throw new XlinkError("invalidResponse");
  if (!/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text) || text.length > 64) throw new XlinkError("invalidResponse");
  const [mantissa, exponentText] = text.toLowerCase().split("e");
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 30) throw new XlinkError("invalidResponse");
  const [whole, fraction = ""] = mantissa.split(".");
  if (whole.length + fraction.length > 36) throw new XlinkError("invalidResponse");
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return 0n;
  const scaledExponent = exponent - fraction.length + unitScale;
  let units: bigint;
  if (scaledExponent >= 0) {
    if (scaledExponent > 36) throw new XlinkError("invalidResponse");
    units = BigInt(digits) * 10n ** BigInt(scaledExponent);
  } else {
    const dropped = -scaledExponent;
    if (dropped >= digits.length) return 0n;
    units = BigInt(digits.slice(0, -dropped));
  }
  if (units > maxAbsoluteUnits) throw new XlinkError("invalidResponse");
  return units;
}

function toFour(raw: unknown): string {
  return knifeUnitsToFour(exactUnits(raw));
}

function readRate(raw: unknown): string {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 1_000_000) {
    if (typeof raw === "string" && /^\d{1,7}(?:\.\d{1,8})?$/.test(raw.trim())) return raw.trim();
    throw new XlinkError("invalidResponse");
  }
  return String(raw);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function readText(value: unknown, max = 256): string {
  if (typeof value !== "string" || value.length > max || /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value)) {
    throw new XlinkError("invalidResponse");
  }
  return value;
}

function optionalText(value: unknown, max = 256): string {
  if (value === undefined || value === null) return "";
  return readText(value, max);
}

function safeCount(value: unknown, max = 10_000_000): number {
  if (value === undefined || value === null) return 0;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new XlinkError("invalidResponse");
  }
  return value;
}

async function request(url: string, init: RequestInit, fetcher: typeof fetch = fetch): Promise<Response> {
  try {
    return await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store", redirect: "manual" });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new XlinkError("timeout");
    }
    throw new XlinkError("network");
  }
}

async function readJson(response: Response): Promise<unknown> {
  try { return await response.json(); } catch { throw new XlinkError("invalidResponse"); }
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
        if (!value || value.length > 4096 || /[\s\p{Cc}]/u.test(value)) throw new XlinkError("invalidResponse");
        return `${COOKIE_NAME}=${value}`;
      }
    }
  }
  throw new XlinkError("invalidResponse");
}

async function captchaToken(
  captcha: YesCaptchaConfig | null | undefined,
  fetcher: typeof fetch,
): Promise<string> {
  let config: YesCaptchaConfig | null = null;
  if (captcha !== undefined) config = captcha;
  else {
    try { config = await getYesCaptchaConfig(); } catch (error) {
      if (error instanceof YesCaptchaConfigError) config = null;
      else config = null;
    }
  }
  if (!config) throw new XlinkError("captcha_not_configured");
  try {
    return await solveYesCaptchaTurnstile(config, {
      websiteURL: `${baseUrl()}/`,
      websiteKey: turnstileSiteKey(),
    }, { fetcher });
  } catch (error) {
    if (error instanceof YesCaptchaError) throw new XlinkError(`captcha_${error.reason}`);
    if (error instanceof YesCaptchaConfigError) throw new XlinkError("captcha_config");
    throw new XlinkError("captcha_unavailable");
  }
}

const XLINK_DEFAULT_CUSTOMER_RATE = 1.8;

type Session = { cookie: string; username: string };

async function loginSession(
  username: string,
  password: string,
  fetcher: typeof fetch = fetch,
  captcha?: YesCaptchaConfig | null,
): Promise<Session> {
  let token = "";
  let captchaError: XlinkError | null = null;
  try { token = await captchaToken(captcha, fetcher); } catch (error) {
    if (error instanceof XlinkError) captchaError = error;
    else throw error;
  }
  const response = await request(`${baseUrl()}/api/admin-login`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ username, password, turnstile_token: token }),
  }, fetcher);
  if (response.status === 401 || response.status === 403 || response.status === 400 || response.status === 422) {
    let text = "";
    try { text = (await response.clone().text()).slice(0, 2048); } catch { /* ignore */ }
    if (/turnstile|captcha|验证|人机/i.test(text)) throw captchaError ?? new XlinkError("captchaRequired");
    if (captchaError && captchaError.code !== "captcha_not_configured") throw captchaError;
    if (response.status === 401 || response.status === 403) throw new XlinkError("auth");
    throw new XlinkError("rejected");
  }
  if (response.status === 429) throw new XlinkError("rateLimited");
  if (!response.ok) throw new XlinkError("upstream");
  const body = await readJson(response);
  if (!isObject(body) || body.ok !== true) {
    const detail = JSON.stringify(body).slice(0, 2048);
    if (/turnstile|captcha|验证|人机/i.test(detail)) throw captchaError ?? new XlinkError("captchaRequired");
    if (captchaError && captchaError.code !== "captcha_not_configured") throw captchaError;
    throw new XlinkError("auth");
  }
  return { cookie: sessionCookie(response), username };
}

async function getJson(session: Session, path: string, fetcher: typeof fetch): Promise<unknown> {
  const response = await request(`${baseUrl()}${path}`, {
    headers: { accept: "application/json", cookie: session.cookie },
  }, fetcher);
  if (response.status === 401 || response.status === 403) throw new XlinkError("session");
  if (response.status === 429) throw new XlinkError("rateLimited");
  if (!response.ok) throw new XlinkError("upstream");
  return await readJson(response);
}

function parseMember(raw: unknown): XlinkMember {
  if (!isObject(raw)) throw new XlinkError("invalidResponse");
  const username = readText(raw.username, 128).trim();
  if (!username) throw new XlinkError("invalidResponse");
  return {
    username,
    displayName: optionalText(raw.display_name, 128),
    role: typeof raw.role === "string" && /^[A-Za-z_]{1,32}$/.test(raw.role) ? raw.role : "",
    enabled: raw.enabled === true,
    maxChildren: safeCount(raw.max_children),
    activeAccounts: safeCount(raw.active_accounts),
    totalAccounts: safeCount(raw.total_accounts),
    selfUsd: toFour(raw.self_amount),
    subtreeUsd: toFour(raw.subtree_amount),
    createdAt: typeof raw.created_at === "string" && raw.created_at.length <= 64 ? raw.created_at : "",
  };
}

function collectChildren(raw: unknown, out: XlinkMember[], seen: Set<string>): void {
  if (raw === null || raw === undefined) return;
  if (!Array.isArray(raw) || raw.length > MAX_MEMBERS) throw new XlinkError("invalidResponse");
  for (const item of raw) {
    const member = parseMember(item);
    const key = member.username.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(member);
    if (out.length > MAX_MEMBERS) throw new XlinkError("invalidResponse");
    if (isObject(item)) collectChildren(item.children, out, seen);
  }
}

type XlinkChildren = { members: XlinkMember[]; topLevel: XlinkMember[] };

async function fetchChildren(session: Session, fetcher: typeof fetch): Promise<XlinkChildren> {
  let body: unknown;
  try {
    // The upstream only supports fixed windows such as today / 7d / 30d.
    body = await getJson(session, "/api/relay-hierarchy/overview?window=30d", fetcher);
  } catch (error) {
    if (!(error instanceof XlinkError) || error.code !== "upstream") throw error;
    body = await getJson(session, "/api/relay-hierarchy/overview", fetcher);
  }
  if (!isObject(body)) throw new XlinkError("invalidResponse");
  const members: XlinkMember[] = [];
  collectChildren(body.children, members, new Set());
  const topLevel: XlinkMember[] = [];
  if (body.children !== null && body.children !== undefined) {
    if (!Array.isArray(body.children) || body.children.length > MAX_MEMBERS) throw new XlinkError("invalidResponse");
    for (const item of body.children) topLevel.push(parseMember(item));
  }
  return { members, topLevel };
}

function parseWithdraw(raw: unknown): XlinkWithdrawSummary | null {
  if (!isObject(raw) || !isObject(raw.summary)) return null;
  const summary = raw.summary;
  try {
    return {
      totalUsageUsd: toFour(summary.total_usage_usd),
      settledUsageUsd: toFour(summary.settled_usage_usd),
      pendingUsageUsd: toFour(summary.pending_usage_usd),
      availableUsageUsd: toFour(summary.available_usage_usd),
      availablePayoutUsd: toFour(summary.available_payout_usd),
      minWithdrawUsd: toFour(summary.min_withdraw_usd),
      withdrawEnabled: summary.withdraw_enabled === true,
      hasPendingOrder: summary.has_pending_order === true,
      customerRate: readRate(summary.customer_rate),
      fxRate: readRate(summary.fx_rate),
    };
  } catch {
    return null;
  }
}

async function fetchWithdraw(session: Session, fetcher: typeof fetch): Promise<XlinkWithdrawSummary | null> {
  try {
    const body = await getJson(session, "/api/relay-withdraw/overview", fetcher);
    return parseWithdraw(body);
  } catch (error) {
    if (error instanceof XlinkError && (error.code === "auth" || error.code === "rateLimited")) throw error;
    return null;
  }
}

function sumUsd(values: readonly string[]): string {
  let units = 0n;
  for (const value of values) units += exactUnits(value);
  return knifeUnitsToFour(units);
}

/** Logs in with an Xlink supplier account and reads its child accounts and withdrawal summary. */
export async function readXlinkSummary(
  usernameInput: unknown,
  passwordInput: unknown,
  fetcher: typeof fetch = fetch,
  captcha?: YesCaptchaConfig | null,
): Promise<XlinkSummary> {
  const { username, password } = readCredentials(usernameInput, passwordInput);
  const session = await loginSession(username, password, fetcher, captcha);
  const [children, withdraw] = await Promise.all([
    fetchChildren(session, fetcher),
    fetchWithdraw(session, fetcher),
  ]);
  const members = children.members;
  // Only top-level subtree amounts are summed; nested descendants are already included in their parent's subtree.
  const totalUsd = withdraw?.totalUsageUsd ?? sumUsd(children.topLevel.map(member => member.subtreeUsd));
  const settledUsd = withdraw?.settledUsageUsd ?? "0.0000";
  const unsettledUsd = remainingKnifeUsd(totalUsd, settledUsd) ?? "0.0000";
  return {
    username,
    totalUsd,
    settledUsd,
    unsettledUsd,
    entryCount: members.length,
    memberCount: members.length,
    activeCount: members.filter(member => member.enabled).length,
    members,
    withdraw,
    fetchedAt: new Date().toISOString(),
  };
}

/** Reads one Xlink member account for member binding and claim snapshots. */
export async function readXlinkAccount(
  usernameInput: unknown,
  passwordInput: unknown,
  fetcher: typeof fetch = fetch,
  captcha?: YesCaptchaConfig | null,
): Promise<XlinkAccountReading> {
  const { username, password } = readCredentials(usernameInput, passwordInput);
  const session = await loginSession(username, password, fetcher, captcha);
  let totalUsd: string | null = null;
  let settledUsd = "0.0000";
  const withdraw = await fetchWithdraw(session, fetcher);
  if (withdraw) {
    totalUsd = withdraw.totalUsageUsd;
    settledUsd = withdraw.settledUsageUsd;
  } else {
    const body = await getJson(session, "/api/me", fetcher);
    if (!isObject(body) || !isObject(body.user)) throw new XlinkError("invalidResponse");
    totalUsd = toFour(body.user.total_spent);
  }
  const unsettledUsd = remainingKnifeUsd(totalUsd, settledUsd) ?? "0.0000";
  return {
    username,
    totalUsd,
    settledUsd,
    unsettledUsd,
    entryCount: 1,
    fetchedAt: new Date().toISOString(),
  };
}

export interface XlinkProvisionMemberInput {
  username: string;
  password: string;
  displayName?: string;
}

export interface XlinkProvisionClient {
  listMembers(): Promise<{ usernames: string[] }>;
  createMember(input: XlinkProvisionMemberInput): Promise<{ username: string }>;
}

function validProvisionInput(input: XlinkProvisionMemberInput): Required<XlinkProvisionMemberInput> {
  if (typeof input.username !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(input.username)) {
    throw new XlinkError("invalidUsername");
  }
  if (typeof input.password !== "string" || input.password.length < 8 || input.password.length > 128 ||
      /[\p{Cc}]/u.test(input.password)) {
    throw new XlinkError("invalidPassword");
  }
  const displayName = input.displayName === undefined ? input.username : input.displayName;
  if (typeof displayName !== "string" || !displayName || displayName.length > 128 ||
      /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(displayName)) {
    throw new XlinkError("invalidResponse");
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

/** Signs in once with the saved Xlink supplier account and exposes child-account endpoints. */
export async function openXlinkProvisionClient(
  usernameInput: unknown,
  passwordInput: unknown,
  fetcher: typeof fetch = fetch,
  captcha?: YesCaptchaConfig | null,
): Promise<XlinkProvisionClient> {
  const { username, password } = readCredentials(usernameInput, passwordInput);
  try {
    const session = await loginSession(username, password, fetcher, captcha);
    const headers = { accept: "application/json", cookie: session.cookie };
    return {
      async listMembers() {
        const { members } = await fetchChildren(session, fetcher);
        return { usernames: members.map(member => member.username) };
      },
      async createMember(input: XlinkProvisionMemberInput) {
        const valid = validProvisionInput(input);
        const response = await request(`${baseUrl()}/api/relay-hierarchy/children`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            username: valid.username,
            name: valid.displayName,
            password: valid.password,
            role: "agent",
            max_children: 0,
            custom_customer_rate: XLINK_DEFAULT_CUSTOMER_RATE,
            note: "",
          }),
        }, fetcher);
        if (response.status === 401 || response.status === 403) throw new XlinkError("forbidden");
        if (response.status === 409) throw new XlinkError("conflict");
        if (response.status === 429) throw new XlinkError("rateLimited");
        if (response.status === 400 || response.status === 422) {
          if (await isDuplicateResponse(response)) throw new XlinkError("conflict");
          throw new XlinkError("rejected");
        }
        if (response.status !== 200 && response.status !== 201) throw new XlinkError("upstream");
        const body = await readJson(response);
        if (!isObject(body) || body.ok === false) throw new XlinkError("rejected");
        const created = isObject(body.node) ? body.node : body;
        if (!isObject(created) || typeof created.username !== "string") {
          throw new XlinkError("invalidResponse");
        }
        const createdName = readText(created.username, 128).trim();
        if (createdName.toLowerCase() !== valid.username.toLowerCase()) throw new XlinkError("invalidResponse");
        return { username: createdName };
      },
    };
  } catch (error) {
    if (error instanceof XlinkError) throw error;
    throw new XlinkError("unavailable");
  }
}

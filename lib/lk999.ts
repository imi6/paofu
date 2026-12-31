import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { addKnifeUsd, knifeUnitsToFour, remainingKnifeUsd } from "./knife-usd";
import { solveYesCaptchaTurnstile, YesCaptchaError } from "./yescaptcha";
import { YesCaptchaConfigError, type YesCaptchaConfig } from "./yescaptcha-config";
import { getYesCaptchaConfig } from "./yescaptcha-settings";

export type Lk999ErrorCode =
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

export class Lk999Error extends Error {
  constructor(readonly code: Lk999ErrorCode) {
    // Never include upstream bodies, credentials or tokens in an error.
    super("lk999 query failed");
    this.name = "Lk999Error";
  }
}

export type Lk999Member = {
  username: string;
  enabled: boolean;
  locked: boolean;
  status: number;
  balanceUsd: string;
  totalUsd: string;
  weekUsd: string;
  accountTotal: number;
  accountOnline: number;
  accountRows: number;
  createdAt: string;
  lastLoginAt: string;
};

export type Lk999WithdrawSummary = {
  balanceUsd: string;
  openSettlements: number;
};

export type Lk999Summary = {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  memberCount: number;
  activeCount: number;
  members: Lk999Member[];
  withdraw: Lk999WithdrawSummary | null;
  fetchedAt: string;
};

export type Lk999AccountReading = {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  balanceUsd?: string;
  openSettlements?: number;
  fetchedAt: string;
};

const BASE_URL = "https://token.lk999.ai";
const TIMEOUT_MS = 20_000;
const MAX_MEMBERS = 10_000;
const MAX_RESPONSE_CHARS = 16 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const unitScale = 18;
const maxAbsoluteUnits = 10n ** 33n;
// The lk999 web client encrypts /api/v1 request/response payloads with this
// static transport key embedded in its public JS bundle (not a user credential).
const TRANSPORT_KEY = Buffer.from(
  "fafab89281b9d486d29ecd1e77dfb870399c80853d12ff7b93e9320764bf7326",
  "hex",
);
// Public Turnstile site key used by the token.lk999.ai sign-in page.
const DEFAULT_TURNSTILE_SITE_KEY = "0x4AAAAAAG_kzCsIYVC6InP0";
const DEFAULT_PASSWORD_MIN = 8;

function turnstileSiteKey(candidate?: string): string {
  if (candidate && /^0x[0-9A-Za-z_-]{1,128}$/.test(candidate)) return candidate;
  const raw = process.env.LK999_TURNSTILE_SITE_KEY?.trim();
  return raw && /^[\x21-\x7e]{1,256}$/.test(raw) ? raw : DEFAULT_TURNSTILE_SITE_KEY;
}

function baseUrl(): string {
  const raw = process.env.LK999_BASE_URL?.trim();
  if (raw && /^https:\/\/[^\s\p{Cc}]+$/u.test(raw)) return raw.replace(/\/+$/, "");
  return BASE_URL;
}

function readCredentials(username: unknown, password: unknown) {
  if (typeof username !== "string") throw new Lk999Error("invalidUsername");
  const normalized = username.trim();
  if (!normalized || normalized.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    throw new Lk999Error("invalidUsername");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new Lk999Error("invalidPassword");
  }
  return { username: normalized, password };
}

function exactUnits(raw: unknown): bigint {
  let text: string;
  if (typeof raw === "string") text = raw.trim();
  else if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) text = String(raw);
  else if (raw === undefined || raw === null) return 0n;
  else throw new Lk999Error("invalidResponse");
  if (!/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text) || text.length > 64) throw new Lk999Error("invalidResponse");
  const [mantissa, exponentText] = text.toLowerCase().split("e");
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 30) throw new Lk999Error("invalidResponse");
  const [whole, fraction = ""] = mantissa.split(".");
  if (whole.length + fraction.length > 36) throw new Lk999Error("invalidResponse");
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return 0n;
  const scaledExponent = exponent - fraction.length + unitScale;
  let units: bigint;
  if (scaledExponent >= 0) {
    if (scaledExponent > 36) throw new Lk999Error("invalidResponse");
    units = BigInt(digits) * 10n ** BigInt(scaledExponent);
  } else {
    const dropped = -scaledExponent;
    if (dropped >= digits.length) return 0n;
    units = BigInt(digits.slice(0, -dropped));
  }
  if (units > maxAbsoluteUnits) throw new Lk999Error("invalidResponse");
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
    throw new Lk999Error("invalidResponse");
  }
  return value;
}

function optionalText(value: unknown, max = 256): string {
  if (value === undefined || value === null) return "";
  return readText(value, max);
}

function safeCount(value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 10_000_000) {
    throw new Lk999Error("invalidResponse");
  }
  return value;
}

function encryptRequest(method: string, pathname: string, payload: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", TRANSPORT_KEY, iv);
  cipher.setAAD(Buffer.from(`REQ ${method} ${pathname}`));
  const plain = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  return Buffer.concat([iv, encrypted]).toString("base64url");
}

function decryptResponse(method: string, pathname: string, text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_RESPONSE_CHARS || !/^[A-Za-z0-9_-]+$/.test(trimmed)) {
    throw new Lk999Error("invalidResponse");
  }
  const buf = Buffer.from(trimmed, "base64url");
  if (buf.length < 12 + 16 + 1) throw new Lk999Error("invalidResponse");
  try {
    const iv = buf.subarray(0, 12);
    const data = buf.subarray(12);
    const decipher = createDecipheriv("aes-256-gcm", TRANSPORT_KEY, iv);
    decipher.setAAD(Buffer.from(`RES ${method} ${pathname}`));
    decipher.setAuthTag(data.subarray(data.length - 16));
    let out = Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]);
    const flag = out[0];
    if (flag === 1) out = gunzipSync(out.subarray(1), { maxOutputLength: MAX_RESPONSE_BYTES });
    else if (flag === 0) out = out.subarray(1);
    else throw new Error("unknown flag");
    return JSON.parse(out.toString("utf8"));
  } catch (error) {
    if (error instanceof Lk999Error) throw error;
    throw new Lk999Error("invalidResponse");
  }
}

async function send(
  url: string,
  init: RequestInit,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  try {
    return await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store", redirect: "manual" });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new Lk999Error("timeout");
    }
    throw new Lk999Error("network");
  }
}

async function readTextBody(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (text.length > MAX_RESPONSE_CHARS) throw new Lk999Error("invalidResponse");
    return text;
  } catch (error) {
    if (error instanceof Lk999Error) throw error;
    throw new Lk999Error("invalidResponse");
  }
}

type Envelope = { code: number; message: string; data: unknown };

function readEnvelope(raw: unknown): Envelope {
  if (!isObject(raw) || typeof raw.code !== "number" || !Number.isFinite(raw.code)) {
    throw new Lk999Error("invalidResponse");
  }
  return {
    code: raw.code,
    message: typeof raw.message === "string" ? raw.message.slice(0, 512) : "",
    data: raw.data,
  };
}

function messageLooksCaptcha(message: string): boolean {
  return /turnstile|captcha|验证|人机/i.test(message);
}

function messageLooksDuplicate(message: string): boolean {
  return /已存在|重复|已被占用|exists|already|duplicate|taken/i.test(message);
}

function messageLooksForbidden(message: string): boolean {
  return /权限|无权|禁止|forbidden|permission|denied/i.test(message);
}

function messageLooksRateLimited(message: string): boolean {
  return /频繁|too many|rate limit|限流/i.test(message);
}

function mapEnvelopeError(envelope: Envelope, fallback: Lk999ErrorCode): Lk999Error {
  if (messageLooksCaptcha(envelope.message)) return new Lk999Error("captchaRequired");
  if (messageLooksForbidden(envelope.message)) return new Lk999Error("forbidden");
  if (messageLooksRateLimited(envelope.message)) return new Lk999Error("rateLimited");
  if (messageLooksDuplicate(envelope.message)) return new Lk999Error("conflict");
  return new Lk999Error(fallback);
}

type Session = { token: string; username: string };

async function captchaToken(
  captcha: YesCaptchaConfig | null | undefined,
  siteKey: string,
  fetcher: typeof fetch,
): Promise<string> {
  let config: YesCaptchaConfig | null = null;
  if (captcha !== undefined) config = captcha;
  else {
    try { config = await getYesCaptchaConfig(); } catch { config = null; }
  }
  if (!config) throw new Lk999Error("captcha_not_configured");
  try {
    return await solveYesCaptchaTurnstile(config, {
      websiteURL: `${baseUrl()}/login`,
      websiteKey: turnstileSiteKey(siteKey),
    }, { fetcher });
  } catch (error) {
    if (error instanceof YesCaptchaError) throw new Lk999Error(`captcha_${error.reason}`);
    if (error instanceof YesCaptchaConfigError) throw new Lk999Error("captcha_config");
    throw new Lk999Error("captcha_unavailable");
  }
}

async function encryptedCall(
  session: Session | null,
  method: "GET" | "POST",
  pathname: string,
  options: { query?: string; body?: unknown },
  fetcher: typeof fetch,
): Promise<{ response: Response; envelope: Envelope | null; text: string }> {
  const query = options.query ?? "";
  let url = `${baseUrl()}${pathname}`;
  let body: string | undefined;
  if (method === "GET") {
    const payload = { t: Date.now(), q: query, z: 1 };
    url += `?_e=${encryptRequest(method, pathname, payload)}`;
  } else {
    const payload = { t: Date.now(), q: query, z: 1, b: options.body ?? {} };
    body = encryptRequest(method, pathname, payload);
  }
  const headers: Record<string, string> = {
    accept: "application/json, text/plain, */*",
    "x-enc": "1",
  };
  if (session) headers.authorization = `Bearer ${session.token}`;
  if (method === "POST") headers["content-type"] = "text/plain";
  const response = await send(url, { method, headers, ...(body !== undefined ? { body } : {}) }, fetcher);
  if (session) {
    const renewed = response.headers.get("x-renewed-token");
    if (renewed && /^[A-Za-z0-9._~+/=-]{1,8192}$/.test(renewed)) session.token = renewed;
  }
  const text = await readTextBody(response).catch(() => "");
  let envelope: Envelope | null = null;
  if (text) {
    try { envelope = readEnvelope(decryptResponse(method, pathname, text)); } catch { envelope = null; }
  }
  return { response, envelope, text };
}

async function loginSession(
  username: string,
  password: string,
  fetcher: typeof fetch = fetch,
  captcha?: YesCaptchaConfig | null,
): Promise<Session> {
  let captchaError: Lk999Error | null = null;
  let siteKey = "";
  let token = "";
  try {
    const probe = await encryptedCall(null, "GET", "/api/v1/auth/captcha", { query: "probe=1" }, fetcher);
    if (probe.response.status === 429) throw new Lk999Error("rateLimited");
    if (!probe.response.ok) throw new Lk999Error("upstream");
    if (!probe.envelope || probe.envelope.code !== 0 || !isObject(probe.envelope.data)) {
      throw new Lk999Error("invalidResponse");
    }
    const data = probe.envelope.data;
    if (typeof data.turnstile === "string") siteKey = data.turnstile;
    if (data.enabled === true) {
      if (data.click === true) throw new Lk999Error("captchaRequired");
      try { token = await captchaToken(captcha, siteKey, fetcher); } catch (error) {
        if (error instanceof Lk999Error) captchaError = error;
        else throw error;
      }
    }
  } catch (error) {
    if (error instanceof Lk999Error && (error.code === "captchaRequired" || error.code === "rateLimited" ||
        error.code === "timeout" || error.code === "network")) throw error;
    // A failed captcha probe still attempts a plain sign-in.
    if (error instanceof Lk999Error && error.code.startsWith("captcha_")) captchaError = error;
  }

  const login = await encryptedCall(null, "POST", "/api/v1/auth/login", {
    body: { login_name: username, password, turnstile_token: token, remember: true },
  }, fetcher);
  const status = login.response.status;
  const message = login.envelope?.message ?? "";
  if (status === 401 || status === 403 || status === 400 || status === 422) {
    if (messageLooksCaptcha(message)) throw captchaError ?? new Lk999Error("captchaRequired");
    if (captchaError && captchaError.code !== "captcha_not_configured") throw captchaError;
    if (status === 401 || status === 403) throw new Lk999Error("auth");
    throw new Lk999Error("rejected");
  }
  if (status === 429) throw new Lk999Error("rateLimited");
  if (!login.response.ok) throw new Lk999Error("upstream");
  if (!login.envelope) throw new Lk999Error("invalidResponse");
  if (login.envelope.code !== 0) {
    if (messageLooksCaptcha(login.envelope.message)) throw captchaError ?? new Lk999Error("captchaRequired");
    if (captchaError && captchaError.code !== "captcha_not_configured") throw captchaError;
    if (login.envelope.code === 401 || login.envelope.code === 403) throw new Lk999Error("auth");
    if (messageLooksRateLimited(login.envelope.message)) throw new Lk999Error("rateLimited");
    throw new Lk999Error("auth");
  }
  const data = login.envelope.data;
  if (!isObject(data)) throw new Lk999Error("invalidResponse");
  const issued = data.token;
  if (typeof issued !== "string" || !issued || issued.length > 8192 || !/^[A-Za-z0-9._~+/=-]+$/.test(issued)) {
    throw new Lk999Error("invalidResponse");
  }
  return { token: issued, username };
}

async function apiData(
  session: Session,
  method: "GET" | "POST",
  pathname: string,
  options: { query?: string; body?: unknown },
  fetcher: typeof fetch,
): Promise<unknown> {
  const result = await encryptedCall(session, method, pathname, options, fetcher);
  const status = result.response.status;
  if (status === 401 || status === 403) throw new Lk999Error("session");
  if (status === 429) throw new Lk999Error("rateLimited");
  if (!result.response.ok) throw new Lk999Error("upstream");
  if (!result.envelope) throw new Lk999Error("invalidResponse");
  if (result.envelope.code !== 0) throw mapEnvelopeError(result.envelope, "upstream");
  return result.envelope.data;
}

function parseMember(raw: unknown): Lk999Member {
  if (!isObject(raw)) throw new Lk999Error("invalidResponse");
  const username = readText(raw.login_name, 128).trim();
  if (!username) throw new Lk999Error("invalidResponse");
  const status = safeCount(raw.status);
  const locked = raw.admin_locked === true;
  return {
    username,
    enabled: status === 1 && !locked,
    locked,
    status,
    balanceUsd: toFour(raw.balance),
    totalUsd: toFour(raw.cost_total_usd),
    weekUsd: toFour(raw.cost_7d_usd),
    accountTotal: safeCount(raw.account_total),
    accountOnline: safeCount(raw.account_online),
    accountRows: safeCount(raw.account_rows),
    createdAt: typeof raw.created_at === "string" && raw.created_at.length <= 64 ? raw.created_at : "",
    lastLoginAt: typeof raw.last_login_at === "string" && raw.last_login_at.length <= 64 ? raw.last_login_at : "",
  };
}

async function fetchMembers(session: Session, fetcher: typeof fetch): Promise<Lk999Member[]> {
  const data = await apiData(session, "GET", "/api/v1/supplier/sub-accounts", {}, fetcher);
  if (!isObject(data)) throw new Lk999Error("invalidResponse");
  if (data.list === undefined || data.list === null) return [];
  if (!Array.isArray(data.list) || data.list.length > MAX_MEMBERS) throw new Lk999Error("invalidResponse");
  return data.list.map(parseMember);
}

function parseWithdrawBalance(raw: unknown): Lk999WithdrawSummary | null {
  if (!isObject(raw)) return null;
  try {
    return {
      balanceUsd: toFour(raw.balance),
      openSettlements: safeCount(raw.open_settlements),
    };
  } catch {
    return null;
  }
}

async function fetchWithdraw(session: Session, fetcher: typeof fetch): Promise<Lk999WithdrawSummary | null> {
  try {
    const data = await apiData(session, "GET", "/api/v1/withdrawals/balance", {}, fetcher);
    return parseWithdrawBalance(data);
  } catch (error) {
    if (error instanceof Lk999Error && (error.code === "session" || error.code === "rateLimited" ||
        error.code === "timeout" || error.code === "network")) throw error;
    return null;
  }
}

function sumUsd(values: readonly string[]): string {
  let total = "0.0000";
  for (const value of values) {
    const next = addKnifeUsd(total, value);
    if (next === null) throw new Lk999Error("invalidResponse");
    total = next;
  }
  return total;
}

/** Logs in with an lk999 supplier account and reads its sub-accounts and withdrawal balance. */
export async function readLk999Summary(
  usernameInput: unknown,
  passwordInput: unknown,
  fetcher: typeof fetch = fetch,
  captcha?: YesCaptchaConfig | null,
): Promise<Lk999Summary> {
  const { username, password } = readCredentials(usernameInput, passwordInput);
  const session = await loginSession(username, password, fetcher, captcha);
  const [members, withdraw] = await Promise.all([
    fetchMembers(session, fetcher),
    fetchWithdraw(session, fetcher),
  ]);
  const totalUsd = sumUsd(members.map(member => member.totalUsd));
  const settledUsd = "0.0000";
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

function shanghaiDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${get("year")}${get("month")}${get("day")}`;
}

function addDays(ymd: string, days: number): string {
  const date = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)) + days));
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

async function readBillChunk(
  session: Session,
  from: string,
  to: string,
  fetcher: typeof fetch,
): Promise<string> {
  const data = await apiData(session, "GET", "/api/v1/supply/bills", { query: `from=${from}&to=${to}` }, fetcher);
  if (!isObject(data) || !isObject(data.totals)) throw new Lk999Error("invalidResponse");
  return toFour(data.totals.cost_usd);
}

/**
 * The bills endpoint accepts at most a 60-day window, so lifetime usage is
 * summed from consecutive 60-day windows starting 2024-01-01.
 */
async function fetchUsageTotalUsd(session: Session, fetcher: typeof fetch): Promise<string> {
  const today = shanghaiDate(new Date());
  let start = "20240101";
  let total = "0.0000";
  const maxWindows = 40;
  for (let index = 0; index < maxWindows && start <= today; index++) {
    const end = addDays(start, 59);
    const to = end > today ? today : end;
    const chunk = await readBillChunk(session, start, to, fetcher);
    const next = addKnifeUsd(total, chunk);
    if (next === null) throw new Lk999Error("invalidResponse");
    total = next;
    start = addDays(to, 1);
  }
  return total;
}

/** Reads one lk999 account's usage and withdrawal balance for member binding and claim snapshots. */
export async function readLk999Account(
  usernameInput: unknown,
  passwordInput: unknown,
  fetcher: typeof fetch = fetch,
  captcha?: YesCaptchaConfig | null,
): Promise<Lk999AccountReading> {
  const { username, password } = readCredentials(usernameInput, passwordInput);
  const session = await loginSession(username, password, fetcher, captcha);
  const withdraw = await fetchWithdraw(session, fetcher).catch(() => null);
  let totalUsd: string;
  try {
    totalUsd = await fetchUsageTotalUsd(session, fetcher);
  } catch (error) {
    if (error instanceof Lk999Error && (error.code === "session" || error.code === "rateLimited" ||
        error.code === "timeout" || error.code === "network")) throw error;
    // Accounts without supply-account bills access (for example a parent
    // supplier login) fall back to the sub-account list.
    const members = await fetchMembers(session, fetcher);
    const normalized = username.toLowerCase();
    const self = members.find(member => member.username.toLowerCase() === normalized);
    totalUsd = self ? self.totalUsd : sumUsd(members.map(member => member.totalUsd));
  }
  const settledUsd = "0.0000";
  const unsettledUsd = remainingKnifeUsd(totalUsd, settledUsd) ?? "0.0000";
  return {
    username,
    totalUsd,
    settledUsd,
    unsettledUsd,
    entryCount: 1,
    ...(withdraw ? { balanceUsd: withdraw.balanceUsd, openSettlements: withdraw.openSettlements } : {}),
    fetchedAt: new Date().toISOString(),
  };
}

export interface Lk999ProvisionMemberInput {
  username: string;
  password: string;
  displayName?: string;
}

export interface Lk999ProvisionClient {
  listMembers(): Promise<{ usernames: string[] }>;
  createMember(input: Lk999ProvisionMemberInput): Promise<{ username: string }>;
}

function validProvisionInput(input: Lk999ProvisionMemberInput): Required<Lk999ProvisionMemberInput> {
  if (typeof input.username !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(input.username)) {
    throw new Lk999Error("invalidUsername");
  }
  if (typeof input.password !== "string" || input.password.length < DEFAULT_PASSWORD_MIN || input.password.length > 128 ||
      /[\p{Cc}]/u.test(input.password)) {
    throw new Lk999Error("invalidPassword");
  }
  const displayName = input.displayName === undefined ? input.username : input.displayName;
  if (typeof displayName !== "string" || !displayName || displayName.length > 128 ||
      /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(displayName)) {
    throw new Lk999Error("invalidResponse");
  }
  return { username: input.username, password: input.password, displayName };
}

/** Signs in once with the saved lk999 supplier account and exposes sub-account endpoints. */
export async function openLk999ProvisionClient(
  usernameInput: unknown,
  passwordInput: unknown,
  fetcher: typeof fetch = fetch,
  captcha?: YesCaptchaConfig | null,
): Promise<Lk999ProvisionClient> {
  const { username, password } = readCredentials(usernameInput, passwordInput);
  try {
    const session = await loginSession(username, password, fetcher, captcha);
    return {
      async listMembers() {
        const members = await fetchMembers(session, fetcher);
        return { usernames: members.map(member => member.username) };
      },
      async createMember(input: Lk999ProvisionMemberInput) {
        const valid = validProvisionInput(input);
        const result = await encryptedCall(session, "POST", "/api/v1/supplier/sub-accounts", {
          body: {
            login_name: valid.username,
            password: valid.password,
            contact: "",
            remark: "",
            no_discount: true,
          },
        }, fetcher);
        const status = result.response.status;
        if (status === 401 || status === 403) throw new Lk999Error("forbidden");
        if (status === 409) throw new Lk999Error("conflict");
        if (status === 429) throw new Lk999Error("rateLimited");
        if (status === 400 || status === 422) {
          if (messageLooksDuplicate(result.envelope?.message ?? "")) throw new Lk999Error("conflict");
          throw new Lk999Error("rejected");
        }
        if (!result.response.ok) throw new Lk999Error("upstream");
        if (!result.envelope) throw new Lk999Error("invalidResponse");
        if (result.envelope.code !== 0) {
          if (messageLooksDuplicate(result.envelope.message)) throw new Lk999Error("conflict");
          if (messageLooksForbidden(result.envelope.message)) throw new Lk999Error("forbidden");
          if (messageLooksRateLimited(result.envelope.message)) throw new Lk999Error("rateLimited");
          throw new Lk999Error("rejected");
        }
        const created = result.envelope.data;
        if (!isObject(created) || typeof created.login_name !== "string") {
          throw new Lk999Error("invalidResponse");
        }
        const createdName = readText(created.login_name, 128).trim();
        if (createdName.toLowerCase() !== valid.username.toLowerCase()) throw new Lk999Error("invalidResponse");
        return { username: createdName };
      },
    };
  } catch (error) {
    if (error instanceof Lk999Error) throw error;
    throw new Lk999Error("unavailable");
  }
}

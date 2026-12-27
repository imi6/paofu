import "server-only";
import { knifeUnitsToFour } from "./knife-usd";
import { BykeyTransportError, runBykeyCreateMemberTransport, runBykeyListMembersTransport, runBykeyTransport, runBykeyUsageTransport, type BykeyTransportFailure, type BykeyTransportResult, type BykeyUsageTransportResult } from "./bykey-transport";
import { solveYesCaptchaCloudflare, YesCaptchaError, type CloudflareClearance } from "./yescaptcha";
import { YesCaptchaConfigError, type YesCaptchaConfig } from "./yescaptcha-config";

export type BykeyErrorCode =
  | "invalidUsername"
  | "invalidPassword"
  | "captcha_not_configured"
  | `captcha_${"config" | "balance" | "proxy" | "challenge" | "timeout" | "unavailable" | "invalidResponse"}`
  | "auth"
  | "challenge"
  | "unavailable"
  | "rateLimit"
  | "captchaRequired"
  | "proxy"
  | "timeout"
  | "network"
  | "session"
  | "upstream"
  | "invalidResponse"
  | "transportMissing"
  | "invalidBillShape"
  | "conflict"
  | "forbidden"
  | "rejected";

export class BykeyError extends Error {
  constructor(readonly code: BykeyErrorCode) {
    super("Liangxu query failed");
    this.name = "BykeyError";
  }
}

export interface BykeyKnifeSummary {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  products: string[];
  fetchedAt: string;
}

const unitScale = 18;
const maxAbsoluteUnits = 10n ** 33n;
const pendingStatuses = new Set([
  "pending", "unsettled", "unpaid", "processing", "open", "accrued", "confirmed", "approved",
  "待结算", "未结算", "待核算", "待入账", "待确认", "已确认",
]);
const settledStatuses = new Set([
  "settled", "paid", "paid_out", "completed", "done", "closed", "withdrawn", "payout",
  "已结算", "已结清", "已支付", "已打款", "已付",
]);
const cancelledStatuses = new Set([
  "cancelled", "canceled", "void", "rejected", "failed", "expired", "reversed",
  "已取消", "已作废", "已拒绝", "已失效", "已冲销",
]);
const pendingKeys = ["unsettledUsd", "pendingUsd", "pendingAmountUsd", "unsettledKnifeUsd", "pending_knife_usd"];
const settledKeys = ["settledUsd", "paidUsd", "settledAmountUsd", "settledKnifeUsd", "settled_knife_usd"];
const totalKeys = [
  "totalUsd", "amountUsd", "amount_usd", "usageUsd", "knifeUsd", "knife_usd",
  "settlementUsd", "settleUsd", "usd", "amount",
];
const statusKeys = ["status", "state", "settleStatus", "settlementStatus", "billStatus"];
const paidTimestampKeys = ["settledAt", "paidAt", "paymentAt", "settlementTime"];

function transportErrorCode(code: BykeyTransportFailure): BykeyErrorCode {
  switch (code) {
    case "auth": return "auth";
    case "challenge": return "challenge";
    case "transport_missing": return "transportMissing";
    case "invalid": return "invalidResponse";
    case "captcha_required": return "captchaRequired";
    case "rate_limit": return "rateLimit";
    case "proxy": return "proxy";
    case "timeout": return "timeout";
    case "network": return "network";
    case "session": return "session";
    case "upstream": return "upstream";
    case "conflict": return "conflict";
    case "forbidden": return "forbidden";
    case "rejected": return "rejected";
    default: return "unavailable";
  }
}

function invalidResponse(): never {
  throw new BykeyError("invalidResponse");
}

function invalidBillShape(): never {
  throw new BykeyError("invalidBillShape");
}

function readCredentials(username: unknown, password: unknown) {
  if (typeof username !== "string") throw new BykeyError("invalidUsername");
  const normalized = username.trim();
  if (!normalized || normalized.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    throw new BykeyError("invalidUsername");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new BykeyError("invalidPassword");
  }
  return { username: normalized, password };
}

function exactUnits(raw: unknown): bigint {
  let text: string;
  if (typeof raw === "string") text = raw;
  else if (typeof raw === "number" && Number.isFinite(raw)) text = String(raw);
  else return invalidBillShape();
  if (text.length === 0 || text.length > 64 || !/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text)) invalidBillShape();
  const [mantissa, exponentText] = text.toLowerCase().split("e");
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 30) invalidBillShape();
  const negative = mantissa.startsWith("-");
  const unsigned = negative ? mantissa.slice(1) : mantissa;
  const [whole, fraction = ""] = unsigned.split(".");
  if (whole.length + fraction.length > 36) invalidBillShape();
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return 0n;
  const scaledExponent = exponent - fraction.length + unitScale;
  let units: bigint;
  if (scaledExponent >= 0) {
    if (scaledExponent > 36) invalidBillShape();
    units = BigInt(digits) * 10n ** BigInt(scaledExponent);
  } else {
    const dropped = -scaledExponent;
    if (dropped >= digits.length || !/^0+$/.test(digits.slice(-dropped))) invalidBillShape();
    units = BigInt(digits.slice(0, -dropped));
  }
  if (units > maxAbsoluteUnits) invalidBillShape();
  return negative ? -units : units;
}

function pick(item: Record<string, unknown>, keys: string[]): { key: string; value: unknown } | null {
  for (const key of keys) {
    if (Object.hasOwn(item, key) && item[key] !== undefined && item[key] !== null) return { key, value: item[key] };
  }
  return null;
}

function readStatus(item: Record<string, unknown>): string {
  const raw = pick(item, statusKeys);
  if (!raw) return "";
  if (typeof raw.value !== "string") invalidBillShape();
  return raw.value.trim().toLowerCase();
}

function billAmounts(item: Record<string, unknown>): { total: bigint; settled: bigint; pending: bigint } | null {
  const status = readStatus(item);
  if (cancelledStatuses.has(status)) return null;
  const paidAt = pick(item, paidTimestampKeys);
  if (paidAt && typeof paidAt.value !== "string") invalidBillShape();
  const pendingRaw = pick(item, pendingKeys);
  const settledRaw = pick(item, settledKeys);
  const totalRaw = pick(item, totalKeys);
  const total = totalRaw ? exactUnits(totalRaw.value) : null;
  if (totalRaw?.key === "amount" && total !== null) {
    const currency = pick(item, ["currency", "coin", "asset"]);
    if (currency && (typeof currency.value !== "string" || !/^(?:usd|usdt)$/i.test(currency.value.trim()))) invalidBillShape();
  }
  const pending = pendingRaw ? exactUnits(pendingRaw.value) : null;
  const settled = settledRaw ? exactUnits(settledRaw.value) : null;

  if (pending !== null) {
    if (pending < 0n) invalidBillShape();
    if (settledStatuses.has(status) && pending !== 0n) invalidBillShape();
    if (total !== null) {
      if (total < 0n || pending > total) invalidBillShape();
      if (settled !== null) {
        if (settled < 0n || settled > total) invalidBillShape();
        if (pendingStatuses.has(status) && settled !== 0n) invalidBillShape();
        return { total, settled, pending };
      }
      return { total, settled: total - pending, pending };
    }
    if (settled !== null) {
      if (settled < 0n) invalidBillShape();
      if (pendingStatuses.has(status) && settled !== 0n) invalidBillShape();
      return { total: settled + pending, settled, pending };
    }
    return { total: pending, settled: 0n, pending };
  }

  if (total === null) invalidBillShape();
  if (total < 0n) invalidBillShape();
  if (settled !== null) {
    if (settled < 0n || settled > total) invalidBillShape();
    if (pendingStatuses.has(status) && settled !== 0n) invalidBillShape();
    if (settledStatuses.has(status) && settled !== total) invalidBillShape();
    return { total, settled, pending: total - settled };
  }
  if (pendingStatuses.has(status)) return { total, settled: 0n, pending: total };
  if (settledStatuses.has(status)) return { total, settled: total, pending: 0n };
  if (status) invalidBillShape();
  if (paidAt && typeof paidAt.value === "string" && paidAt.value.trim()) return { total, settled: total, pending: 0n };
  if (!paidAt) return { total, settled: 0n, pending: total };
  invalidBillShape();
}

export function summarizeBykeyBills(payload: BykeyTransportResult): Omit<BykeyKnifeSummary, "username" | "fetchedAt"> {
  if (!payload || !Array.isArray(payload.products) || !payload.bills || typeof payload.bills !== "object") invalidResponse();
  let total = 0n;
  let settled = 0n;
  let pending = 0n;
  let entryCount = 0;
  for (const product of payload.products) {
    if (typeof product !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(product) || !Array.isArray(payload.bills[product])) invalidResponse();
    for (const raw of payload.bills[product]) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) invalidResponse();
      const item = raw as Record<string, unknown>;
      if (Object.hasOwn(item, "is_subtree_detail") && item.is_subtree_detail !== null && item.is_subtree_detail !== undefined) {
        if (typeof item.is_subtree_detail !== "boolean") invalidBillShape();
        if (item.is_subtree_detail) continue;
      }
      const amounts = billAmounts(item);
      if (!amounts) continue;
      total += amounts.total;
      settled += amounts.settled;
      pending += amounts.pending;
      entryCount++;
    }
  }
  return {
    totalUsd: knifeUnitsToFour(total),
    settledUsd: knifeUnitsToFour(settled),
    unsettledUsd: knifeUnitsToFour(pending > 0n ? pending : 0n),
    entryCount,
    products: [...payload.products],
  };
}

export const BYKEY_USAGE_PRODUCT = "antigravity";
export const BYKEY_USAGE_RANGE_DAYS = 30;
// A sticky proxy session can rotate its exit IP while YesCaptcha is solving; cf_clearance is
// bound to the solver's exit IP, so a replay that still gets challenged is solved once more.
const MAX_CLEARANCE_ATTEMPTS = 2;

async function solveAndReplay<T>(
  config: YesCaptchaConfig,
  solve: typeof solveYesCaptchaCloudflare,
  request: (clearance: CloudflareClearance) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    let clearance: CloudflareClearance;
    try {
      clearance = await solve(config);
    } catch (solveError) {
      if (solveError instanceof YesCaptchaError) throw new BykeyError(`captcha_${solveError.reason}`);
      if (solveError instanceof YesCaptchaConfigError) throw new BykeyError("captcha_config");
      throw new BykeyError("captcha_unavailable");
    }
    try {
      return await request(clearance);
    } catch (error) {
      if (attempt >= MAX_CLEARANCE_ATTEMPTS || !(error instanceof BykeyError) || error.code !== "challenge") throw error;
    }
  }
}

export interface BykeyUsageTotals {
  accounts: number;
  requests: number;
  tokens: number;
  usd: string;
  cny: string;
}

export interface BykeyUsagePerson {
  username: string;
  name: string;
  team: string;
  uiRole: string;
  accounts: number;
  requests: number;
  tokens: number;
  usd: string;
  cny: string;
  hasData: boolean;
}

export interface BykeyUsageSummary {
  product: string;
  from: string;
  to: string;
  total: BykeyUsageTotals | null;
  uncertainTokens: boolean;
  personRows: number;
  people: BykeyUsagePerson[];
  fetchedAt: string;
}

const usageDatePattern = /^\d{4}-\d{2}-\d{2}$/;
const usageAmountPattern = /^-?\d+(?:\.\d+)?$/;
const usageUsernamePattern = /^[A-Za-z0-9_.@-]{1,128}$/;
const usageRolePattern = /^[A-Za-z0-9_-]{0,32}$/;
const MAX_USAGE_PEOPLE = 1000;

function validUsageDate(value: unknown): value is string {
  if (typeof value !== "string" || !usageDatePattern.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

function validUsageCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 1e15;
}

function validUsageAmount(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 64 && usageAmountPattern.test(value);
}

function validUsageText(value: unknown, max: number, allowEmpty: boolean): value is string {
  return typeof value === "string" && (allowEmpty || value.length > 0) && value.length <= max &&
    !/[\r\n\x00-\x1f\x7f]/.test(value);
}

function usageTotals(value: unknown): BykeyUsageTotals | null {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalidResponse();
  const row = value as Record<string, unknown>;
  if (!validUsageCount(row.accounts) || !validUsageCount(row.requests) || !validUsageCount(row.tokens) ||
      !validUsageAmount(row.usd) || !validUsageAmount(row.cny)) return invalidResponse();
  return {
    accounts: row.accounts, requests: row.requests, tokens: row.tokens,
    usd: row.usd, cny: row.cny,
  };
}

function usagePerson(value: unknown): BykeyUsagePerson {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalidResponse();
  const row = value as Record<string, unknown>;
  if (!validUsageText(row.username, 128, false) || !usageUsernamePattern.test(row.username)) return invalidResponse();
  if (!validUsageText(row.name, 128, true) || !validUsageText(row.team, 128, true)) return invalidResponse();
  if (typeof row.uiRole !== "string" || !usageRolePattern.test(row.uiRole)) return invalidResponse();
  if (typeof row.hasData !== "boolean") return invalidResponse();
  if (!validUsageCount(row.accounts) || !validUsageCount(row.requests) || !validUsageCount(row.tokens)) return invalidResponse();
  if (!validUsageAmount(row.usd) || !validUsageAmount(row.cny)) return invalidResponse();
  return {
    username: row.username, name: row.name, team: row.team, uiRole: row.uiRole,
    accounts: row.accounts, requests: row.requests, tokens: row.tokens,
    usd: row.usd, cny: row.cny, hasData: row.hasData,
  };
}

export function validateBykeyUsage(payload: unknown, expected?: { product: string; from: string; to: string }): Omit<BykeyUsageSummary, "fetchedAt" | "product"> & { product: string } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return invalidResponse();
  const row = payload as Record<string, unknown>;
  const product = row.product;
  if (typeof product !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(product)) return invalidResponse();
  // Upstream omits from/to from the response; fall back to the requested range.
  const from = row.from === undefined && expected ? expected.from : row.from;
  const to = row.to === undefined && expected ? expected.to : row.to;
  if (!validUsageDate(from) || !validUsageDate(to)) return invalidResponse();
  const days = (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000 + 1;
  if (!Number.isInteger(days) || days < 1 || days > 31) return invalidResponse();
  if (expected && (product !== expected.product || from !== expected.from || to !== expected.to)) return invalidResponse();
  if (typeof row.uncertainTokens !== "boolean") return invalidResponse();
  if (typeof row.personRows !== "number" || !Number.isSafeInteger(row.personRows) ||
      row.personRows < 0 || row.personRows > MAX_USAGE_PEOPLE) return invalidResponse();
  if (!Array.isArray(row.people) || row.people.length !== row.personRows) return invalidResponse();
  const seen = new Set<string>();
  const people: BykeyUsagePerson[] = [];
  for (const item of row.people) {
    const person = usagePerson(item);
    if (seen.has(person.username)) return invalidResponse();
    seen.add(person.username);
    people.push(person);
  }
  return {
    product,
    from,
    to,
    total: usageTotals(row.total),
    uncertainTokens: row.uncertainTokens,
    personRows: row.personRows,
    people,
  };
}

/** Returns the inclusive Beijing-time date range: today back 29 days. */
export function beijingUsageRange(now: Date): { from: string; to: string } {
  const dayMs = 86_400_000;
  const beijingToday = new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
  const toMs = Date.parse(beijingToday + "T00:00:00Z");
  const from = new Date(toMs - (BYKEY_USAGE_RANGE_DAYS - 1) * dayMs).toISOString().slice(0, 10);
  return { from, to: beijingToday };
}

async function runWithClearance<T>(
  config: YesCaptchaConfig | null,
  solve: typeof solveYesCaptchaCloudflare,
  request: (clearance?: CloudflareClearance) => Promise<T>,
): Promise<T> {
  // Try a direct request first. YesCaptcha is only invoked when Liangxu actually
  // answers with a Cloudflare challenge; otherwise no solver points are spent.
  try {
    return await request();
  } catch (error) {
    if (!(error instanceof BykeyError) || error.code !== "challenge") throw error;
    if (!config) throw new BykeyError("captcha_not_configured");
    return await solveAndReplay(config, solve, request);
  }
}

export interface BykeyProvisionClient {
  listMembers(query?: string): Promise<{ usernames: string[]; total: number; truncated: boolean }>;
  createMember(input: { name: string; username: string; password: string }): Promise<{ username: string }>;
}

export function openBykeyProvisionClient(
  username: unknown,
  password: unknown,
  config: YesCaptchaConfig | null,
  deps: {
    solve?: typeof solveYesCaptchaCloudflare;
    listTransport?: typeof runBykeyListMembersTransport;
    createTransport?: typeof runBykeyCreateMemberTransport;
  } = {},
): BykeyProvisionClient {
  const credentials = readCredentials(username, password);
  const solve = deps.solve ?? solveYesCaptchaCloudflare;
  const listTransport = deps.listTransport ?? runBykeyListMembersTransport;
  const createTransport = deps.createTransport ?? runBykeyCreateMemberTransport;
  const proxy = config?.proxy ?? "";

  const run = <T>(request: (clearance?: CloudflareClearance) => Promise<T>) =>
    runWithClearance(config, solve, request);

  return {
    async listMembers(query = "") {
      if (typeof query !== "string" || query.length > 64 || !/^[A-Za-z0-9_.@-]*$/.test(query)) {
        throw new BykeyError("invalidUsername");
      }
      return await run(async clearance => {
        try {
          return await listTransport({
            username: credentials.username,
            password: credentials.password,
            proxy,
            query,
            limit: 50,
            ...(clearance ? { clearance } : {}),
          });
        } catch (error) {
          if (error instanceof BykeyTransportError) throw new BykeyError(transportErrorCode(error.code));
          throw new BykeyError("unavailable");
        }
      });
    },
    async createMember(input) {
      const name = typeof input?.name === "string" ? input.name.trim() : "";
      const memberUsername = typeof input?.username === "string" ? input.username : "";
      const memberPassword = typeof input?.password === "string" ? input.password : "";
      if (!name || name.length > 100 || /[\r\n\x00-\x1f\x7f]/.test(name)) throw new BykeyError("rejected");
      if (!/^[A-Za-z0-9_.@-]{2,64}$/.test(memberUsername)) throw new BykeyError("invalidUsername");
      if (memberPassword.length < 15 || memberPassword.length > 128 || memberPassword.trim().length < 15 ||
          /[\x00-\x1f\x7f]/.test(memberPassword) || memberPassword.toLowerCase() === memberUsername.toLowerCase()) {
        throw new BykeyError("invalidPassword");
      }
      return await run(async clearance => {
        try {
          return await createTransport({
            username: credentials.username,
            password: credentials.password,
            proxy,
            name,
            memberUsername,
            memberPassword,
            ...(clearance ? { clearance } : {}),
          });
        } catch (error) {
          if (error instanceof BykeyTransportError) throw new BykeyError(transportErrorCode(error.code));
          throw new BykeyError("unavailable");
        }
      });
    },
  };
}

export async function readBykeyUsage(
  username: unknown,
  password: unknown,
  config: YesCaptchaConfig | null,
  deps: {
    solve?: typeof solveYesCaptchaCloudflare;
    transport?: typeof runBykeyUsageTransport;
    now?: () => Date;
  } = {},
): Promise<BykeyUsageSummary> {
  const credentials = readCredentials(username, password);
  const solve = deps.solve ?? solveYesCaptchaCloudflare;
  const transport = deps.transport ?? runBykeyUsageTransport;
  const now = deps.now ?? (() => new Date());
  const proxy = config?.proxy ?? "";
  const current = now();
  const range = beijingUsageRange(current);
  const product = BYKEY_USAGE_PRODUCT;
  const request = async (clearance?: CloudflareClearance): Promise<BykeyUsageTransportResult> => {
    try {
      return await transport({
        username: credentials.username,
        password: credentials.password,
        proxy,
        product,
        from: range.from,
        to: range.to,
        ...(clearance ? { clearance } : {}),
      });
    } catch (error) {
      if (error instanceof BykeyTransportError) throw new BykeyError(transportErrorCode(error.code));
      throw new BykeyError("unavailable");
    }
  };

  let payload: BykeyUsageTransportResult;
  try {
    payload = await request();
  } catch (error) {
    if (!(error instanceof BykeyError) || error.code !== "challenge") throw error;
    if (!config) throw new BykeyError("captcha_not_configured");
    payload = await solveAndReplay(config, solve, request);
  }
  const validated = validateBykeyUsage(payload, { product, ...range });
  return { ...validated, fetchedAt: current.toISOString() };
}

export async function readBykeyBills(
  username: unknown,
  password: unknown,
  config: YesCaptchaConfig | null,
  deps: {
    solve?: typeof solveYesCaptchaCloudflare;
    transport?: typeof runBykeyTransport;
    now?: () => Date;
  } = {},
): Promise<BykeyKnifeSummary> {
  const credentials = readCredentials(username, password);
  const solve = deps.solve ?? solveYesCaptchaCloudflare;
  const transport = deps.transport ?? runBykeyTransport;
  const now = deps.now ?? (() => new Date());
  const proxy = config?.proxy ?? "";
  const request = async (clearance?: CloudflareClearance): Promise<BykeyTransportResult> => {
    try {
      return await transport({
        username: credentials.username,
        password: credentials.password,
        proxy,
        ...(clearance ? { clearance } : {}),
      });
    } catch (error) {
      if (error instanceof BykeyTransportError) throw new BykeyError(transportErrorCode(error.code));
      throw new BykeyError("unavailable");
    }
  };

  // Try a direct request first. YesCaptcha is only invoked when Liangxu actually
  // answers with a Cloudflare challenge; otherwise no solver points are spent.
  let payload: BykeyTransportResult;
  try {
    payload = await request();
  } catch (error) {
    if (!(error instanceof BykeyError) || error.code !== "challenge") throw error;
    if (!config) throw new BykeyError("captcha_not_configured");
    payload = await solveAndReplay(config, solve, request);
  }
  return {
    username: credentials.username,
    ...summarizeBykeyBills(payload),
    fetchedAt: now().toISOString(),
  };
}

export function bykeyErrorMessage(code: BykeyErrorCode): string {
  switch (code) {
    case "invalidUsername": return "请填写有效的量序账号。";
    case "invalidPassword": return "请填写有效的量序密码。";
    case "captcha_not_configured": return "请先配置 YesCaptcha Client Key。";
    case "captcha_config": return "YesCaptcha 密钥无效、已过期或被限制。";
    case "captcha_balance": return "YesCaptcha 余额或额度不足。";
    case "captcha_proxy": return "YesCaptcha 过盾代理不可用，请检查过盾配置或稍后重试。";
    case "captcha_challenge": return "Cloudflare 过盾失败，请稍后重试或切换 YesCaptcha 接口节点。";
    case "captcha_timeout": return "Cloudflare 过盾超时，请重试。";
    case "captcha_unavailable": return "YesCaptcha 服务暂时不可用，请稍后重试。";
    case "captcha_invalidResponse": return "YesCaptcha 返回的数据不完整，无法完成过盾。";
    case "auth": return "量序账号或密码不正确。";
    case "challenge": return "量序要求 Cloudflare 验证，请稍后重试或切换 YesCaptcha 接口节点。";
    case "unavailable": return "暂时无法从量序获取数据，请稍后重试。";
    case "rateLimit": return "量序登录请求过于频繁，请稍后重试。";
    case "captchaRequired": return "量序登录要求图形验证码，请稍后重试或更换登录环境。";
    case "proxy": return "量序代理连接失败，请检查过盾代理配置。";
    case "timeout": return "量序请求超时，请稍后重试。";
    case "network": return "无法连接量序服务器，请检查网络或代理。";
    case "session": return "量序登录后未返回会话，可能被网站验证拦截，请稍后重试。";
    case "upstream": return "量序上游接口返回异常，请稍后重试。";
    case "invalidResponse": return "量序返回的数据不完整，暂时无法确认未结算刀数。";
    case "transportMissing": return "服务器缺少量序查询组件，请联系管理员。";
    case "invalidBillShape": return "量序账单字段格式无法识别，暂时无法确认未结算刀数。";
    case "conflict": return "量序已存在同名账号，稍后会自动重试。";
    case "forbidden": return "当前量序账号没有创建团队成员的权限。";
    case "rejected": return "量序拒绝了本次创建账号请求。";
  }
}

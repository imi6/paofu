import "server-only";
import { knifeUnitsToFour } from "./knife-usd";
import { BykeyTransportError, runBykeyTransport, type BykeyTransportResult } from "./bykey-transport";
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
  | "invalidResponse"
  | "transportMissing"
  | "invalidBillShape";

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
      if (error instanceof BykeyTransportError) {
        if (error.code === "auth") throw new BykeyError("auth");
        if (error.code === "challenge") throw new BykeyError("challenge");
        if (error.code === "transport_missing") throw new BykeyError("transportMissing");
        if (error.code === "invalid") throw new BykeyError("invalidResponse");
      }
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
    let clearance: CloudflareClearance;
    try {
      clearance = await solve(config);
    } catch (solveError) {
      if (solveError instanceof YesCaptchaError) throw new BykeyError(`captcha_${solveError.reason}`);
      if (solveError instanceof YesCaptchaConfigError) throw new BykeyError("captcha_config");
      throw new BykeyError("captcha_unavailable");
    }
    payload = await request(clearance);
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
    case "invalidResponse": return "量序返回的数据不完整，暂时无法确认未结算刀数。";
    case "transportMissing": return "服务器缺少量序查询组件，请联系管理员。";
    case "invalidBillShape": return "量序账单字段格式无法识别，暂时无法确认未结算刀数。";
  }
}

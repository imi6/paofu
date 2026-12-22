import "server-only";
import { knifeUnitsToFour } from "./knife-usd";

const baseUrl = "https://119.29.194.239";
const loginUrl = `${baseUrl}/login`;
const financeUrl = `${baseUrl}/supplier/finance`;
const timeoutMs = 20_000;
const maxLoginPageBytes = 512 * 1024;
const maxFinanceBytes = 8 * 1024 * 1024;
const maxTableRows = 50_000;
const unitScale = 18;
const maxAbsoluteUnits = 10n ** 33n;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

export type One19ErrorCode =
  | "invalidUsername"
  | "invalidPassword"
  | "auth"
  | "unavailable"
  | "invalidResponse"
  | "invalidBillShape";

export class One19Error extends Error {
  constructor(readonly code: One19ErrorCode) {
    // Never include upstream bodies, credentials or session cookies in an error.
    super("119 query failed");
    this.name = "One19Error";
  }
}

export interface One19ChildAccount {
  username: string;
  modelBillUsd: string;
  pricedPayableUsd: string | null;
  pendingCount: number;
  prepaidUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
}

export interface One19KnifeSummary {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  fetchedAt: string;
  children: One19ChildAccount[];
}

type One19Totals = Omit<One19KnifeSummary, "username" | "fetchedAt">;

function invalidResponse(): never {
  throw new One19Error("invalidResponse");
}

function invalidBillShape(): never {
  throw new One19Error("invalidBillShape");
}

function readCredentials(username: unknown, password: unknown) {
  if (typeof username !== "string") throw new One19Error("invalidUsername");
  const normalized = username.trim();
  if (!normalized || normalized.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    throw new One19Error("invalidUsername");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new One19Error("invalidPassword");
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

function cellText(cell: unknown): string {
  if (typeof cell !== "string") invalidBillShape();
  const value = cell.trim();
  if (!value || value.length > 256 || /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value)) invalidBillShape();
  return value;
}

// Table numeric cells are either `{ value, content }` or plain numbers/strings.
function cellValue(cell: unknown): unknown {
  if (cell && typeof cell === "object" && !Array.isArray(cell)) {
    const record = cell as Record<string, unknown>;
    if (typeof record.content === "string") return record.content;
    if (record.content === undefined || record.content === null) return record.value;
  }
  return cell;
}

function cellAmount(cell: unknown, allowNull = false): bigint | null {
  const value = cellValue(cell);
  if (value === null || value === undefined) {
    if (allowNull) return null;
    return invalidBillShape();
  }
  const units = exactUnits(value);
  if (units < 0n) invalidBillShape();
  return units;
}

function cellCount(cell: unknown): number {
  const value = cellValue(cell);
  if (value === null || value === undefined) return 0;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) invalidBillShape();
    return value;
  }
  if (typeof value === "string" && /^\d{1,12}$/.test(value.trim())) {
    const count = Number(value.trim());
    if (!Number.isSafeInteger(count)) invalidBillShape();
    return count;
  }
  return invalidBillShape();
}

interface FlightTable {
  label: string;
  columns: string[];
  rows: Array<{ cells: unknown[] }>;
}

function findObjectEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function collectTables(flight: string): Map<string, FlightTable> {
  const tables = new Map<string, FlightTable>();
  let index = 0;
  while ((index = flight.indexOf('{"label":', index)) !== -1) {
    const end = findObjectEnd(flight, index);
    if (end < 0) break;
    const slice = flight.slice(index, end + 1);
    index = end + 1;
    let parsed: unknown;
    try { parsed = JSON.parse(slice); } catch { continue; }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    const record = parsed as Record<string, unknown>;
    if (typeof record.label !== "string" || !Array.isArray(record.columns) || !Array.isArray(record.rows)) continue;
    if (tables.has(record.label)) continue;
    const columns = record.columns.map(column => {
      if (typeof column !== "string") invalidBillShape();
      return column.trim();
    });
    if (!columns.length || record.rows.length > maxTableRows) invalidResponse();
    const rows = record.rows.map(row => {
      if (!row || typeof row !== "object" || Array.isArray(row) || !Array.isArray((row as { cells?: unknown }).cells)) {
        invalidBillShape();
      }
      return { cells: (row as { cells: unknown[] }).cells };
    });
    tables.set(record.label, { label: record.label, columns, rows });
  }
  return tables;
}

function requireTable(tables: Map<string, FlightTable>, label: string): FlightTable {
  const table = tables.get(label);
  if (!table) invalidResponse();
  return table;
}

function columnIndex(table: FlightTable, name: string): number {
  const index = table.columns.findIndex(column => column === name);
  if (index < 0) invalidBillShape();
  return index;
}

function cellAt(row: { cells: unknown[] }, index: number): unknown {
  if (index >= row.cells.length) invalidBillShape();
  return row.cells[index];
}

function settleRows(flight: string): One19Totals {
  const tables = collectTables(flight);
  const overview = requireTable(tables, "子账号财务概览");
  const ledger = requireTable(tables, "号源日台账");
  const settlement = requireTable(tables, "子账号结算");

  const overviewName = columnIndex(overview, "子账号");
  const overviewBill = columnIndex(overview, "模型账单 USD");
  const overviewPriced = columnIndex(overview, "已计价应付 USD");
  const overviewPending = columnIndex(overview, "待处理明细");
  const overviewPrepaid = columnIndex(overview, "预付款余额 USD");

  type Child = {
    username: string;
    bill: bigint;
    priced: bigint | null;
    pending: number;
    prepaid: bigint;
    settled: bigint;
    entryCount: number;
  };
  const children = new Map<string, Child>();
  for (const row of overview.rows) {
    const username = cellText(cellAt(row, overviewName));
    const key = username.toLowerCase();
    if (children.has(key)) invalidBillShape();
    const bill = cellAmount(cellAt(row, overviewBill), true) ?? 0n;
    const priced = cellAmount(cellAt(row, overviewPriced), true);
    const pending = cellCount(cellAt(row, overviewPending));
    const prepaid = cellAmount(cellAt(row, overviewPrepaid), true) ?? 0n;
    children.set(key, { username, bill, priced, pending, prepaid, settled: 0n, entryCount: 0 });
  }

  const ledgerName = columnIndex(ledger, "子账号");
  const ledgerBill = columnIndex(ledger, "模型账单 USD");
  for (const row of ledger.rows) {
    const username = cellText(cellAt(row, ledgerName));
    cellAmount(cellAt(row, ledgerBill), true);
    const child = children.get(username.toLowerCase());
    if (child) child.entryCount++;
  }

  const settleName = columnIndex(settlement, "子账号");
  const settlePayable = columnIndex(settlement, "应付 USD");
  const settleUnpaid = columnIndex(settlement, "未付 USD");
  for (const row of settlement.rows) {
    const username = cellText(cellAt(row, settleName));
    const payable = cellAmount(cellAt(row, settlePayable), false);
    const unpaid = cellAmount(cellAt(row, settleUnpaid), false);
    if (payable === null || unpaid === null || unpaid > payable) invalidBillShape();
    const key = username.toLowerCase();
    let child = children.get(key);
    if (!child) {
      child = { username, bill: 0n, priced: null, pending: 0, prepaid: 0n, settled: 0n, entryCount: 0 };
      children.set(key, child);
    }
    child.settled += payable - unpaid;
  }

  let total = 0n;
  let settled = 0n;
  const list: One19ChildAccount[] = [];
  for (const child of children.values()) {
    total += child.bill;
    settled += child.settled;
    list.push({
      username: child.username,
      modelBillUsd: knifeUnitsToFour(child.bill),
      pricedPayableUsd: child.priced === null ? null : knifeUnitsToFour(child.priced),
      pendingCount: child.pending,
      prepaidUsd: knifeUnitsToFour(child.prepaid),
      settledUsd: knifeUnitsToFour(child.settled),
      unsettledUsd: knifeUnitsToFour(child.bill > child.settled ? child.bill - child.settled : 0n),
      entryCount: child.entryCount,
    });
  }
  const difference = total - settled;
  return {
    totalUsd: knifeUnitsToFour(total),
    settledUsd: knifeUnitsToFour(settled),
    unsettledUsd: knifeUnitsToFour(difference > 0n ? difference : 0n),
    entryCount: ledger.rows.length,
    children: list,
  };
}

function extractFlight(html: string): string {
  const chunks: string[] = [];
  for (const match of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try {
      const value = JSON.parse(match[1]);
      if (typeof value === "string") chunks.push(value);
    } catch {
      // Ignore malformed unrelated pushes; the table parser fails closed if required data is missing.
    }
  }
  return chunks.join("");
}

export function summarizeOne19Html(html: string): One19Totals {
  if (typeof html !== "string" || !html) invalidResponse();
  const flight = extractFlight(html);
  if (!flight) invalidResponse();
  return settleRows(flight);
}

function htmlUnescape(value: string): string {
  return value
    .replace(/&quot;|&#34;|&#x22;/gi, '"')
    .replace(/&apos;|&#39;|&#x27;/gi, "'")
    .replace(/&lt;|&#60;|&#x3c;/gi, "<")
    .replace(/&gt;|&#62;|&#x3e;/gi, ">")
    .replace(/&amp;|&#38;|&#x26;/gi, "&");
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  if (!match) return null;
  return htmlUnescape(match[1] ?? match[2] ?? match[3] ?? "");
}

function loginActionId(html: string): string {
  const candidates: Array<{ name: string; value: string }> = [];
  for (const match of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = match[0];
    const name = attribute(tag, "name");
    const value = attribute(tag, "value");
    if (name && value && /^\$ACTION_\d+:0$/.test(name)) candidates.push({ name, value });
  }
  candidates.sort((left, right) => Number(right.name === "$ACTION_1:0") - Number(left.name === "$ACTION_1:0"));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate.value) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const id = (parsed as { id?: unknown }).id;
        if (typeof id === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(id)) return id;
      }
    } catch {
      // Older builds may place the plain action id directly in the value attribute.
      if (/^[A-Za-z0-9_-]{16,128}$/.test(candidate.value)) return candidate.value;
    }
  }
  return invalidResponse();
}

function isIsoDate(value: string | null): value is string {
  if (!value || !isoDate.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function financeRange(html: string): { min: string; max: string; start: string | null; end: string | null } | null {
  let min: string | null = null;
  let max: string | null = null;
  let start: string | null = null;
  let end: string | null = null;
  for (const match of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/\btype\s*=\s*["']?date\b/i.test(tag)) continue;
    const fieldMin = attribute(tag, "min");
    const fieldMax = attribute(tag, "max");
    const name = attribute(tag, "name");
    const value = attribute(tag, "value");
    if (isIsoDate(fieldMin) && isIsoDate(fieldMax) && fieldMin <= fieldMax) {
      min = fieldMin;
      max = fieldMax;
    }
    if (name === "start" && isIsoDate(value)) start = value;
    if (name === "end" && isIsoDate(value)) end = value;
  }
  return min && max ? { min, max, start, end } : null;
}

function discard(response: Response) {
  try { void response.body?.cancel().catch(() => {}); } catch {
    // The response body is intentionally ignored.
  }
}

async function readText(response: Response, maxBytes: number): Promise<string> {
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
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length));
  } catch {
    return invalidResponse();
  }
}

function responseCookies(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  const raw = response.headers.get("set-cookie");
  return raw ? [raw] : [];
}

function sessionCookie(response: Response): string | null {
  for (const header of responseCookies(response)) {
    const match = /(?:^|,\s*)supplier_session=([^;,\s]+)/.exec(header);
    if (match && /^[\x21-\x7e]{8,4096}$/.test(match[1])) return match[1];
  }
  return null;
}

function timeoutSignal(deadline: number): AbortSignal {
  return AbortSignal.timeout(Math.max(1, deadline - Date.now()));
}

async function login(fetcher: typeof fetch, username: string, password: string, deadline: number): Promise<string> {
  const pageResponse = await fetcher(loginUrl, {
    method: "GET",
    headers: { Accept: "text/html,application/xhtml+xml" },
    redirect: "manual",
    cache: "no-store",
    signal: timeoutSignal(deadline),
  });
  if (pageResponse.status !== 200) {
    discard(pageResponse);
    throw new One19Error("unavailable");
  }
  const html = await readText(pageResponse, maxLoginPageBytes);
  const actionId = loginActionId(html);

  const form = new FormData();
  form.set("_1_username", username);
  form.set("_1_password", password);
  form.set("0", '[{},"$K1"]');
  let response: Response;
  try {
    response = await fetcher(loginUrl, {
      method: "POST",
      headers: {
        Accept: "text/x-component",
        "Next-Action": actionId,
        Origin: baseUrl,
        Referer: loginUrl,
      },
      body: form,
      redirect: "manual",
      cache: "no-store",
      signal: timeoutSignal(deadline),
    });
  } finally {
    void form;
  }
  if (response.status === 401 || response.status === 403) {
    discard(response);
    throw new One19Error("auth");
  }
  if (response.status !== 200) {
    discard(response);
    throw new One19Error("unavailable");
  }
  const redirect = response.headers.get("x-action-redirect") ?? "";
  const cookie = sessionCookie(response);
  discard(response);
  if (!redirect.startsWith("/accounts") || !cookie) throw new One19Error("auth");
  return cookie;
}

async function fetchFinanceHtml(fetcher: typeof fetch, cookie: string, html: string, deadline: number): Promise<string> {
  const range = financeRange(html);
  if (!range || (range.start === range.min && range.end === range.max)) return html;
  const url = `${financeUrl}?child=&start=${encodeURIComponent(range.min)}&end=${encodeURIComponent(range.max)}`;
  const response = await fetcher(url, {
    method: "GET",
    headers: { Accept: "text/html,application/xhtml+xml", Cookie: `supplier_session=${cookie}`, Referer: baseUrl + "/accounts" },
    redirect: "manual",
    cache: "no-store",
    signal: timeoutSignal(deadline),
  });
  if (response.status === 401 || response.status === 403) {
    discard(response);
    throw new One19Error("auth");
  }
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get("location") ?? "";
    discard(response);
    if (location.includes("/login")) throw new One19Error("auth");
    throw new One19Error("unavailable");
  }
  if (response.status !== 200) {
    discard(response);
    throw new One19Error("unavailable");
  }
  const type = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (type !== "text/html" && type !== "text/x-component") {
    discard(response);
    invalidResponse();
  }
  return await readText(response, maxFinanceBytes);
}

export async function readOne19Finance(
  username: unknown,
  password: unknown,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): Promise<One19KnifeSummary> {
  const credentials = readCredentials(username, password);
  const deadline = Date.now() + timeoutMs;
  try {
    const cookie = await login(fetcher, credentials.username, credentials.password, deadline);
    const first = await fetcher(financeUrl, {
      method: "GET",
      headers: { Accept: "text/html,application/xhtml+xml", Cookie: `supplier_session=${cookie}`, Referer: baseUrl + "/accounts" },
      redirect: "manual",
      cache: "no-store",
      signal: timeoutSignal(deadline),
    });
    if (first.status === 401 || first.status === 403) {
      discard(first);
      throw new One19Error("auth");
    }
    if (first.status >= 300 && first.status < 400) {
      const location = first.headers.get("location") ?? "";
      discard(first);
      throw new One19Error(location.includes("/login") ? "auth" : "unavailable");
    }
    if (first.status !== 200) {
      discard(first);
      throw new One19Error("unavailable");
    }
    const type = first.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
    if (type !== "text/html" && type !== "text/x-component") {
      discard(first);
      invalidResponse();
    }
    const html = await readText(first, maxFinanceBytes);
    const full = await fetchFinanceHtml(fetcher, cookie, html, deadline);
    const totals = summarizeOne19Html(full);
    return { username: credentials.username, ...totals, fetchedAt: now().toISOString() };
  } catch (error) {
    if (error instanceof One19Error) throw error;
    throw new One19Error("unavailable");
  }
}

export function one19ErrorMessage(code: One19ErrorCode): string {
  switch (code) {
    case "invalidUsername": return "请填写有效的 119 平台账号。";
    case "invalidPassword": return "请填写有效的 119 平台密码。";
    case "auth": return "119 平台账号或密码不正确。";
    case "unavailable": return "暂时无法从 119 平台获取数据，请稍后重试。";
    case "invalidResponse": return "119 平台返回的数据不完整，暂时无法确认未结算刀数。";
    case "invalidBillShape": return "119 平台账单格式暂时无法识别，请联系管理员。";
  }
}

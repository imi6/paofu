import "server-only";

import { randomUUID } from "node:crypto";
import { DataValidationError, getAdminStations } from "./db";
import { fingerprint, open, seal } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import { getAssignments } from "./inventory";
import { beijingDateKey, type YesterdayBillSummary } from "./member-summary";
import { getRate } from "./market";
import { readRateTable, resolveRate } from "./market-admin";
import { estimate } from "./money";
import type { Locale } from "./i18n";
import { queueTelegramNotification } from "./telegram-notifications";
import type { Segment } from "./usage-types";

export const billStatusLabels = { pending: "待核", verified: "已核", paid: "已付" } as const;

interface BillingQuote {
  stationId: string;
  stationName: string;
  quoteId: string;
  quoteLabel: string;
  unitText: string;
  amount: string;
  rate: string;
}

export interface Bill extends BillingQuote {
  id: string;
  memberId: string;
  startDate: string;
  endDate: string;
  status: keyof typeof billStatusLabels;
  usage: number | null;
  cnyFen: number | null;
  usdt: string | null;
  receipt: string | null;
  createdAt: string;
  verifiedAt: string | null;
  paidAt: string | null;
  segments?: Segment[];
}

function billingQuote(quote: Omit<BillingQuote, "rate">, rate: string) {
  if (!quote.unitText || !estimate(quote.amount, "1", rate)) return null;
  const { stationId, stationName, quoteId, quoteLabel, unitText, amount } = quote;
  const snapshot = { stationId, stationName, quoteId, quoteLabel, unitText, amount, rate };
  return { ...snapshot, key: JSON.stringify(snapshot) };
}

export async function getBillingQuotes(memberId: string) {
  const assigned = new Set((await getAssignments(memberId)).map((item) => item.stationId));
  const rates = await readRateTable();
  return (await getAdminStations()).filter((station) => assigned.has(station.id)).flatMap((station) =>
    station.quotes.map((quote) => billingQuote({
      stationId: station.id, stationName: station.name, quoteId: quote.id,
      quoteLabel: quote.label, unitText: quote.unitText, amount: quote.amount,
    }, resolveRate(rates, station.id))).filter((quote) => quote !== null),
  );
}

// Only use the submitted IDs for lookup. Rebuild the complete key from the locked rows.
async function currentQuote(memberId: string, quoteKey: string) {
  const changed = "号台分配、报价或汇率已变更，请刷新后重新选择。";
  let key: Partial<Pick<BillingQuote, "stationId" | "quoteId">> | null;
  try {
    key = JSON.parse(quoteKey);
  } catch {
    throw new DataValidationError(changed);
  }
  if (typeof key?.stationId !== "string" || typeof key.quoteId !== "string") throw new DataValidationError(changed);
  const db = getDatabase();
  // Match the editor's lock order: station before its quotes and seats.
  const station = await db.prepare("SELECT id AS stationId, name AS stationName FROM stations WHERE id = ? LOCK IN SHARE MODE")
    .get<Pick<BillingQuote, "stationId" | "stationName">>(key.stationId);
  if (!station) throw new DataValidationError(changed);
  const row = await db.prepare(`
    SELECT q.id AS quoteId, q.label AS quoteLabel, q.unit_text AS unitText, q.amount
    FROM station_quotes q JOIN inventory_seats i ON i.claimed_station_id = q.station_id
    WHERE q.station_id = ? AND q.id = ? AND i.member_id = ? LOCK IN SHARE MODE
  `).get<Pick<BillingQuote, "quoteId" | "quoteLabel" | "unitText" | "amount">>(station.stationId, key.quoteId, memberId);
  if (!row) throw new DataValidationError(changed);
  const quote = billingQuote({ ...station, ...row }, await lockedBillingRate(station.stationId));
  if (!quote || quote.key !== quoteKey) throw new DataValidationError(changed);
  return quote;
}

// Both billing paths freeze the rate in the transaction that writes the bill.
export async function lockedBillingRate(stationId?: string | null) {
  const db = getDatabase();
  await db.prepare("SELECT id FROM market_settings WHERE id = 1 LOCK IN SHARE MODE").get();
  if (stationId) await db.prepare("SELECT id FROM stations WHERE id = ? LOCK IN SHARE MODE").get(stationId);
  return getRate(stationId);
}

export function validBillingDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function scaled(value: string, digits: number) {
  const [whole, fraction = ""] = value.split(".");
  return Number(whole + fraction.padEnd(digits, "0"));
}

function calculate(amount: string, usage: string, rate: string) {
  const value = usage.trim();
  if (!/^\d{1,9}(?:\.\d{1,4})?$/.test(value)) {
    throw new DataValidationError("用量须为非负数，整数最多 9 位，小数最多 4 位。");
  }
  const usageUnits = scaled(value, 4);
  const totals = estimate(amount, value, rate);
  if (!totals || !/^\d+(?:\.\d{1,2})?$/.test(totals.cny) || !/^\d+(?:\.\d+)?$/.test(totals.usdt)) {
    throw new DataValidationError("无法计算金额，请检查用量、单价和汇率。");
  }
  const cnyFen = scaled(totals.cny, 2);
  if (!Number.isSafeInteger(cnyFen)) throw new DataValidationError("金额超出限额，请检查用量。");
  return { usageUnits, cnyFen, usdt: totals.usdt };
}

function duplicateError(error: unknown, message: string): never {
  if (error instanceof Error && "code" in error && error.code === "ER_DUP_ENTRY") throw new DataValidationError(message);
  throw error;
}

const overlap = "该成员在此号台、报价下已有重叠账期，请核对原账单。";

// Caller holds the member lock. Metered bills are identified by the day link, not the quote label:
// independent meters may legitimately share a quote and a billing day.
export async function assertNoManualBill(memberId: string, quote: Pick<BillingQuote, "stationId" | "quoteId" | "quoteLabel">,
  startDate: string, endDate: string) {
  const duplicate = await getDatabase().prepare(`
    SELECT 1 FROM billing_records b WHERE b.member_id = ? AND b.station_id = ?
      AND (b.quote_id = ? OR b.quote_label COLLATE utf8mb4_unicode_ci = ?)
      AND b.start_date <= ? AND b.end_date >= ?
      AND NOT EXISTS (SELECT 1 FROM usage_days d WHERE d.bill_id = b.id) LIMIT 1
  `).get(memberId, quote.stationId, quote.quoteId, quote.quoteLabel, endDate, startDate);
  if (duplicate) throw new DataValidationError(overlap);
}

// The caller links the snapshot (if metered) and enqueues its notification in the same transaction.
export async function insertBillSnapshot(memberId: string, quote: BillingQuote, startDate: string, endDate: string,
  totals: ReturnType<typeof calculate> | null) {
  const id = randomUUID();
  const now = new Date().toISOString();
  await getDatabase().prepare(`
    INSERT INTO billing_records (id, member_id, station_id, station_name, quote_id, quote_label,
      unit_text, amount, rate, start_date, end_date, usage_units, cny_fen, usdt, created_at, verified_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, memberId, quote.stationId, quote.stationName, quote.quoteId, quote.quoteLabel,
    quote.unitText, quote.amount, quote.rate, startDate, endDate, totals?.usageUnits ?? null,
    totals?.cnyFen ?? null, totals?.usdt ?? null, now, totals ? now : null)
    .catch((error) => duplicateError(error, overlap));
  return id;
}

export async function createBill(input: {
  memberId: string; quoteKey: string; startDate: string; endDate: string; usage: string | null;
}): Promise<string> {
  const { memberId, quoteKey, startDate, endDate, usage } = input;
  if (!validBillingDate(startDate) || !validBillingDate(endDate) || endDate < startDate) {
    throw new DataValidationError("请选择有效账期，结束日不得早于开始日。");
  }
  const db = getDatabase();
  return await db.transaction(async () => {
    // Under READ COMMITTED an empty overlap query locks no gap. Serialize on the member instead.
    const member = await db.prepare("SELECT id FROM members WHERE id = ? FOR UPDATE").get(memberId);
    if (!member) throw new DataValidationError("成员不存在。");
    const quote = await currentQuote(memberId, quoteKey);
    await assertNoManualBill(memberId, quote, startDate, endDate);
    // Active and review meters reserve all future days, including gaps not yet materialized.
    const metered = await db.prepare(`
      SELECT 1 FROM usage_meters WHERE member_id = ? AND station_id = ?
        AND (quote_id = ? OR quote_label COLLATE utf8mb4_unicode_ci = ?)
        AND first_day <= ? AND (state <> 'closed' OR current_day >= ?) LIMIT 1
    `).get(memberId, quote.stationId, quote.quoteId, quote.quoteLabel, endDate, startDate);
    if (metered) throw new DataValidationError("该账期与计量区间重叠，请核对计量记录。");

    const totals = usage === null ? null : calculate(quote.amount, usage, quote.rate);
    const id = await insertBillSnapshot(memberId, quote, startDate, endDate, totals);
    await queueTelegramNotification(memberId, totals ? "bill-verified" : "bill-created", id);
    return id;
  });
}

export async function verifyBill(memberId: string, id: string, usage: string) {
  const db = getDatabase();
  await db.transaction(async () => {
    const snapshot = await db.prepare(`
      SELECT amount, rate FROM billing_records WHERE member_id = ? AND id = ? AND verified_at IS NULL FOR UPDATE
    `).get<Pick<BillingQuote, "amount" | "rate">>(memberId, id);
    if (!snapshot) throw new DataValidationError("待核账单不存在或已核定，请刷新。");
    const totals = calculate(snapshot.amount, usage, snapshot.rate);
    const result = await db.prepare(`
      UPDATE billing_records SET usage_units = ?, cny_fen = ?, usdt = ?, verified_at = ?
      WHERE member_id = ? AND id = ? AND verified_at IS NULL
    `).run(totals.usageUnits, totals.cnyFen, totals.usdt, new Date().toISOString(), memberId, id);
    if (!result.changes) throw new DataValidationError("账单已核定，请勿重复操作。");
    await queueTelegramNotification(memberId, "bill-verified", id);
  });
}

function receiptContext(memberId: string, billId: string) {
  return JSON.stringify(["billing", memberId, billId, "receipt"]);
}

function receiptIndex(reference: string) {
  return `br1:${fingerprint("receipt", reference)}`;
}

export async function markBillPaid(memberId: string, id: string, receipt: string) {
  const reference = receipt.trim();
  if (!reference || reference.length > 160 || /[\r\n\t]/.test(reference)) {
    throw new DataValidationError("请填写真实付款回执号，限单行 160 字以内。");
  }
  const db = getDatabase();
  await db.transaction(async () => {
    // Record only: the conditional update and unique receipt index arbitrate concurrent submissions.
    const conflict = "账单不是已核待付状态，或该回执已登记。";
    const verified = await db.prepare(`
      SELECT id FROM billing_records WHERE member_id = ? AND id = ? AND verified_at IS NOT NULL AND paid_at IS NULL FOR UPDATE
    `).get(memberId, id);
    if (!verified) throw new DataValidationError(conflict);
    const result = await db.prepare(`
      UPDATE billing_records SET receipt = ?, paid_at = ?
      WHERE member_id = ? AND id = ? AND verified_at IS NOT NULL AND paid_at IS NULL
    `).run(receiptIndex(reference), new Date().toISOString(), memberId, id).catch((error) => duplicateError(error, conflict));
    if (!result.changes) throw new DataValidationError(conflict);
    const box = seal(reference, receiptContext(memberId, id));
    await db.prepare("INSERT INTO billing_receipt_vault (bill_id, receipt_box) VALUES (?, ?)").run(id, box);
    await queueTelegramNotification(memberId, "bill-paid", id);
  });
}

const selectBills = `
  SELECT id, member_id AS memberId, station_id AS stationId, station_name AS stationName,
    quote_id AS quoteId, quote_label AS quoteLabel, unit_text AS unitText, amount, rate,
    start_date AS startDate, end_date AS endDate, usage_units AS usageUnits,
    cny_fen AS cnyFen, usdt, receipt AS receiptToken, v.receipt_box AS receiptBox,
    created_at AS createdAt, verified_at AS verifiedAt, paid_at AS paidAt,
    CASE WHEN paid_at IS NOT NULL THEN 'paid' WHEN verified_at IS NOT NULL THEN 'verified' ELSE 'pending' END AS status
  FROM billing_records LEFT JOIN billing_receipt_vault v ON v.bill_id = billing_records.id`;

type BillRow = Omit<Bill, "usage" | "receipt"> & {
  usageUnits: number | null;
  receiptToken: string | null;
  receiptBox: Buffer | null;
};

function toBill({ usageUnits, receiptToken, receiptBox, ...row }: BillRow): Bill {
  let receipt: string | null = null;
  if (row.paidAt !== null) {
    if (!Buffer.isBuffer(receiptBox) || !receiptToken?.startsWith("br1:")) throw new Error("Missing protected billing receipt");
    receipt = open(receiptBox, receiptContext(row.memberId, row.id)).toString("utf8");
    if (!receipt || receiptToken !== receiptIndex(receipt)) throw new Error("Invalid billing receipt");
  } else if (receiptToken !== null || receiptBox !== null) {
    throw new Error("Unexpected billing receipt");
  }
  return { ...row, receipt, usage: usageUnits === null ? null : usageUnits / 10000 };
}

async function billsWithSegments(rows: BillRow[]): Promise<Bill[]> {
  const bills = rows.map(toBill);
  const byId = new Map(bills.map(bill => [bill.id, bill]));
  // Only fetch details for the selected bills. Bound the number of SQL parameters for long histories.
  for (let offset = 0; offset < bills.length; offset += 500) {
    const ids = bills.slice(offset, offset + 500).map(bill => bill.id);
    const parts = await getDatabase().prepare(`
      SELECT d.bill_id AS billId, m.member_id AS memberId, m.quote_id AS quoteId,
        d.day_key AS day, s.start_ms AS startMs, s.end_ms AS endMs,
        s.from_units AS fromUnits, s.to_units AS toUnits, s.amount, s.reason
      FROM usage_days d JOIN usage_meters m ON m.id = d.meter_id
      JOIN usage_segments s ON s.meter_id = d.meter_id AND s.day_key = d.day_key
      WHERE d.bill_id IN (${ids.map(() => "?").join(",")}) ORDER BY d.bill_id, s.id
    `).all<Segment & { billId: string; memberId: string; quoteId: string }>(...ids);
    for (const { billId, memberId, quoteId, ...segment } of parts) {
      const bill = byId.get(billId);
      if (!bill || bill.memberId !== memberId) throw new Error("Invalid metered bill owner");
      bill.quoteId = quoteId;
      (bill.segments ??= []).push(segment);
    }
  }
  return bills;
}

export async function getMemberBills(memberId: string): Promise<Bill[]> {
  const rows = await getDatabase().prepare(`${selectBills} WHERE member_id = ? ORDER BY end_date DESC, created_at DESC, id DESC`)
    .all<BillRow>(memberId);
  return billsWithSegments(rows);
}

export async function getMemberYesterdayBillSummary(
  memberId: string,
  now: Date = new Date(),
): Promise<YesterdayBillSummary> {
  const date = beijingDateKey(now, -1);
  const row = await getDatabase().prepare(`
    SELECT COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN cny_fen IS NULL THEN 1 ELSE 0 END), 0) AS unpriced,
      COALESCE(SUM(cny_fen), 0) AS cnyFen,
      COALESCE(SUM(usdt), 0) AS usdt
    FROM billing_records
    WHERE member_id = ? AND end_date = ? AND paid_at IS NULL
  `).get<{
    count: number | string;
    unpriced: number | string;
    cnyFen: number | string;
    usdt: number | string;
  }>(memberId, date);
  return {
    date,
    count: Number(row?.count ?? 0),
    unpriced: Number(row?.unpriced ?? 0),
    cnyFen: Number(row?.cnyFen ?? 0),
    usdt: String(row?.usdt ?? "0"),
  };
}

export async function getAdminBills(): Promise<Bill[]> {
  const rows = await getDatabase().prepare(`${selectBills} ORDER BY paid_at IS NOT NULL, created_at DESC, id DESC`).all<BillRow>();
  return billsWithSegments(rows);
}

export async function getBillingStats(): Promise<{ usage: number; updatedAt: string | null }> {
  // Sum integers and scale as DECIMAL before converting once for display.
  const row = await getDatabase().prepare(`
    SELECT COALESCE(SUM(usage_units), 0) * 0.0001 AS totalUsage, MAX(verified_at) AS updatedAt
    FROM billing_records WHERE verified_at IS NOT NULL
  `).get<{ totalUsage: number | string; updatedAt: string | null }>();
  return { usage: Number(row?.totalUsage ?? 0), updatedAt: row?.updatedAt ?? null };
}

/** Verified billed usage converted to USD (USDT), plus the latest billed period end. */
export async function getBillingUsdStats(): Promise<{ totalUsd: string; asOfDate: string | null }> {
  const row = await getDatabase().prepare(`
    SELECT COALESCE(SUM(CAST(usdt AS DECIMAL(30,2))), 0) AS totalUsd, MAX(end_date) AS asOfDate
    FROM billing_records WHERE verified_at IS NOT NULL AND usdt IS NOT NULL
  `).get<{ totalUsd: string | number; asOfDate: string | null }>();
  const text = String(row?.totalUsd ?? "0");
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  const fraction = (match?.[2] ?? "").padEnd(2, "0").slice(0, 2);
  return {
    totalUsd: match ? `${match[1]}.${fraction}` : "0.00",
    asOfDate: row?.asOfDate ?? null,
  };
}

export function formatCny(fen: number | bigint) {
  const digits = String(fen).padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

export function billPeriod(bill: Bill, locale: Locale = "zh-CN") {
  return bill.startDate === bill.endDate ? bill.startDate : `${bill.startDate} ${locale === "en" ? "to" : "至"} ${bill.endDate}`;
}

const dateOptions: Intl.DateTimeFormatOptions = {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
};
const billDates = {
  "zh-CN": new Intl.DateTimeFormat("zh-CN", dateOptions),
  en: new Intl.DateTimeFormat("en", { ...dateOptions, month: "short" }),
};

export function billTime(date: string, locale: Locale = "zh-CN") {
  return billDates[locale].format(new Date(date));
}

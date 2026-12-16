import "server-only";

import { randomUUID } from "node:crypto";
import { DataValidationError, getAdminStations } from "./db";
import { fingerprint, open, seal } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import { getAssignments } from "./inventory";
import { getRate } from "./market";
import { estimate } from "./money";
import type { Locale } from "./i18n";
import { queueTelegramNotification } from "./telegram-notifications";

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
}

function billingQuote(quote: Omit<BillingQuote, "rate">, rate: string) {
  if (!quote.unitText || !estimate(quote.amount, "1", rate)) return null;
  const { stationId, stationName, quoteId, quoteLabel, unitText, amount } = quote;
  const snapshot = { stationId, stationName, quoteId, quoteLabel, unitText, amount, rate };
  return { ...snapshot, key: JSON.stringify(snapshot) };
}

export async function getBillingQuotes(memberId: string) {
  const assigned = new Set((await getAssignments(memberId)).map((item) => item.stationId));
  const rate = await getRate();
  return (await getAdminStations()).filter((station) => assigned.has(station.id)).flatMap((station) =>
    station.quotes.map((quote) => billingQuote({
      stationId: station.id, stationName: station.name, quoteId: quote.id,
      quoteLabel: quote.label, unitText: quote.unitText, amount: quote.amount,
    }, rate)).filter((quote) => quote !== null),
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
  const station = await db.prepare("SELECT id AS stationId, name AS stationName FROM stations WHERE id = ? FOR SHARE")
    .get<Pick<BillingQuote, "stationId" | "stationName">>(key.stationId);
  if (!station) throw new DataValidationError(changed);
  const row = await db.prepare(`
    SELECT q.id AS quoteId, q.label AS quoteLabel, q.unit_text AS unitText, q.amount
    FROM station_quotes q JOIN inventory_seats i ON i.claimed_station_id = q.station_id
    WHERE q.station_id = ? AND q.id = ? AND i.member_id = ? FOR SHARE
  `).get<Pick<BillingQuote, "quoteId" | "quoteLabel" | "unitText" | "amount">>(station.stationId, key.quoteId, memberId);
  if (!row) throw new DataValidationError(changed);
  // A missing settings row uses the same default as the quote picker.
  await db.prepare("SELECT id FROM market_settings WHERE id = 1 FOR SHARE").get();
  const quote = billingQuote({ ...station, ...row }, await getRate());
  if (!quote || quote.key !== quoteKey) throw new DataValidationError(changed);
  return quote;
}

function validDate(value: string) {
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

export async function createBill(input: {
  memberId: string; quoteKey: string; startDate: string; endDate: string; usage: string | null;
}): Promise<string> {
  const { memberId, quoteKey, startDate, endDate, usage } = input;
  if (!validDate(startDate) || !validDate(endDate) || endDate < startDate) {
    throw new DataValidationError("请选择有效账期，结束日不得早于开始日。");
  }
  const db = getDatabase();
  return await db.transaction(async () => {
    // Under READ COMMITTED an empty overlap query locks no gap. Serialize on the member instead.
    const member = await db.prepare("SELECT id FROM members WHERE id = ? FOR UPDATE").get(memberId);
    if (!member) throw new DataValidationError("成员不存在。");
    const quote = await currentQuote(memberId, quoteKey);
    const overlap = "该成员在此号台、报价下已有重叠账期，请核对原账单。";
    // The station editor may regenerate quote IDs when prices change.
    const duplicate = await db.prepare(`
      SELECT 1 FROM billing_records WHERE member_id = ? AND station_id = ?
        AND (quote_id = ? OR quote_label COLLATE utf8mb4_0900_as_ci = ?)
        AND start_date <= ? AND end_date >= ? LIMIT 1
    `).get(memberId, quote.stationId, quote.quoteId, quote.quoteLabel, endDate, startDate);
    if (duplicate) throw new DataValidationError(overlap);

    const totals = usage === null ? null : calculate(quote.amount, usage, quote.rate);
    const id = randomUUID();
    const now = new Date().toISOString();
    // The complete snapshot survives quote edits and station removal.
    await db.prepare(`
      INSERT INTO billing_records (id, member_id, station_id, station_name, quote_id, quote_label,
        unit_text, amount, rate, start_date, end_date, usage_units, cny_fen, usdt, created_at, verified_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, memberId, quote.stationId, quote.stationName, quote.quoteId, quote.quoteLabel,
      quote.unitText, quote.amount, quote.rate, startDate, endDate, totals?.usageUnits ?? null,
      totals?.cnyFen ?? null, totals?.usdt ?? null, now, totals ? now : null)
      .catch((error) => duplicateError(error, overlap));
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

export async function getMemberBills(memberId: string): Promise<Bill[]> {
  const rows = await getDatabase().prepare(`${selectBills} WHERE member_id = ? ORDER BY end_date DESC, created_at DESC, id DESC`)
    .all<BillRow>(memberId);
  return rows.map(toBill);
}

export async function getAdminBills(): Promise<Bill[]> {
  const rows = await getDatabase().prepare(`${selectBills} ORDER BY paid_at IS NOT NULL, created_at DESC, id DESC`).all<BillRow>();
  return rows.map(toBill);
}

export async function getBillingStats(): Promise<{ usage: number; updatedAt: string | null }> {
  // Sum integers and scale as DECIMAL before converting once for display.
  const row = await getDatabase().prepare(`
    SELECT COALESCE(SUM(usage_units), 0) * 0.0001 AS totalUsage, MAX(verified_at) AS updatedAt
    FROM billing_records WHERE verified_at IS NOT NULL
  `).get<{ totalUsage: number | string; updatedAt: string | null }>();
  return { usage: Number(row?.totalUsage ?? 0), updatedAt: row?.updatedAt ?? null };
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

import "server-only";

import { randomUUID } from "node:crypto";
import { DataValidationError, getAdminStations, getDatabase } from "./db";
import { getAssignments } from "./inventory";
import { getRate } from "./market";
import { listMembers } from "./members";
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

let initialized: ReturnType<typeof getDatabase> | undefined;

function ledger() {
  const db = getDatabase();
  if (initialized === db) return db;
  // Historical statements must survive quote edits and station removal.
  db.exec(`
    CREATE TABLE IF NOT EXISTS billing_records (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      station_id TEXT NOT NULL,
      station_name TEXT NOT NULL,
      quote_id TEXT NOT NULL,
      quote_label TEXT NOT NULL,
      unit_text TEXT NOT NULL,
      amount TEXT NOT NULL,
      rate TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL CHECK (end_date >= start_date),
      usage_units INTEGER CHECK (usage_units >= 0),
      cny_fen INTEGER CHECK (cny_fen >= 0),
      usdt TEXT,
      receipt TEXT UNIQUE,
      created_at TEXT NOT NULL,
      verified_at TEXT,
      paid_at TEXT,
      UNIQUE (member_id, station_id, quote_id, start_date, end_date),
      CHECK ((verified_at IS NULL) = (usage_units IS NULL)
         AND (verified_at IS NULL) = (cny_fen IS NULL)
         AND (verified_at IS NULL) = (usdt IS NULL)),
      CHECK ((paid_at IS NULL AND receipt IS NULL) OR
             (paid_at IS NOT NULL AND verified_at IS NOT NULL AND receipt IS NOT NULL AND length(trim(receipt)) > 0))
    );
  `);
  initialized = db;
  return db;
}

export function getBillingQuotes(memberId: string) {
  const assigned = new Set(getAssignments(memberId).map((item) => item.stationId));
  const rate = getRate();
  return getAdminStations().filter((station) => assigned.has(station.id)).flatMap((station) =>
    station.quotes.filter((quote) => quote.unitText && estimate(quote.amount, "1", rate)).map((quote) => {
      const snapshot: BillingQuote = {
        stationId: station.id, stationName: station.name, quoteId: quote.id,
        quoteLabel: quote.label, unitText: quote.unitText, amount: quote.amount, rate,
      };
      // Recompute and compare on submit; never trust a price or rate from the browser.
      return { ...snapshot, key: JSON.stringify(snapshot) };
    }),
  );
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

export function createBill(input: {
  memberId: string; quoteKey: string; startDate: string; endDate: string; usage: string | null;
}): string {
  const { memberId, quoteKey, startDate, endDate, usage } = input;
  if (!validDate(startDate) || !validDate(endDate) || endDate < startDate) {
    throw new DataValidationError("请选择有效账期，结束日不得早于开始日。");
  }
  const db = ledger();
  return db.transaction(() => {
    if (!listMembers().some((member) => member.id === memberId)) throw new DataValidationError("成员不存在。");
    const quote = getBillingQuotes(memberId).find((item) => item.key === quoteKey);
    if (!quote) throw new DataValidationError("号台分配、报价或汇率已变更，请刷新后重新选择。");
    // The station editor may regenerate quote IDs when prices change.
    const duplicate = db.prepare(`
      SELECT 1 FROM billing_records WHERE member_id = ? AND station_id = ?
        AND (quote_id = ? OR quote_label = ? COLLATE NOCASE)
        AND start_date <= ? AND end_date >= ?
    `).get(memberId, quote.stationId, quote.quoteId, quote.quoteLabel, endDate, startDate);
    if (duplicate) throw new DataValidationError("该成员在此号台、报价下已有重叠账期，请核对原账单。");

    const totals = usage === null ? null : calculate(quote.amount, usage, quote.rate);
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO billing_records (id, member_id, station_id, station_name, quote_id, quote_label,
        unit_text, amount, rate, start_date, end_date, usage_units, cny_fen, usdt, created_at, verified_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, memberId, quote.stationId, quote.stationName, quote.quoteId, quote.quoteLabel,
      quote.unitText, quote.amount, quote.rate, startDate, endDate, totals?.usageUnits ?? null,
      totals?.cnyFen ?? null, totals?.usdt ?? null, now, totals ? now : null);
    queueTelegramNotification(memberId, totals ? "bill-verified" : "bill-created", id);
    return id;
  }).immediate();
}

export function verifyBill(memberId: string, id: string, usage: string) {
  const db = ledger();
  const snapshot = db.prepare(`
    SELECT amount, rate FROM billing_records WHERE member_id = ? AND id = ? AND verified_at IS NULL
  `).get(memberId, id) as Pick<BillingQuote, "amount" | "rate"> | undefined;
  if (!snapshot) throw new DataValidationError("待核账单不存在或已核定，请刷新。");
  const totals = calculate(snapshot.amount, usage, snapshot.rate);
  db.transaction(() => {
    const result = db.prepare(`
      UPDATE billing_records SET usage_units = ?, cny_fen = ?, usdt = ?, verified_at = ?
      WHERE member_id = ? AND id = ? AND verified_at IS NULL
    `).run(totals.usageUnits, totals.cnyFen, totals.usdt, new Date().toISOString(), memberId, id);
    if (!result.changes) throw new DataValidationError("账单已核定，请勿重复操作。");
    queueTelegramNotification(memberId, "bill-verified", id);
  }).immediate();
}

export function markBillPaid(memberId: string, id: string, receipt: string) {
  const reference = receipt.trim();
  if (!reference || reference.length > 160 || /[\r\n\t]/.test(reference)) {
    throw new DataValidationError("请填写真实付款回执号，限单行 160 字以内。");
  }
  const db = ledger();
  db.transaction(() => {
    const result = db.prepare(`
      UPDATE billing_records SET receipt = ?, paid_at = ?
      WHERE member_id = ? AND id = ? AND verified_at IS NOT NULL AND paid_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM billing_records WHERE receipt = ?)
    `).run(reference, new Date().toISOString(), memberId, id, reference);
    if (!result.changes) throw new DataValidationError("账单不是已核待付状态，或该回执已登记。");
    queueTelegramNotification(memberId, "bill-paid", id);
  }).immediate();
}

const selectBills = `
  SELECT id, member_id AS memberId, station_id AS stationId, station_name AS stationName,
    quote_id AS quoteId, quote_label AS quoteLabel, unit_text AS unitText, amount, rate,
    start_date AS startDate, end_date AS endDate, usage_units / 10000.0 AS usage,
    cny_fen AS cnyFen, usdt, receipt, created_at AS createdAt, verified_at AS verifiedAt, paid_at AS paidAt,
    CASE WHEN paid_at IS NOT NULL THEN 'paid' WHEN verified_at IS NOT NULL THEN 'verified' ELSE 'pending' END AS status
  FROM billing_records`;

export function getMemberBills(memberId: string): Bill[] {
  return ledger().prepare(`${selectBills} WHERE member_id = ? ORDER BY end_date DESC, created_at DESC`).all(memberId) as Bill[];
}

export function getAdminBills(): Bill[] {
  return ledger().prepare(`${selectBills} ORDER BY paid_at IS NOT NULL, created_at DESC`).all() as Bill[];
}

export function getBillingStats(): { usage: number; updatedAt: string | null } {
  return ledger().prepare(`
    SELECT COALESCE(SUM(usage_units), 0) / 10000.0 AS usage, MAX(verified_at) AS updatedAt
    FROM billing_records WHERE verified_at IS NOT NULL
  `).get() as { usage: number; updatedAt: string | null };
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

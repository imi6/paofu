import "server-only";
import { randomUUID } from "node:crypto";
import QRCode from "qrcode";
import { DataValidationError } from "./db";
import { open, seal } from "./field-vault.cjs";
import { addKnifeUsd, canonicalKnifeUsd, remainingKnifeUsd, wholeKnifeUsd } from "./knife-usd";
import { getDatabase } from "./mysql";
import { isPayoutDestination, payoutPatterns, type PayoutDestination } from "./payout-method";
import {
  canonicalSettlementPrice,
  isValidCnyAmount,
  priceSettlementInterval,
  stationManagedSettlementPrice,
  type SettlementQuote,
  type SettlementSegment,
} from "./settlement-pricing-math";
import {
  summarizeWithdrawals,
  withdrawalTotalUsd,
  type WithdrawalHistoryLike,
  type WithdrawalRecordLike,
  type WithdrawalTotals,
} from "./withdrawal-summary";
import { cnyToUsdAmount } from "./settlement-pricing-math";
import { readRateTable, resolveRate, type RateTable } from "./market-admin";
import { getMemberSettlementMethod, getMemberSettlementMethods } from "./settlement-method";
import {
  beijingDayBounds,
  DEFAULT_WITHDRAWAL_DAILY_LIMIT,
  normalizeWithdrawalDailyLimit,
  WithdrawalDailyLimitError,
} from "./withdrawal-daily-limit";
import { applyDueQuoteSchedules } from "./quote-schedule";
import { applyDueRateSchedules } from "./market-admin";

export type WithdrawalStatus = "pending" | "approved" | "rejected";

export type WithdrawalRequest = {
  id: string;
  memberId: string;
  memberName: string;
  stationId: string;
  stationName: string;
  accountMasked: string;
  /** Full bound account snapshot; null only for older requests without one. */
  accountId: string | null;
  amountUsd: string;
  totalUsd: string;
  settledUsd: string;
  status: WithdrawalStatus;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  rejectionReason: string | null;
  payout: PayoutDestination | null;
  /** CNY payable snapshotted when the request was created; null when no settlement price applied. */
  payableCny: string | null;
  payableSegments: SettlementSegment[];
  /** CNY-per-USDT rate snapshotted when the request was created; null for older requests. */
  payableRate: string | null;
};

export type WithdrawalInput = {
  stationName: string;
  accountMasked: string;
  accountId: string;
  totalUsd: string;
  settledUsd: string;
  payout: PayoutDestination;
  payoutQr?: { bytes: Buffer; type: string } | null;
};

type Row = {
  id: string;
  memberId: string;
  memberName?: string | null;
  stationId: string;
  stationName: string;
  accountMasked: string;
  accountBox?: Buffer | null;
  amountUsd: string;
  totalUsd: string;
  settledUsd: string;
  status: string;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  rejectionReason?: string | null;
  payoutBox?: Buffer | null;
  amountCny?: string | null;
  payableBreakdown?: string | null;
  payableRate?: string | null;
};

const invalid = "提现申请无效。";
const statuses: WithdrawalStatus[] = ["pending", "approved", "rejected"];
const qrTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const maxQrBytes = 2 * 1024 * 1024;
const columnsFrom = `SELECT r.id, r.member_id AS memberId, m.name AS memberName, r.station_id AS stationId,
  r.station_name AS stationName, r.account_masked AS accountMasked, a.account_box AS accountBox,
  r.amount_usd AS amountUsd, r.total_usd AS totalUsd, r.settled_usd AS settledUsd, r.status, r.created_at AS createdAt,
  r.reviewed_at AS reviewedAt, r.reviewed_by AS reviewedBy, rr.reason AS rejectionReason, d.details_box AS payoutBox,
  p.amount_cny AS amountCny, p.breakdown_json AS payableBreakdown, wr.rate AS payableRate
  FROM member_withdrawal_requests r JOIN members m ON m.id=r.member_id
  LEFT JOIN member_withdrawal_accounts a ON a.request_id=r.id
  LEFT JOIN member_withdrawal_payouts d ON d.request_id=r.id
  LEFT JOIN member_withdrawal_payables p ON p.request_id=r.id
  LEFT JOIN member_withdrawal_rates wr ON wr.request_id=r.id
  LEFT JOIN member_withdrawal_rejection_reasons rr ON rr.request_id=r.id`;

function payoutContext(requestId: string, field: "payout" | "qr") {
  return JSON.stringify(["withdrawal", requestId, field]);
}

function accountContext(requestId: string, memberId: string) {
  return JSON.stringify(["withdrawal-account", requestId, memberId]);
}

function readAccount(requestId: string, memberId: string, box: unknown): string | null {
  if (box === null || box === undefined) return null;
  if (!(box instanceof Uint8Array)) throw new Error("Invalid withdrawal account");
  const bytes = open(Buffer.from(box), accountContext(requestId, memberId));
  try {
    const value = bytes.toString("utf8");
    return checkText(value, 255) ? value : null;
  } finally {
    bytes.fill(0);
  }
}

function readPayout(requestId: string, box: unknown): PayoutDestination | null {
  if (box === null || box === undefined) return null;
  if (!(box instanceof Uint8Array)) throw new Error("Invalid withdrawal payout");
  const bytes = open(Buffer.from(box), payoutContext(requestId, "payout"));
  const parsed: unknown = JSON.parse(bytes.toString("utf8"));
  if (!isPayoutDestination(parsed)) throw new Error("Invalid withdrawal payout");
  return parsed;
}

function readPayable(row: Row): { amountCny: string | null; segments: SettlementSegment[] } {
  if (!isValidCnyAmount(row.amountCny)) return { amountCny: null, segments: [] };
  const segments: SettlementSegment[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.payableBreakdown ?? "[]");
  } catch {
    parsed = [];
  }
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const value = item as Record<string, unknown>;
      if (typeof value.fromUsd !== "string" || typeof value.toUsd !== "string" || typeof value.usd !== "string" ||
          typeof value.priceCny !== "string" || !isValidCnyAmount(value.cny)) continue;
      if (!canonicalKnifeUsd(value.fromUsd) || !canonicalKnifeUsd(value.toUsd) || !canonicalKnifeUsd(value.usd) ||
          !canonicalSettlementPrice(value.priceCny)) continue;
      segments.push({
        fromUsd: value.fromUsd, toUsd: value.toUsd, usd: value.usd,
        priceCny: value.priceCny, cny: value.cny,
      });
    }
  }
  return { amountCny: row.amountCny, segments };
}

function checkId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && !/[\s\0]/.test(value);
}

function checkText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
}

function readAmount(value: unknown): string {
  const amount = typeof value === "string" ? canonicalKnifeUsd(value) : null;
  if (!amount) throw new Error("Invalid withdrawal amount");
  return amount;
}

function units(value: string): bigint {
  const match = /^(\d{1,12})\.(\d{4})$/.exec(value);
  if (!match) throw new Error("Invalid withdrawal amount");
  return BigInt(match[1]) * 10_000n + BigInt(match[2]);
}

function formatUnits(value: bigint): string {
  return `${value / 10_000n}.${String(value % 10_000n).padStart(4, "0")}`;
}

function readStatus(value: unknown): WithdrawalStatus {
  return statuses.find(status => status === value) ?? (() => { throw new Error("Invalid withdrawal status"); })();
}

function toRecord(row: Row): WithdrawalRequest {
  const payable = readPayable(row);
  return {
    id: row.id,
    memberId: row.memberId,
    memberName: row.memberName ?? "",
    stationId: row.stationId,
    stationName: row.stationName,
    accountMasked: row.accountMasked,
    accountId: readAccount(row.id, row.memberId, row.accountBox),
    amountUsd: readAmount(row.amountUsd),
    totalUsd: readAmount(row.totalUsd),
    settledUsd: readAmount(row.settledUsd),
    status: readStatus(row.status),
    createdAt: row.createdAt,
    reviewedAt: row.reviewedAt ?? null,
    reviewedBy: row.reviewedBy ?? null,
    rejectionReason: row.rejectionReason ?? null,
    payout: readPayout(row.id, row.payoutBox),
    payableCny: payable.amountCny,
    payableSegments: payable.segments,
    payableRate: typeof row.payableRate === "string" && /^\d+(?:\.\d{1,6})?$/.test(row.payableRate) && /[1-9]/.test(row.payableRate)
      ? row.payableRate : null,
  };
}

/** Creates a pending withdrawal request for the amount currently available on one seat. */
export async function createWithdrawalRequest(memberId: string, stationId: string, input: WithdrawalInput): Promise<WithdrawalRequest> {
  if (!checkId(memberId) || !checkId(stationId) || !input || typeof input !== "object") throw new DataValidationError(invalid);
  if (!checkText(input.stationName, 255) || !checkText(input.accountMasked, 255) || !checkText(input.accountId, 255)) {
    throw new DataValidationError(invalid);
  }
  if (!isPayoutDestination(input.payout)) throw new DataValidationError(invalid);
  const qr = input.payout.method === "alipay" || input.payout.method === "wechat" ? input.payoutQr : null;
  if (qr !== null && qr !== undefined) {
    if (!(qr.bytes instanceof Uint8Array) || qr.bytes.length === 0 || qr.bytes.length > maxQrBytes ||
        !qrTypes.has(qr.type)) throw new DataValidationError(invalid);
  } else if (input.payout.method === "alipay" || input.payout.method === "wechat") {
    throw new DataValidationError(invalid);
  }
  let totalUsd: string;
  let settledUsd: string;
  try {
    totalUsd = readAmount(input.totalUsd);
    settledUsd = readAmount(input.settledUsd);
  } catch {
    throw new DataValidationError(invalid);
  }
  const availableUsd = remainingKnifeUsd(totalUsd, settledUsd);
  const amountUsd = availableUsd ? wholeKnifeUsd(availableUsd) : null;
  if (!amountUsd || amountUsd === "0.0000") throw new DataValidationError(invalid);
  const quoteTotalUsd = addKnifeUsd(settledUsd, amountUsd);
  if (!quoteTotalUsd) throw new DataValidationError(invalid);

  const db = getDatabase();
  return db.transaction(async () => {
    const member = await db.prepare("SELECT id, name FROM members WHERE id=? FOR UPDATE")
      .get<{ id: string; name: string }>(memberId);
    if (!member) throw new DataValidationError(invalid);
    const seat = await db.prepare(`SELECT 1 FROM inventory_seats
      WHERE member_id=? AND claimed_station_id=? FOR UPDATE`).get(memberId, stationId);
    if (!seat) throw new DataValidationError(invalid);
    const withdrawalSetting = await db.prepare(`SELECT enabled FROM station_withdrawal_settings
      WHERE station_id=? FOR UPDATE`).get<{ enabled: number | boolean }>(stationId);
    if (withdrawalSetting && !Boolean(withdrawalSetting.enabled)) {
      throw new DataValidationError("该号台已关闭站内提现。");
    }
    const pending = await db.prepare(`SELECT id FROM member_withdrawal_requests
      WHERE member_id=? AND station_id=? AND status='pending' LIMIT 1 FOR UPDATE`).get(memberId, stationId);
    if (pending) throw new DataValidationError(invalid);

    const stationLimit = await db.prepare(`SELECT daily_limit AS dailyLimit FROM station_withdrawal_limits
      WHERE station_id=? FOR UPDATE`).get<{ dailyLimit: number | string | null }>(stationId);
    let dailyLimit: number;
    if (stationLimit && stationLimit.dailyLimit !== null && stationLimit.dailyLimit !== undefined) {
      dailyLimit = normalizeWithdrawalDailyLimit(Number(stationLimit.dailyLimit));
    } else {
      const limitRow = await db.prepare("SELECT daily_limit AS dailyLimit FROM withdrawal_daily_settings WHERE id=1")
        .get<{ dailyLimit: number | string }>();
      dailyLimit = limitRow ? normalizeWithdrawalDailyLimit(Number(limitRow.dailyLimit)) : DEFAULT_WITHDRAWAL_DAILY_LIMIT;
    }
    const day = beijingDayBounds();
    const todayRow = await db.prepare(`SELECT COUNT(*) AS total FROM member_withdrawal_requests
      WHERE member_id=? AND station_id=? AND created_at>=? AND created_at<?`)
      .get<{ total: number | string }>(memberId, stationId, day.start, day.end);
    if (Number(todayRow?.total ?? 0) >= dailyLimit) throw new WithdrawalDailyLimitError(dailyLimit);

    // Apply any due price/rate switches before quoting so the request uses the latest price and rate.
    await applyDueQuoteSchedules();
    await applyDueRateSchedules();

    const quoteRows = await db.prepare(`SELECT amount, unit_text AS unitText, label, sort_order AS sortOrder, id
      FROM station_quotes WHERE station_id=? ORDER BY sort_order, id`)
      .all<{ amount: string; unitText: string; label: string; sortOrder: number; id: string }>(stationId);
    let fallbackPrice = stationManagedSettlementPrice(quoteRows);
    if (!fallbackPrice) {
      const priceRow = await db.prepare(`SELECT price_cny FROM station_settlement_prices
        WHERE station_id=? FOR UPDATE`).get<{ price_cny: string }>(stationId);
      fallbackPrice = priceRow ? canonicalSettlementPrice(priceRow.price_cny) : null;
    }
    const tierRows = await db.prepare(`SELECT from_usd AS fromUsd, price_cny AS priceCny
      FROM member_settlement_price_tiers WHERE member_id=? AND station_id=?`)
      .all<{ fromUsd: string; priceCny: string }>(memberId, stationId);
    const payable: SettlementQuote | null = priceSettlementInterval({
      settledUsd,
      totalUsd: quoteTotalUsd,
      tiers: tierRows.map(row => ({ fromUsd: row.fromUsd, priceCny: row.priceCny })),
      fallbackPrice,
    });

    const method = await getMemberSettlementMethod(memberId);
    if (!method) throw new DataValidationError("请先在账单页选择结算方式，选择后 7 天内有效。");
    const rateTable = await readRateTable();
    const payableRate = resolveRate(rateTable, stationId, method);
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const payoutBox = seal(JSON.stringify(input.payout), payoutContext(id, "payout"));
    const qrBox = qr ? seal(Buffer.from(qr.bytes), payoutContext(id, "qr")) : null;
    try {
      await db.prepare(`INSERT INTO member_withdrawal_requests
        (id, member_id, station_id, station_name, account_masked, amount_usd, total_usd, settled_usd,
         status, created_at, reviewed_at, reviewed_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL, NULL)`)
        .run(id, memberId, stationId, input.stationName, input.accountMasked, amountUsd, totalUsd, settledUsd, createdAt);
      await db.prepare(`INSERT INTO member_withdrawal_accounts (request_id, member_id, account_box, created_at)
        VALUES (?, ?, ?, ?)`)
        .run(id, memberId, seal(input.accountId, accountContext(id, memberId)), createdAt);
      await db.prepare(`INSERT INTO member_withdrawal_payouts
        (request_id, member_id, method, details_box, qr_box, qr_type, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(id, memberId, input.payout.method, payoutBox, qrBox, qr ? qr.type : null, createdAt);
      if (payable) {
        await db.prepare(`INSERT INTO member_withdrawal_payables
          (request_id, member_id, amount_cny, breakdown_json, created_at) VALUES (?, ?, ?, ?, ?)`)
          .run(id, memberId, payable.amountCny, JSON.stringify(payable.segments), createdAt);
      }
      await db.prepare(`INSERT INTO member_withdrawal_rates (request_id, rate, created_at) VALUES (?, ?, ?)`)
        .run(id, payableRate, createdAt);
    } catch {
      throw new DataValidationError(invalid);
    }
    return {
      id, memberId, memberName: member.name, stationId, stationName: input.stationName,
      accountMasked: input.accountMasked, accountId: input.accountId, amountUsd, totalUsd, settledUsd,
      status: "pending" as const, createdAt, reviewedAt: null, reviewedBy: null, rejectionReason: null, payout: input.payout,
      payableCny: payable?.amountCny ?? null, payableSegments: payable?.segments ?? [], payableRate,
    };
  });
}

/**
 * Older withdrawal requests predate rate snapshots. Freeze the rate they currently resolve to
 * once, so later rate changes never alter historical 应结 U.
 */
export async function freezeMissingWithdrawalRates(): Promise<void> {
  const db = getDatabase();
  const missing = await db.prepare(`
    SELECT r.id, r.member_id AS memberId, r.station_id AS stationId, r.created_at AS createdAt
    FROM member_withdrawal_requests r
    JOIN member_withdrawal_payables p ON p.request_id = r.id
    LEFT JOIN member_withdrawal_rates wr ON wr.request_id = r.id
    WHERE wr.request_id IS NULL AND p.amount_cny IS NOT NULL
    ORDER BY r.created_at ASC, r.id ASC
    LIMIT 500
  `).all<{ id: string; memberId: string; stationId: string; createdAt: string }>();
  if (!missing.length) return;
  const [rateTable, methods] = await Promise.all([
    readRateTable(),
    getMemberSettlementMethods(missing.map(row => row.memberId)),
  ]);
  for (const row of missing) {
    const rate = resolveRate(rateTable, row.stationId, methods.get(row.memberId));
    await db.prepare(`INSERT IGNORE INTO member_withdrawal_rates (request_id, rate, created_at) VALUES (?, ?, ?)`)
      .run(row.id, rate, row.createdAt || new Date().toISOString());
  }
}

export async function getMemberWithdrawalRequests(memberId: string): Promise<WithdrawalRequest[]> {
  if (!checkId(memberId)) throw new DataValidationError(invalid);
  await freezeMissingWithdrawalRates();
  const rows = await getDatabase().prepare(`${columnsFrom}
    WHERE r.member_id=? ORDER BY r.created_at DESC, r.id DESC LIMIT 100`).all<Row>(memberId);
  return rows.map(toRecord);
}

async function legacyBindingAccount(memberId: string, stationId: string): Promise<string | null> {
  const row = await getDatabase().prepare(`SELECT id, member_id AS memberId, station_id AS stationId, account_box AS accountBox
    FROM station_bindings WHERE member_id=? AND station_id=? AND status='approved'
    ORDER BY reviewed_at DESC, created_at DESC LIMIT 1`)
    .get<{ id: string; memberId: string; stationId: string; accountBox: Buffer | null }>(memberId, stationId);
  if (!row?.accountBox) return null;
  const bytes = open(Buffer.from(row.accountBox), JSON.stringify(["station-binding", row.id, row.memberId, row.stationId]));
  try {
    const value = bytes.toString("utf8");
    return checkText(value, 255) ? value : null;
  } finally {
    bytes.fill(0);
  }
}

/** Returns the requested station filter, or null when it is absent or invalid. */
export function normalizeWithdrawalStation(value: unknown): string | null {
  return checkId(value) ? value : null;
}

/** Returns the requested member filter, or null when it is absent or invalid. */
export function normalizeWithdrawalMember(value: unknown): string | null {
  return checkId(value) ? value : null;
}

export async function listWithdrawalStations(): Promise<{ id: string; name: string }[]> {
  const rows = await getDatabase().prepare(`SELECT r.station_id AS id, MAX(r.station_name) AS name
    FROM member_withdrawal_requests r GROUP BY r.station_id ORDER BY name, id`).all<{ id: string; name: string }>();
  return rows.filter(row => checkId(row.id)).map(row => ({ id: row.id, name: row.name ?? row.id }));
}

export async function listWithdrawalRequests(status: string, page: number, station?: string | null, member?: string | null) {
  const selected = statuses.includes(status as WithdrawalStatus) ? status as WithdrawalStatus : "all";
  const stationId = normalizeWithdrawalStation(station);
  const memberId = normalizeWithdrawalMember(member);
  if (!Number.isSafeInteger(page) || page < 1 || page > 99_999_999) throw new DataValidationError(invalid);
  await freezeMissingWithdrawalRates();
  const db = getDatabase();
  const conditions: string[] = [];
  const params: string[] = [];
  if (selected !== "all") {
    conditions.push("r.status=?");
    params.push(selected);
  }
  if (stationId) {
    conditions.push("r.station_id=?");
    params.push(stationId);
  }
  if (memberId) {
    conditions.push("r.member_id=?");
    params.push(memberId);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const rows = await db.prepare(`${columnsFrom}
    ${where}
    ORDER BY r.created_at DESC, r.id DESC LIMIT 51 OFFSET ?`)
    .all<Row>(...params, (page - 1) * 50);
  const countRow = await db.prepare(`SELECT COUNT(*) AS count FROM member_withdrawal_requests r
    ${where}`).get<{ count: number | string }>(...params);
  const total = Number(countRow?.count ?? 0);
  const records = rows.slice(0, 50).map(toRecord);
  // Older requests have no account snapshot; fall back to the member's saved binding.
  const legacy = new Map<string, string>();
  for (const record of records) {
    if (record.accountId !== null) continue;
    const key = `${record.memberId}\0${record.stationId}`;
    let account = legacy.get(key);
    if (account === undefined) {
      account = await legacyBindingAccount(record.memberId, record.stationId).catch(() => null) ?? "";
      legacy.set(key, account);
    }
    if (account) record.accountId = account;
  }
  return { records, hasMore: rows.length > 50, total, totalPages: Math.max(1, Math.ceil(total / 50)) };
}

/** All withdrawal requests for the member+platform pairs on the current page, oldest first. */
export async function getWithdrawalHistoryForRecords(
  records: ReadonlyArray<{ memberId: string; stationId: string }>,
): Promise<WithdrawalHistoryLike[]> {
  const byStation = new Map<string, Set<string>>();
  for (const record of records) {
    if (!checkId(record.memberId) || !checkId(record.stationId)) throw new DataValidationError(invalid);
    const members = byStation.get(record.stationId);
    if (members) members.add(record.memberId);
    else byStation.set(record.stationId, new Set([record.memberId]));
  }
  const result: WithdrawalHistoryLike[] = [];
  for (const [stationId, members] of byStation) {
    const ids = [...members];
    const batchSize = 1000;
    for (let i = 0; i < ids.length; i += batchSize) {
      const batch = ids.slice(i, i + batchSize);
      const rows = await getDatabase().prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
        amount_usd AS amountUsd, settled_usd AS settledUsd, status, created_at AS createdAt
        FROM member_withdrawal_requests
        WHERE station_id=? AND member_id IN (${batch.map(() => "?").join(", ")})
        ORDER BY member_id, created_at, id`).all<{
        id: string; memberId: string; stationId: string; amountUsd: string;
        settledUsd: string; status: string; createdAt: string;
      }>(stationId, ...batch);
      for (const row of rows) {
        result.push({
          id: row.id,
          memberId: row.memberId,
          stationId: row.stationId,
          amountUsd: readAmount(row.amountUsd),
          settledUsd: readAmount(row.settledUsd),
          status: readStatus(row.status),
          createdAt: row.createdAt,
        });
      }
    }
  }
  return result;
}

/** Approved/pending/rejected totals grouped by member and by member+platform. */
export async function getWithdrawalTotalsForMembers(memberIds: string[]): Promise<{
  bySeat: Map<string, WithdrawalTotals>;
  byMember: Map<string, WithdrawalTotals>;
}> {
  const ids = [...new Set(memberIds)];
  for (const id of ids) if (!checkId(id)) throw new DataValidationError(invalid);
  const records: WithdrawalRecordLike[] = [];
  const batchSize = 1000;
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize);
    if (!batch.length) continue;
    const rows = await getDatabase().prepare(`SELECT member_id AS memberId, station_id AS stationId,
      amount_usd AS amountUsd, status FROM member_withdrawal_requests
      WHERE member_id IN (${batch.map(() => "?").join(", ")})
      ORDER BY member_id, station_id, created_at`).all<{
      memberId: string; stationId: string; amountUsd: string; status: string;
    }>(...batch);
    for (const row of rows) {
      records.push({
        memberId: row.memberId,
        stationId: row.stationId,
        amountUsd: readAmount(row.amountUsd),
        status: readStatus(row.status),
      });
    }
  }
  return summarizeWithdrawals(records);
}

export async function reviewWithdrawalRequest(
  id: string, decision: "approve" | "reject", actor: string, reason?: string,
): Promise<WithdrawalRequest> {
  const reviewer = typeof actor === "string" ? actor.trim() : "";
  if (!checkId(id) || (decision !== "approve" && decision !== "reject")) throw new DataValidationError(invalid);
  if (!checkText(reviewer, 128)) throw new DataValidationError(invalid);
  const rejectionReason = typeof reason === "string" ? reason.trim() : "";
  if (decision === "reject" && !checkText(rejectionReason, 500)) {
    throw new DataValidationError("请填写拒绝原因，最多 500 个字符。");
  }
  const db = getDatabase();
  return db.transaction(async () => {
    const row = await db.prepare(`${columnsFrom}
      WHERE r.id=? FOR UPDATE`).get<Row>(id);
    if (!row || row.status !== "pending") throw new DataValidationError(invalid);
    const record = toRecord(row);
    const reviewedAt = new Date().toISOString();
    const status: WithdrawalStatus = decision === "approve" ? "approved" : "rejected";
    if (status === "approved") {
      const current = await db.prepare(`SELECT settled_usd FROM member_seat_settlements
        WHERE member_id=? AND station_id=? FOR UPDATE`).get<{ settled_usd: string }>(record.memberId, record.stationId);
      const currentUsd = current ? readAmount(current.settled_usd) : "0.0000";
      const target = units(record.settledUsd) + units(record.amountUsd);
      const next = formatUnits(units(currentUsd) > target ? units(currentUsd) : target);
      await db.prepare(`INSERT INTO member_seat_settlements (member_id, station_id, settled_usd, updated_at)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE settled_usd=VALUES(settled_usd), updated_at=VALUES(updated_at)`)
        .run(record.memberId, record.stationId, next, reviewedAt);
    }
    await db.prepare(`UPDATE member_withdrawal_requests
      SET status=?, reviewed_at=?, reviewed_by=? WHERE id=? AND status='pending'`)
      .run(status, reviewedAt, reviewer, id);
    if (status === "rejected") {
      await db.prepare(`INSERT INTO member_withdrawal_rejection_reasons
        (request_id, member_id, reason, created_at) VALUES (?, ?, ?, ?)`)
        .run(id, record.memberId, rejectionReason, reviewedAt);
    }
    return {
      ...record, status, reviewedAt, reviewedBy: reviewer,
      rejectionReason: status === "rejected" ? rejectionReason : null,
    };
  });
}

export type WalletQrChain = "bsc" | "tron";

/** Generates a QR image for a cold-wallet address so admins can scan it in a wallet app. */
export async function walletQrImage(chain: WalletQrChain, address: unknown): Promise<{ bytes: Buffer; type: string } | null> {
  if (typeof address !== "string" || !address) return null;
  const valid = chain === "tron" ? payoutPatterns.tronAddress.test(address) : payoutPatterns.bscAddress.test(address);
  if (!valid) return null;
  const bytes = await QRCode.toBuffer(address, { type: "png", width: 360, margin: 4, errorCorrectionLevel: "M" });
  return { bytes, type: "image/png" };
}

/** Generates a QR image for the wallet address snapshotted on a withdrawal request. */
export async function getWithdrawalWalletQr(requestId: string, chain: WalletQrChain): Promise<{ bytes: Buffer; type: string } | null> {
  if (!checkId(requestId) || (chain !== "bsc" && chain !== "tron")) return null;
  const row = await getDatabase().prepare(`SELECT details_box AS detailsBox
    FROM member_withdrawal_payouts WHERE request_id=? AND method='wallet'`).get<{ detailsBox: Buffer | null }>(requestId);
  if (!row || row.detailsBox === null) return null;
  const payout = readPayout(requestId, row.detailsBox);
  if (!payout || payout.method !== "wallet") return null;
  return await walletQrImage(chain, chain === "tron" ? payout.tronAddress : payout.bscAddress);
}

/** Decrypts the QR image snapshot attached to an Alipay or WeChat withdrawal request. */
export async function getWithdrawalPayoutQr(requestId: string): Promise<{ bytes: Buffer; type: string } | null> {
  if (!checkId(requestId)) return null;
  const row = await getDatabase().prepare(`SELECT qr_box AS qrBox, qr_type AS qrType
    FROM member_withdrawal_payouts WHERE request_id=? AND method IN ('alipay','wechat')`).get<{ qrBox: Buffer | null; qrType: string | null }>(requestId);
  if (!row || row.qrBox === null || !row.qrType || !qrTypes.has(row.qrType)) return null;
  const bytes = open(Buffer.from(row.qrBox), payoutContext(requestId, "qr"));
  return { bytes, type: row.qrType };
}

/** Masks a member display name for the public withdrawal records page. */
export function maskPublicMemberName(name: string): string {
  const chars = Array.from((name ?? "").trim());
  if (!chars.length) return "***";
  if (chars.length === 1) return `${chars[0]}***`;
  if (chars.length <= 3) return `${chars[0]}***`;
  return `${chars[0]}***${chars[chars.length - 1]}`;
}

export type PublicApprovedWithdrawal = {
  id: string;
  memberName: string;
  stationId: string;
  stationName: string;
  amountUsd: string;
  payableUsd: string;
  totalWithdrawnUsd: string;
  createdAt: string;
};

export const PUBLIC_WITHDRAWAL_PAGE_SIZE = 20;

function payableBelowLimit(payableUsd: string, limitCents: bigint): boolean {
  const match = /^(\d+)\.(\d{2})$/.exec(payableUsd);
  if (!match) return false;
  return BigInt(match[1]) * 100n + BigInt(match[2]) < limitCents;
}

/**
 * Approved withdrawal requests whose 应结 U is below 1000, newest first.
 * Only the fields shown on the public page are returned; member names are masked.
 */
export async function listPublicApprovedWithdrawals(
  page: number,
  rates: RateTable,
  limitUsd = 1000n,
): Promise<{
  records: PublicApprovedWithdrawal[];
  total: number;
  page: number;
  pageCount: number;
}> {
  if (!Number.isSafeInteger(page) || page < 1 || page > 99_999_999) throw new DataValidationError(invalid);
  await freezeMissingWithdrawalRates();
  const rows = await getDatabase().prepare(`
    SELECT r.id, r.member_id AS memberId, m.name AS memberName, r.station_id AS stationId,
           r.station_name AS stationName, r.amount_usd AS amountUsd, r.settled_usd AS settledUsd,
           r.created_at AS createdAt, p.amount_cny AS amountCny, wr.rate AS payableRate
    FROM member_withdrawal_requests r
    JOIN members m ON m.id = r.member_id
    JOIN member_withdrawal_payables p ON p.request_id = r.id
    LEFT JOIN member_withdrawal_rates wr ON wr.request_id = r.id
    WHERE r.status = 'approved'
    ORDER BY r.created_at DESC, r.id DESC
  `).all<{
    id: string; memberId: string; memberName: string; stationId: string; stationName: string;
    amountUsd: string; settledUsd: string; createdAt: string; amountCny: string; payableRate: string | null;
  }>();
  const methods = await getMemberSettlementMethods(rows.map(row => row.memberId));
  const limitCents = limitUsd * 100n;
  const filtered: Array<{
    id: string; memberId: string; memberName: string; stationId: string; stationName: string;
    amountUsd: string; settledUsd: string; payableUsd: string; createdAt: string;
  }> = [];
  for (const row of rows) {
    const rate = row.payableRate || resolveRate(rates, row.stationId, methods.get(row.memberId));
    const payableUsd = cnyToUsdAmount(row.amountCny, rate);
    if (!payableUsd || !payableBelowLimit(payableUsd, limitCents)) continue;
    filtered.push({
      id: row.id,
      memberId: row.memberId,
      memberName: row.memberName,
      stationId: row.stationId,
      stationName: row.stationName,
      amountUsd: readAmount(row.amountUsd),
      settledUsd: readAmount(row.settledUsd),
      payableUsd,
      createdAt: row.createdAt,
    });
  }
  const total = filtered.length;
  const pageCount = Math.max(1, Math.ceil(total / PUBLIC_WITHDRAWAL_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * PUBLIC_WITHDRAWAL_PAGE_SIZE;
  const paged = filtered.slice(start, start + PUBLIC_WITHDRAWAL_PAGE_SIZE);
  return {
    records: paged.map(row => ({
      id: row.id,
      memberName: maskPublicMemberName(row.memberName),
      stationId: row.stationId,
      stationName: row.stationName,
      amountUsd: row.amountUsd,
      payableUsd: row.payableUsd,
      totalWithdrawnUsd: withdrawalTotalUsd(row.settledUsd, row.amountUsd) ?? "0.0000",
      createdAt: row.createdAt,
    })),
    total,
    page: currentPage,
    pageCount,
  };
}

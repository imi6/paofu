import "server-only";
import { cnyToUsdAmount } from "./settlement-pricing-math";
import { getDatabase } from "./mysql";
import { readRate } from "./market-admin";
import {
  formatSupplierVolumeUnits,
  normalizeSupplierVolumeInput,
  parseSupplierVolumeUnits,
} from "./supplier-volume";

const SETTLEMENT_U_ROW_ID = 1;

/** Normalizes a manually entered settlement U amount to 4 decimal places. */
export function normalizeSettlementUInput(value: string): string | null {
  return normalizeSupplierVolumeInput(value);
}

export async function getCustomSettlementU(): Promise<{ totalUsd: string; updatedAt: string | null }> {
  const row = await getDatabase().prepare(`
    SELECT custom_units AS totalUnits, updated_at AS updatedAt
    FROM settlement_u_totals WHERE id = ?
  `).get<{ totalUnits: string | number; updatedAt: string | null }>(SETTLEMENT_U_ROW_ID);
  const total = BigInt(String(row?.totalUnits ?? "0"));
  return {
    totalUsd: formatSupplierVolumeUnits(total),
    updatedAt: row?.updatedAt ?? null,
  };
}

export async function setCustomSettlementU(value: string): Promise<string> {
  const normalized = normalizeSettlementUInput(value);
  const units = normalized ? parseSupplierVolumeUnits(normalized) : null;
  if (!normalized || units === null) throw new TypeError("Invalid settlement U amount");
  const now = new Date().toISOString();
  await getDatabase().prepare(`
    INSERT INTO settlement_u_totals (id, custom_units, updated_at)
    VALUES (?, ?, ?)
    ON DUPLICATE KEY UPDATE custom_units = VALUES(custom_units), updated_at = VALUES(updated_at)
  `).run(SETTLEMENT_U_ROW_ID, units.toString(), now);
  return normalized;
}

/** Total 应结 U cents across all approved withdrawal requests, converted at the site rate. */
async function getApprovedWithdrawalSettlementCents(rate: string): Promise<bigint> {
  const rows = await getDatabase().prepare(`
    SELECT p.amount_cny AS amountCny
    FROM member_withdrawal_requests r
    JOIN member_withdrawal_payables p ON p.request_id = r.id
    WHERE r.status = 'approved'
  `).all<{ amountCny: string }>();
  let total = 0n;
  for (const row of rows) {
    const usd = cnyToUsdAmount(row.amountCny, rate);
    if (!usd) continue;
    const [whole, cents] = usd.split(".");
    total += BigInt(whole) * 100n + BigInt(cents);
  }
  return total;
}

export async function getSettlementUTotal(): Promise<{
  totalUsd: string;
  customUsd: string;
  withdrawalUsd: string;
  updatedAt: string | null;
}> {
  const [custom, rate] = await Promise.all([
    getCustomSettlementU(),
    readRate().catch(() => "6.7"),
  ]);
  const withdrawalCents = await getApprovedWithdrawalSettlementCents(rate);
  const customUnits = parseSupplierVolumeUnits(custom.totalUsd) ?? 0n;
  // 1 cent = 100 units of 1e-4 U.
  const totalUnits = customUnits + withdrawalCents * 100n;
  return {
    totalUsd: formatSupplierVolumeUnits(totalUnits),
    customUsd: custom.totalUsd,
    withdrawalUsd: `${withdrawalCents / 100n}.${String(withdrawalCents % 100n).padStart(2, "0")}`,
    updatedAt: custom.updatedAt,
  };
}

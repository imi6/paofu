import "server-only";

import { assertNoManualBill, insertBillSnapshot, lockedBillingRate, validBillingDate } from "./billing";
import { DataValidationError } from "./db";
import { getDatabase } from "./mysql";
import { queueTelegramNotification } from "./telegram-notifications";
import { priceUsage } from "./usage-math";
import type { MeterChoice, Slice } from "./usage-types";

const unavailable = "计量日不存在或尚未封账。";
const billed = "该计量日已出账，请勿重复操作。";

export async function closeUsageBill(meterId: string, day: string): Promise<string> {
  if (!meterId || !validBillingDate(day)) throw new DataValidationError(unavailable);
  const db = getDatabase();
  return db.transaction(async () => {
    // The subquery only locates the owner. Lock member → meter → day, rechecking ownership.
    const member = await db.prepare(`SELECT id FROM members WHERE id = (
      SELECT member_id FROM usage_meters WHERE id = ?
    ) FOR UPDATE`).get<{ id: string }>(meterId);
    if (!member) throw new DataValidationError(unavailable);
    const meter = await db.prepare(`
      SELECT station_id AS stationId, station_name AS stationName, quote_id AS quoteId,
        quote_label AS quoteLabel, unit_text AS unitText
      FROM usage_meters WHERE id = ? AND member_id = ? FOR UPDATE
    `).get<Omit<MeterChoice, "memberId" | "memberName" | "amount">>(meterId, member.id);
    if (!meter) throw new DataValidationError(unavailable);
    const record = await db.prepare(`
      SELECT closed, bill_id AS billId FROM usage_days WHERE meter_id = ? AND day_key = ? FOR UPDATE
    `).get<{ closed: number; billId: string | null }>(meterId, day);
    if (record?.closed !== 1) throw new DataValidationError(unavailable);
    if (record.billId !== null) throw new DataValidationError(billed);
    await assertNoManualBill(member.id, meter, day, day);

    const slices = await db.prepare(`
      SELECT from_units AS fromUnits, to_units AS toUnits, amount FROM usage_segments
      WHERE meter_id = ? AND day_key = ? ORDER BY id
    `).all<Slice>(meterId, day);
    if (!slices.length) throw new DataValidationError("该计量日没有计费分段，无法出账。");
    const rate = await lockedBillingRate(meter.stationId);
    let totals;
    try {
      totals = priceUsage(slices, rate);
    } catch {
      throw new DataValidationError("无法计算金额，请检查用量、单价和汇率。");
    }

    // idx_billing_period includes quote_id. Use a meter-scoped key, never the upstream account ID;
    // the original quote is retained on the meter and returned with the linked segments.
    const quote = { ...meter, quoteId: `usage:${meterId}`, amount: slices[0].amount, rate };
    const id = await insertBillSnapshot(member.id, quote, day, day, totals);
    const linked = await db.prepare(`
      UPDATE usage_days SET bill_id = ? WHERE meter_id = ? AND day_key = ? AND closed = 1 AND bill_id IS NULL
    `).run(id, meterId, day);
    if (linked.changes !== 1) throw new DataValidationError(billed);
    await queueTelegramNotification(member.id, "bill-verified", id);
    return id;
  });
}

import { addKnifeUsd, remainingKnifeUsd } from "./knife-usd";

export type WithdrawalStatusLike = "pending" | "approved" | "rejected";

export type WithdrawalTotals = {
  approvedUsd: string;
  pendingUsd: string;
  rejectedUsd: string;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
};

export type WithdrawalRecordLike = {
  memberId: string;
  stationId: string;
  amountUsd: string;
  status: WithdrawalStatusLike;
};

export function emptyWithdrawalTotals(): WithdrawalTotals {
  return {
    approvedUsd: "0.0000",
    pendingUsd: "0.0000",
    rejectedUsd: "0.0000",
    approvedCount: 0,
    pendingCount: 0,
    rejectedCount: 0,
  };
}

export function seatTotalsKey(memberId: string, stationId: string): string {
  return `${memberId}\0${stationId}`;
}

function addRecord(current: WithdrawalTotals, record: WithdrawalRecordLike): WithdrawalTotals | null {
  if (record.status === "approved") {
    const approvedUsd = addKnifeUsd(current.approvedUsd, record.amountUsd);
    return approvedUsd === null ? null : { ...current, approvedUsd, approvedCount: current.approvedCount + 1 };
  }
  if (record.status === "pending") {
    const pendingUsd = addKnifeUsd(current.pendingUsd, record.amountUsd);
    return pendingUsd === null ? null : { ...current, pendingUsd, pendingCount: current.pendingCount + 1 };
  }
  const rejectedUsd = addKnifeUsd(current.rejectedUsd, record.amountUsd);
  return rejectedUsd === null ? null : { ...current, rejectedUsd, rejectedCount: current.rejectedCount + 1 };
}

/** Aggregates withdrawal requests per member and per member+platform. */
export function summarizeWithdrawals(records: ReadonlyArray<WithdrawalRecordLike>): {
  bySeat: Map<string, WithdrawalTotals>;
  byMember: Map<string, WithdrawalTotals>;
} {
  const bySeat = new Map<string, WithdrawalTotals>();
  const byMember = new Map<string, WithdrawalTotals>();
  for (const record of records) {
    const seat = seatTotalsKey(record.memberId, record.stationId);
    const nextSeat = addRecord(bySeat.get(seat) ?? emptyWithdrawalTotals(), record);
    if (nextSeat) bySeat.set(seat, nextSeat);
    const nextMember = addRecord(byMember.get(record.memberId) ?? emptyWithdrawalTotals(), record);
    if (nextMember) byMember.set(record.memberId, nextMember);
  }
  return { bySeat, byMember };
}

/**
 * Snapshot-based balance left on the seat after this request. Approved and
 * pending requests consume the requested amount; rejected requests leave the
 * balance untouched.
 */
export function remainingAfterWithdrawal(input: {
  status: WithdrawalStatusLike;
  totalUsd: string;
  settledUsd: string;
  amountUsd: string;
}): string | null {
  const before = remainingKnifeUsd(input.totalUsd, input.settledUsd);
  if (before === null) return null;
  if (input.status === "rejected") return before;
  return remainingKnifeUsd(before, input.amountUsd);
}

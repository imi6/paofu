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

export type WithdrawalHistoryLike = WithdrawalRecordLike & {
  id: string;
  settledUsd: string;
  createdAt: string;
};

export type PreviousWithdrawalInfo = {
  id: string;
  amountUsd: string;
  settledAfterUsd: string;
  /** Sum of approved withdrawal requests before this record on the same member+platform. */
  approvedBeforeUsd: string;
  status: WithdrawalStatusLike;
  createdAt: string;
};

/** Picks the requested platform, falling back to the first available one. */
export function selectWithdrawalStation(
  stations: ReadonlyArray<{ id: string }>,
  requested: string | null | undefined,
): string | null {
  return stations.find(station => station.id === requested)?.id ?? stations[0]?.id ?? null;
}

/** Maps each request to the previous request for the same member and platform. */
export function previousWithdrawals(
  records: ReadonlyArray<WithdrawalHistoryLike>,
): Map<string, PreviousWithdrawalInfo> {
  const groups = new Map<string, WithdrawalHistoryLike[]>();
  for (const record of records) {
    const key = seatTotalsKey(record.memberId, record.stationId);
    const list = groups.get(key);
    if (list) list.push(record);
    else groups.set(key, [record]);
  }
  const result = new Map<string, PreviousWithdrawalInfo>();
  for (const list of groups.values()) {
    const ordered = [...list].sort((left, right) =>
      left.createdAt === right.createdAt
        ? left.id.localeCompare(right.id)
        : left.createdAt.localeCompare(right.createdAt));
    let approvedBeforeUsd = "0.0000";
    for (let index = 0; index < ordered.length; index += 1) {
      const record = ordered[index];
      if (index > 0) {
        const previous = ordered[index - 1];
        const settledAfterUsd = previous.status === "approved"
          ? addKnifeUsd(previous.settledUsd, previous.amountUsd)
          : previous.settledUsd;
        if (settledAfterUsd !== null) {
          result.set(record.id, {
            id: previous.id,
            amountUsd: previous.amountUsd,
            settledAfterUsd,
            approvedBeforeUsd,
            status: previous.status,
            createdAt: previous.createdAt,
          });
        }
      }
      if (record.status === "approved") {
        const next = addKnifeUsd(approvedBeforeUsd, record.amountUsd);
        if (next !== null) approvedBeforeUsd = next;
      }
    }
  }
  return result;
}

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

/**
 * Total supplied USD across a member's platforms (withdrawn + unwithdrawn),
 * counting each platform once when multiple bindings exist.
 */
export function totalSuppliedUsd(
  snapshots: ReadonlyArray<{ stationId: string; totalUsd: string }>,
): string | null {
  const byStation = new Map<string, string>();
  for (const snapshot of snapshots) {
    if (!byStation.has(snapshot.stationId)) byStation.set(snapshot.stationId, snapshot.totalUsd);
  }
  let total = "0.0000";
  for (const amount of byStation.values()) {
    const next = addKnifeUsd(total, amount);
    if (next === null) return null;
    total = next;
  }
  return total;
}

/**
 * Total supplied USD on one platform from its binding snapshot.
 * Returns null when the member has no snapshot for that platform.
 */
export function stationSuppliedUsd(
  snapshots: ReadonlyArray<{ stationId: string; totalUsd: string }>,
  stationId: string,
): string | null {
  const snapshot = snapshots.find(item => item.stationId === stationId);
  return snapshot ? snapshot.totalUsd : null;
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

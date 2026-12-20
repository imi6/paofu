export const AGENTDATA_POLL_INTERVAL_MS = 300_000;

// Cumulative readings are whole ten-thousandths; timestamps are Unix milliseconds.
export type Reading = { day: string; at: number; units: number };
export type Tier = { fromUnits: number; amount: string };
export type Slice = Tier & { toUnits: number };
export type Segment = Slice & { day: string; startMs: number; endMs: number; reason: string };
export type MeterSource = "agentdata" | "manual";
export type MeterIssue = "fetch" | "rollback" | "rollover" | "config" | "stale" | "gap";
export type MeterDay = {
  day: string; closed: boolean; billId: string | null; usageUnits: number; cny: string; segments: Segment[];
};
export type MeterChoice = {
  memberId: string; memberName: string; stationId: string; stationName: string; quoteId: string;
  quoteLabel: string; unitText: string; amount: string;
};
export type MeterView = Reading & Omit<MeterChoice, "memberName" | "quoteId"> & {
  id: string; source: MeterSource; tiers: Tier[]; timeZone: string;
  memberName: string | null; nextPoll: number;
  state: "active" | "review" | "closed"; issue: MeterIssue | null; lastAttempt: number;
  revision: number; days: MeterDay[]; reviewDay: string | null; reviewUnits: number | null; reviewAt: number | null;
};
export type MeterInput = Pick<MeterChoice, "memberId" | "stationId" | "quoteId"> & {
  source: MeterSource; accountId: string; tiers: string; initial: string;
};

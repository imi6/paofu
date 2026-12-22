import "server-only";
import { randomUUID } from "node:crypto";
import { parseExternalSummary, type ExternalSummary } from "./external-summary";
import { open, seal } from "./field-vault.cjs";
import { getDatabase, type Database } from "./mysql";

type SnapshotKey = { id: string; member_id: string; provider: string };
type SnapshotRow = SnapshotKey & { snapshot_box: Buffer; fetched_at: string };

type BindingSnapshotKey = { binding_id: string; member_id: string; station_id: string };
type BindingSnapshotRow = BindingSnapshotKey & { snapshot_box: Buffer; fetched_at: string };

const context = (row: SnapshotKey) => JSON.stringify(["member-query", row.id, row.member_id, row.provider]);
const bindingContext = (row: BindingSnapshotKey) =>
  JSON.stringify(["station-binding-snapshot", row.binding_id, row.member_id, row.station_id]);

function readBindingSnapshot(row: BindingSnapshotRow, memberId: string, bindingId: string, stationId: string): ExternalSummary {
  if (row.binding_id !== bindingId || row.member_id !== memberId || row.station_id !== stationId) {
    throw new Error("Snapshot owner mismatch");
  }
  const plaintext = open(row.snapshot_box, bindingContext(row));
  try {
    const summary = parseExternalSummary(JSON.parse(plaintext.toString("utf8")));
    if (summary.provider !== "apihub" || summary.fetchedAt !== row.fetched_at) {
      throw new Error("Snapshot metadata mismatch");
    }
    return summary;
  } catch {
    // Do not expose JSON fragments from an invalid payload or substitute zero amounts.
    throw new Error("Invalid member query snapshot");
  } finally {
    plaintext.fill(0);
  }
}

function readSnapshot(row: SnapshotRow, memberId: string): ExternalSummary {
  if (row.member_id !== memberId) throw new Error("Snapshot owner mismatch");
  const plaintext = open(row.snapshot_box, context(row));
  try {
    const summary = parseExternalSummary(JSON.parse(plaintext.toString("utf8")));
    if (summary.provider !== row.provider || summary.fetchedAt !== row.fetched_at) {
      throw new Error("Snapshot metadata mismatch");
    }
    return summary;
  } catch {
    // Do not expose JSON fragments from an invalid payload or substitute zero amounts.
    throw new Error("Invalid member query snapshot");
  } finally {
    plaintext.fill(0);
  }
}

// At READ COMMITTED an absent snapshot cannot serialize first inserts. Lock the
// existing member first for both saves and clears, even when no snapshots exist.
async function lockMember(db: Database, memberId: string): Promise<boolean> {
  const member = await db.prepare("SELECT id FROM members WHERE id=? FOR UPDATE").get<{ id: string }>(memberId);
  return !!member && member.id === memberId;
}

export async function saveSnapshot(memberId: string, summary: ExternalSummary): Promise<void> {
  const { provider, masked, totalUsd, settledUsd, unsettledUsd, entryCount, fetchedAt } = parseExternalSummary(summary);
  const db = getDatabase();
  await db.transaction(async () => {
    if (!await lockMember(db, memberId)) throw new Error("Unknown snapshot member");
    const current = await db.prepare(`SELECT id, member_id, provider, snapshot_box, fetched_at
      FROM member_query_snapshots WHERE member_id=? AND provider=? FOR UPDATE`).get<SnapshotRow>(memberId, provider);
    if (current && Date.parse(readSnapshot(current, memberId).fetchedAt) >= Date.parse(fetchedAt)) return;

    const id = current?.id ?? randomUUID();
    const box = seal(JSON.stringify({ provider, masked, totalUsd, settledUsd, unsettledUsd, entryCount, fetchedAt }),
      context({ id, member_id: memberId, provider }));
    if (current) {
      await db.prepare(`UPDATE member_query_snapshots SET snapshot_box=?, fetched_at=?
        WHERE id=? AND member_id=? AND provider=?`).run(box, fetchedAt, id, memberId, provider);
    } else {
      await db.prepare(`INSERT INTO member_query_snapshots (id, member_id, provider, snapshot_box, fetched_at)
        VALUES (?, ?, ?, ?, ?)`).run(id, memberId, provider, box, fetchedAt);
    }
  });
}

export async function getSnapshots(memberId: string): Promise<ExternalSummary[]> {
  const rows = await getDatabase().prepare(`SELECT id, member_id, provider, snapshot_box, fetched_at
    FROM member_query_snapshots WHERE member_id=? ORDER BY provider`).all<SnapshotRow>(memberId);
  return rows.map(row => readSnapshot(row, memberId));
}

export type BindingSnapshot = {
  bindingId: string;
  stationId: string;
  summary: ExternalSummary;
};

export async function saveBindingSnapshot(
  bindingId: string,
  memberId: string,
  stationId: string,
  summary: ExternalSummary,
): Promise<void> {
  const stored = parseExternalSummary(summary);
  if (stored.provider !== "apihub") throw new TypeError("Invalid binding snapshot provider");
  const db = getDatabase();
  await db.transaction(async () => {
    const binding = await db.prepare(`SELECT id FROM station_bindings
      WHERE id=? AND member_id=? AND station_id=? FOR UPDATE`).get<{ id: string }>(bindingId, memberId, stationId);
    if (!binding || binding.id !== bindingId) throw new Error("Unknown snapshot binding");
    const current = await db.prepare(`SELECT binding_id, member_id, station_id, snapshot_box, fetched_at
      FROM station_binding_snapshots WHERE binding_id=? FOR UPDATE`).get<BindingSnapshotRow>(bindingId);
    if (current && Date.parse(readBindingSnapshot(current, memberId, bindingId, stationId).fetchedAt) >= Date.parse(stored.fetchedAt)) return;

    const key = { binding_id: bindingId, member_id: memberId, station_id: stationId };
    const box = seal(JSON.stringify(stored), bindingContext(key));
    if (current) {
      await db.prepare(`UPDATE station_binding_snapshots SET snapshot_box=?, fetched_at=?
        WHERE binding_id=? AND member_id=? AND station_id=?`).run(box, stored.fetchedAt, bindingId, memberId, stationId);
    } else {
      await db.prepare(`INSERT INTO station_binding_snapshots
        (binding_id, member_id, station_id, snapshot_box, fetched_at) VALUES (?, ?, ?, ?, ?)`)
        .run(bindingId, memberId, stationId, box, stored.fetchedAt);
    }
  });
}

export async function getBindingSnapshots(memberId: string): Promise<BindingSnapshot[]> {
  const rows = await getDatabase().prepare(`SELECT binding_id, member_id, station_id, snapshot_box, fetched_at
    FROM station_binding_snapshots WHERE member_id=? ORDER BY station_id, binding_id`).all<BindingSnapshotRow>(memberId);
  return rows.map(row => ({
    bindingId: row.binding_id,
    stationId: row.station_id,
    summary: readBindingSnapshot(row, memberId, row.binding_id, row.station_id),
  }));
}

export async function clearSnapshots(memberId: string): Promise<void> {
  const db = getDatabase();
  await db.transaction(async () => {
    if (!await lockMember(db, memberId)) return;
    await db.prepare("DELETE FROM station_binding_snapshots WHERE member_id=?").run(memberId);
    await db.prepare("DELETE FROM member_query_snapshots WHERE member_id=?").run(memberId);
  });
}

import "server-only";
import { randomUUID } from "node:crypto";
import { apiHubAccountHash, bykeyAccountHash, g1AccountHash, gateway8088AccountHash, hotkeyAccountHash, kangarooAccountHash, nonoapiAccountHash, oaiAccountHash, one19AccountHash, supperAccountHash, tmdAccountHash, xlinkAccountHash, lk999AccountHash } from "./apihub-account";
import { parseExternalSummary, type ExternalSummary } from "./external-summary";
import { open, seal } from "./field-vault.cjs";
import { getDatabase, type Database } from "./mysql";

type SnapshotKey = { id: string; member_id: string; provider: string };
type SnapshotRow = SnapshotKey & { snapshot_box: Buffer; fetched_at: string };

type BindingSnapshotKey = { binding_id: string; member_id: string; station_id: string };
type BindingEvidence = { account_hash: string | null; account_box: Buffer | null };
type BindingSnapshotRow = BindingSnapshotKey & { snapshot_box: Buffer; fetched_at: string } & Partial<BindingEvidence>;

const context = (row: SnapshotKey) => JSON.stringify(["member-query", row.id, row.member_id, row.provider]);
const bindingContext = (row: BindingSnapshotKey) =>
  JSON.stringify(["station-binding-snapshot", row.binding_id, row.member_id, row.station_id]);
const bindingAccountContext = (bindingId: string, memberId: string, stationId: string) =>
  JSON.stringify(["station-binding", bindingId, memberId, stationId]);

function bindingProvider(row: Partial<BindingEvidence>, bindingId: string, memberId: string, stationId: string) {
  if (!row.account_hash || !row.account_box) return null;
  try {
    const plain = open(row.account_box, bindingAccountContext(bindingId, memberId, stationId));
    try {
      const account = plain.toString("utf8");
      if (row.account_hash === one19AccountHash(account)) return "119" as const;
      if (row.account_hash === g1AccountHash(account)) return "g1" as const;
      if (row.account_hash === kangarooAccountHash(account)) return "kangaroo" as const;
      if (row.account_hash === supperAccountHash(account)) return "supper" as const;
      if (row.account_hash === tmdAccountHash(account)) return "tmd" as const;
      if (row.account_hash === nonoapiAccountHash(account)) return "nonoapi" as const;
      if (row.account_hash === bykeyAccountHash(account)) return "bykey" as const;
      if (row.account_hash === hotkeyAccountHash(account)) return "hotkey" as const;
      if (row.account_hash === oaiAccountHash(account)) return "oai" as const;
      if (row.account_hash === gateway8088AccountHash(account)) return "8088" as const;
      if (row.account_hash === xlinkAccountHash(account)) return "xlink" as const;
      if (row.account_hash === lk999AccountHash(account)) return "lk999" as const;
      if (row.account_hash === apiHubAccountHash(account)) return "apihub" as const;
      return null;
    } finally {
      plain.fill(0);
    }
  } catch {
    return null;
  }
}

function readBindingSnapshot(
  row: BindingSnapshotRow,
  memberId: string,
  bindingId: string,
  stationId: string,
  evidence?: Partial<BindingEvidence>,
): ExternalSummary {
  if (row.binding_id !== bindingId || row.member_id !== memberId || row.station_id !== stationId) {
    throw new Error("Snapshot owner mismatch");
  }
  const plaintext = open(row.snapshot_box, bindingContext(row));
  try {
    const summary = parseExternalSummary(JSON.parse(plaintext.toString("utf8")));
    if (summary.fetchedAt !== row.fetched_at) throw new Error("Snapshot metadata mismatch");
    if (summary.provider !== "apihub" && summary.provider !== "119" && summary.provider !== "g1" &&
        summary.provider !== "kangaroo" && summary.provider !== "supper" && summary.provider !== "tmd" &&
        summary.provider !== "nonoapi" && summary.provider !== "bykey" && summary.provider !== "hotkey" &&
        summary.provider !== "oai" && summary.provider !== "8088" && summary.provider !== "xlink" && summary.provider !== "lk999") throw new Error("Snapshot provider mismatch");
    const source = evidence ?? row;
    const actual = bindingProvider(source, bindingId, memberId, stationId);
    if (actual !== null && actual !== summary.provider) throw new Error("Snapshot provider mismatch");
    if (summary.provider !== "apihub" && actual !== summary.provider) throw new Error("Snapshot provider mismatch");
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
  const parsed = parseExternalSummary(summary);
  const { provider, masked, totalUsd, settledUsd, unsettledUsd, entryCount, fetchedAt } = parsed;
  const db = getDatabase();
  await db.transaction(async () => {
    if (!await lockMember(db, memberId)) throw new Error("Unknown snapshot member");
    const current = await db.prepare(`SELECT id, member_id, provider, snapshot_box, fetched_at
      FROM member_query_snapshots WHERE member_id=? AND provider=? FOR UPDATE`).get<SnapshotRow>(memberId, provider);
    if (current && Date.parse(readSnapshot(current, memberId).fetchedAt) >= Date.parse(fetchedAt)) return;

    const id = current?.id ?? randomUUID();
    const box = seal(JSON.stringify(parsed),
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
  if (stored.provider !== "apihub" && stored.provider !== "119" && stored.provider !== "g1" &&
      stored.provider !== "kangaroo" && stored.provider !== "supper" && stored.provider !== "tmd" &&
      stored.provider !== "nonoapi" && stored.provider !== "bykey" && stored.provider !== "hotkey" &&
        stored.provider !== "oai" && stored.provider !== "8088" && stored.provider !== "xlink" && stored.provider !== "lk999") {
    throw new TypeError("Invalid binding snapshot provider");
  }
  const db = getDatabase();
  await db.transaction(async () => {
    const binding = await db.prepare(`SELECT id, account_hash, account_box FROM station_bindings
      WHERE id=? AND member_id=? AND station_id=? FOR UPDATE`)
      .get<{ id: string; account_hash: string | null; account_box: Buffer | null }>(bindingId, memberId, stationId);
    if (!binding || binding.id !== bindingId) throw new Error("Unknown snapshot binding");
    const actual = bindingProvider(binding, bindingId, memberId, stationId);
    if (actual !== null && actual !== stored.provider) throw new TypeError("Invalid binding snapshot provider");
    if (stored.provider !== "apihub" && actual !== stored.provider) throw new TypeError("Invalid binding snapshot provider");
    const current = await db.prepare(`SELECT binding_id, member_id, station_id, snapshot_box, fetched_at
      FROM station_binding_snapshots WHERE binding_id=? FOR UPDATE`).get<BindingSnapshotRow>(bindingId);
    if (current && Date.parse(readBindingSnapshot(current, memberId, bindingId, stationId, binding).fetchedAt) >= Date.parse(stored.fetchedAt)) return;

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
  const rows = await getDatabase().prepare(`SELECT s.binding_id, s.member_id, s.station_id, s.snapshot_box, s.fetched_at,
      b.account_hash, b.account_box
    FROM station_binding_snapshots s JOIN station_bindings b ON b.id=s.binding_id
    WHERE s.member_id=? ORDER BY s.station_id, s.binding_id`).all<BindingSnapshotRow>(memberId);
  return rows.map(row => ({
    bindingId: row.binding_id,
    stationId: row.station_id,
    summary: readBindingSnapshot(row, memberId, row.binding_id, row.station_id),
  }));
}

/** Binding snapshots grouped by member, using one batch query for the whole page. */
export async function getBindingSnapshotsForMembers(memberIds: string[]): Promise<Map<string, BindingSnapshot[]>> {
  const ids = [...new Set(memberIds)];
  const result = new Map<string, BindingSnapshot[]>();
  const batchSize = 1000;
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize);
    if (!batch.length) continue;
    const rows = await getDatabase().prepare(`SELECT s.binding_id, s.member_id, s.station_id, s.snapshot_box, s.fetched_at,
        b.account_hash, b.account_box
      FROM station_binding_snapshots s JOIN station_bindings b ON b.id=s.binding_id
      WHERE s.member_id IN (${batch.map(() => "?").join(", ")})
      ORDER BY s.member_id, s.station_id, s.binding_id`).all<BindingSnapshotRow>(...batch);
    for (const row of rows) {
      const snapshot: BindingSnapshot = {
        bindingId: row.binding_id,
        stationId: row.station_id,
        summary: readBindingSnapshot(row, row.member_id, row.binding_id, row.station_id),
      };
      const list = result.get(row.member_id);
      if (list) list.push(snapshot);
      else result.set(row.member_id, [snapshot]);
    }
  }
  return result;
}

export async function clearSnapshots(memberId: string): Promise<void> {
  const db = getDatabase();
  await db.transaction(async () => {
    if (!await lockMember(db, memberId)) return;
    await db.prepare("DELETE FROM station_binding_snapshots WHERE member_id=?").run(memberId);
    await db.prepare("DELETE FROM member_query_snapshots WHERE member_id=?").run(memberId);
  });
}

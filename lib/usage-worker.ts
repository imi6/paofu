import "server-only";
import { getDatabase } from "./mysql";
import { syncLeasedMeter } from "./usage-meters";
import { AGENTDATA_POLL_INTERVAL_MS } from "./usage-types";

// Commit the attempt and lease together before I/O. The attempt guard also covers
// meters with an earlier next_poll_ms left by the old scheduler on restart.
export async function pollDueMeters(): Promise<number> {
  const db = getDatabase();
  const now = Date.now();
  const due = await db.transaction(async () => {
    const rows = await db.prepare(`SELECT id,revision FROM usage_meters WHERE source='agentdata'
      AND next_poll_ms <= ? AND attempt_ms <= ?
      AND state <> 'closed' AND (issue IS NULL OR issue IN ('fetch','stale','config'))
      ORDER BY next_poll_ms,id LIMIT 8 FOR UPDATE`).all<{ id: string; revision: number }>(now, now - AGENTDATA_POLL_INTERVAL_MS);
    if (rows.length) {
      await db.prepare(`UPDATE usage_meters SET attempt_ms=?,next_poll_ms=? WHERE id IN (${rows.map(() => '?').join(',')})`)
        .run(now, now + AGENTDATA_POLL_INTERVAL_MS, ...rows.map(row => row.id));
    }
    return rows;
  });
  await Promise.allSettled(due.map(row => syncLeasedMeter(row.id, row.revision, now)));
  return due.length;
}

export function startUsageWorker() {
  const runtime = globalThis as typeof globalThis & { paofuUsageTimer?: NodeJS.Timeout };
  if (runtime.paofuUsageTimer) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      // The short timer drains due batches; each meter has its own five-minute lease.
      for (let i = 0; i < 12; i++) if (await pollDueMeters() < 8) break;
    } catch { console.warn("Usage sync deferred"); }
    finally { busy = false; }
  };
  runtime.paofuUsageTimer = setInterval(tick, 5000);
  runtime.paofuUsageTimer.unref();
  void tick();
}

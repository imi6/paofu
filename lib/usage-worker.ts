import "server-only";
import { getDatabase } from "./mysql";
import { syncMeter } from "./usage-meters";

// A lease is committed before reading the provider; a crashed process does not strand a meter.
// A worker arriving late still has to pass the meter revision check when applying a reading.
export async function pollDueMeters(): Promise<number> {
  const db = getDatabase();
  const now = Date.now();
  const due = await db.transaction(async () => {
    const rows = await db.prepare(`SELECT id,revision FROM usage_meters WHERE source='agentdata' AND next_poll_ms <= ?
      AND state <> 'closed' AND (issue IS NULL OR issue IN ('fetch','stale','config'))
      ORDER BY next_poll_ms,id LIMIT 8 FOR UPDATE SKIP LOCKED`).all<{ id: string; revision: number }>(now);
    if (rows.length) {
      await db.prepare(`UPDATE usage_meters SET next_poll_ms=? WHERE id IN (${rows.map(() => '?').join(',')})`)
        .run(now + 60_000, ...rows.map(row => row.id));
    }
    return rows;
  });
  await Promise.allSettled(due.map(row => syncMeter(row.id, undefined, row.revision)));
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
      // Process the backlog in bounded groups. Each meter has its own one-minute due time.
      for (let i = 0; i < 12; i++) if (await pollDueMeters() < 8) break;
    } catch { console.warn("Usage sync deferred"); }
    finally { busy = false; }
  };
  runtime.paofuUsageTimer = setInterval(tick, 5000);
  runtime.paofuUsageTimer.unref();
  void tick();
}

import "server-only";
import { getDatabase } from "./mysql";

const auditActor = "管理员";

type ClearTarget = {
  table: "change_logs" | "security_events";
  stationName: string;
  action: string;
};

async function clearWithAudit({ table, stationName, action }: ClearTarget): Promise<number> {
  const db = getDatabase();
  return db.transaction(async () => {
    const row = await db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get<{ total: number | string }>();
    const total = Number(row?.total ?? 0);
    await db.prepare(`DELETE FROM ${table}`).run();
    const { changes } = await db.prepare(`
      INSERT INTO change_logs (station_id, station_name, \`action\`, actor, changes_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(null, stationName, action, auditActor,
      JSON.stringify({ clearedCount: { oldValue: total, newValue: null } }),
      new Date().toISOString());
    if (changes !== 1) throw new Error("Audit record not written");
    return total;
  });
}

// Removes all change_logs rows and keeps one audit row describing this cleanup.
export async function clearChangeHistory(): Promise<number> {
  return clearWithAudit({ table: "change_logs", stationName: "修改记录", action: "清理修改记录" });
}

// Removes all security_events rows only. Honeypot hits and active IP/member bans live
// in other tables and are intentionally untouched. The audit row is written to
// change_logs: writing it to security_events would contradict clearing that history.
export async function clearSecurityEventHistory(): Promise<number> {
  return clearWithAudit({ table: "security_events", stationName: "安全事件", action: "清理安全事件" });
}

import "server-only";
import { fingerprint } from "./field-vault.cjs";
import { getDatabase } from "./mysql";

const eventTypes = [
  "admin.ok", "admin.reject", "admin.locked", "admin.logout", "cf.reject",
  "member.ok", "member.reject", "member.logout", "mfa.enabled", "mfa.disabled",
  "mfa.recovery", "mfa.reject", "mfa.ok", "member.export", "admin.export",
] as const;
export type SecurityEvent = typeof eventTypes[number];

const day = 86_400_000;
export const retentionDays = 30;
export const recentLimit = 100;

// Pass only an identity ID or a fixed role label, never request data or credentials.
export async function securityEvent(event: SecurityEvent, subject?: string): Promise<void> {
  if (!eventTypes.includes(event)) return;
  if (subject !== undefined && (typeof subject !== "string" || subject.length > 128)) return;
  try {
    const hash = subject ? fingerprint("audit", subject) : null;
    const db = getDatabase();
    const now = Date.now();
    await db.prepare("INSERT INTO security_events (event_type, subject_hash, created_at) VALUES (?, ?, ?)")
      .run(event, hash, now);
    // Bound cleanup work per write. Reads also exclude expired records during a backlog.
    await db.prepare("DELETE FROM security_events WHERE created_at < ? ORDER BY created_at, id LIMIT 500")
      .run(now - retentionDays * day);
  } catch {
    // Auditing must not interrupt authentication or log the failed input.
  }
}

type RecentEvent = { id: number | string; event: SecurityEvent; subject: string | null; createdAt: number };
type EventCount = { event: SecurityEvent; count: number };

export async function getSecurityEvents() {
  const db = getDatabase();
  const now = Date.now();
  const counts = await db.prepare(`SELECT event_type AS event, COUNT(*) AS count FROM security_events
    WHERE created_at BETWEEN ? AND ? GROUP BY event_type ORDER BY count DESC, event_type LIMIT ${eventTypes.length}`)
    .all<EventCount>(now - day, now);
  const recent = await db.prepare(`SELECT id, event_type AS event, LEFT(subject_hash, 12) AS subject, created_at AS createdAt
    FROM security_events WHERE created_at BETWEEN ? AND ? ORDER BY created_at DESC, id DESC LIMIT ${recentLimit}`)
    .all<RecentEvent>(now - retentionDays * day, now);
  return { counts, recent };
}

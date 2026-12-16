import "server-only";
import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { getDatabase } from "./mysql";

// Session expiry is fixed at issuance, never extended on reads (see issueSession).
const lifetime = 7 * 24 * 60 * 60 * 1000;
const freshness = 10 * 60 * 1000;

export async function requireRecentMember(memberId: string): Promise<boolean> {
  const name = process.env.NODE_ENV === "production" ? "__Host-ccmax_member" : "ccmax_member";
  const token = (await cookies()).get(name)?.value;
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const hash = createHash("sha256").update(token).digest("hex");
  const now = Date.now();
  const session = await getDatabase().prepare(`SELECT 1 FROM member_sessions
    WHERE session_hash = ? AND member_id = ? AND expires_at BETWEEN ? AND ?`)
    .get(hash, memberId, now + lifetime - freshness, now + lifetime + 5000);
  return !!session;
}

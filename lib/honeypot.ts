import "server-only";

import { isIP } from "node:net";
import { getDatabase } from "./mysql";
import { clientAddress } from "./request-body";

const day = 86_400_000;
const retention = 90 * day;
const days = Number(process.env.HONEYPOT_BAN_DAYS) || 30;
export const honeypotBanDays = Number.isFinite(days) ? Math.max(1, Math.min(3650, Math.trunc(days))) : 30;

export function ipNetwork(ip: string): string {
  ip = ip.trim();
  const family = isIP(ip);
  if (!family) return "unknown";

  // Keep IPv4 and IPv4-mapped addresses in the same bucket, as in registration-rate.
  const address = family === 4 ? `::ffff:${ip}` : ip.split("%")[0];
  const host = new URL(`http://[${address}]`).hostname.slice(1, -1);
  if (/^::ffff:[a-f\d]+:[a-f\d]+$/.test(host)) return host;

  const [head, tail] = host.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  return groups.slice(0, 4).join(":");
}

type BanCache = Map<string, { checkedAt: number; banned: boolean }>;
// Share invalidations between Next.js route and server action bundles in this process.
const runtime = globalThis as typeof globalThis & { paofuBanCache?: { ips: BanCache; members: BanCache } };
const { ips, members } = runtime.paofuBanCache ??= { ips: new Map(), members: new Map() };

export function clearBanCache(): void {
  ips.clear();
  members.clear();
}

async function cachedBan(cache: BanCache, key: string, sql: string): Promise<boolean> {
  const now = Date.now();
  const cached = cache.get(key);
  if (cached && now - cached.checkedAt < 15_000) return cached.banned;
  try {
    const banned = !!await getDatabase().prepare(sql).get(key, now);
    // Bound memory even when most visitors only make one request.
    if (cache.size >= 4096) cache.delete(cache.keys().next().value!);
    cache.set(key, { checkedAt: now, banned });
    return banned;
  } catch {
    // Fail closed for ban checks: an unavailable security store must not grant access.
    return true;
  }
}

export function forbiddenResponse(): Response {
  return new Response(JSON.stringify({ error: "Forbidden" }), {
    status: 403,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

export async function guardRequest(headers: Headers): Promise<Response | null> {
  const ip = clientAddress(headers);
  if (ip === "unknown") return null;
  const banned = await cachedBan(ips, ip, "SELECT 1 FROM ip_bans WHERE ip = ? AND expires_at > ? LIMIT 1");
  return banned ? forbiddenResponse() : null;
}

export async function isMemberBanned(memberId: string): Promise<boolean> {
  return cachedBan(members, memberId, "SELECT 1 FROM member_bans WHERE member_id = ? AND expires_at > ? LIMIT 1");
}

export interface HoneypotHitSummary {
  id: number | string;
  ip: string;
  network: string;
  path: string;
  method: string;
  userAgent: string;
  country: string;
  memberId: string | null;
  createdAt: number;
  bannedUntil: number;
}

export async function recordHoneypotHit(request: Request, memberId: string | null): Promise<HoneypotHitSummary> {
  const ip = clientAddress(request.headers);
  const header = (name: string, limit: number) => (request.headers.get(name) ?? "").slice(0, limit);
  const createdAt = Date.now();
  const expiresAt = createdAt + honeypotBanDays * day;
  const hit: HoneypotHitSummary = {
    id: 0, ip, network: ipNetwork(ip), path: new URL(request.url).pathname.slice(0, 255),
    method: request.method.slice(0, 10), userAgent: header("user-agent", 255),
    country: header("cf-ipcountry", 8), memberId: memberId || null, createdAt, bannedUntil: 0,
  };
  try {
    const db = getDatabase();
    const result = await db.transaction(async () => {
      const { lastInsertRowid } = await db.prepare(`INSERT INTO honeypot_hits
        (ip, ip_network, path, method, user_agent, referer, accept_language, country, member_id, slack, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)`)
        .run(ip, hit.network, hit.path, hit.method, hit.userAgent, header("referer", 255),
          header("accept-language", 64), hit.country, hit.memberId, createdAt);
      let bannedUntil = 0;
      if (ip !== "unknown") {
        const { changes } = await db.prepare(`INSERT INTO ip_bans
          (ip, ip_network, reason, hits, created_at, expires_at, banned_by)
          VALUES (?, ?, 'honeypot', 1, ?, ?, 'honeypot')
          ON DUPLICATE KEY UPDATE hits = hits + 1, expires_at = GREATEST(expires_at, VALUES(expires_at))`)
          .run(ip, hit.network, createdAt, expiresAt);
        bannedUntil = expiresAt;
        if (changes === 2) {
          const existing = await db.prepare("SELECT expires_at FROM ip_bans WHERE ip = ?").get<{ expires_at: number }>(ip);
          bannedUntil = existing?.expires_at ?? expiresAt;
        }
      }
      if (hit.memberId) {
        await db.prepare(`INSERT INTO member_bans (member_id, reason, created_at, expires_at, banned_by)
          VALUES (?, 'honeypot', ?, ?, 'honeypot')
          ON DUPLICATE KEY UPDATE expires_at = GREATEST(expires_at, VALUES(expires_at))`)
          .run(hit.memberId, createdAt, expiresAt);
      }
      return { id: lastInsertRowid, bannedUntil };
    });
    hit.id = result.id;
    hit.bannedUntil = result.bannedUntil;
    ips.delete(ip);
    if (hit.memberId) members.delete(hit.memberId);

    // Cleanup is bounded and independent of the committed hit and bans.
    await Promise.allSettled([
      db.prepare("DELETE FROM ip_bans WHERE expires_at <= ? ORDER BY expires_at LIMIT 100").run(createdAt),
      db.prepare("DELETE FROM member_bans WHERE expires_at <= ? ORDER BY expires_at LIMIT 100").run(createdAt),
      db.prepare("DELETE FROM honeypot_hits WHERE created_at < ? ORDER BY created_at, id LIMIT 500").run(createdAt - retention),
    ]);
  } catch {
    // Keep the request summary for notification, even if persistence failed.
  }
  return hit;
}

type SlackStatus = "" | "skipped" | "ok" | "fail";

function slackText(hit: HoneypotHitSummary): string {
  const time = new Date(hit.createdAt + 8 * 3_600_000).toISOString().slice(0, 19).replace("T", " ");
  let outcome = `已自动封禁 IP ${honeypotBanDays} 天${hit.memberId ? "（会员同）" : ""}`;
  if (!hit.id) outcome = "记录失败，无法确认封禁状态";
  else if (!hit.bannedUntil) outcome = hit.memberId ? `IP 未知，已自动封禁会员 ${honeypotBanDays} 天` : "IP 未知，未自动封禁";
  // Escape Slack control sequences in request metadata, including mentions in User-Agent.
  return [
    ":rotating_light: 蜜罐触发 HONEYPOT HIT",
    `IP: ${hit.ip} (${hit.network})`,
    `路径: ${hit.method} ${hit.path}`,
    `UA: ${hit.userAgent || "-"}`,
    `国家: ${hit.country || "-"}`,
    `会员: ${hit.memberId || "-"}`,
    `时间: ${time}`,
    outcome,
  ].join("\n").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export async function notifySlack(hit: HoneypotHitSummary): Promise<void> {
  const url = process.env.SLACK_HONEYPOT_WEBHOOK?.trim();
  let status: SlackStatus = "skipped";
  if (url) {
    try {
      const response = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: slackText(hit) }), signal: AbortSignal.timeout(5000),
      });
      status = response.ok ? "ok" : "fail";
    } catch {
      status = "fail";
    }
  }
  if (!hit.id) return;
  try {
    await getDatabase().prepare("UPDATE honeypot_hits SET slack = ? WHERE id = ?").run(status, hit.id);
  } catch {
    // Notification status must not affect the response or expose the webhook URL.
  }
}

type HitRow = Omit<HoneypotHitSummary, "bannedUntil"> & { slack: SlackStatus };
type IpBan = { ip: string; network: string; hits: number; expiresAt: number };
type MemberBan = { memberId: string; expiresAt: number };

export async function listHoneypots(limit = 50) {
  const db = getDatabase();
  const now = Date.now();
  const size = Number.isSafeInteger(limit) ? Math.max(0, Math.min(500, Math.trunc(limit))) : 50;
  const [hits, bans, memberBans] = await Promise.all([
    db.prepare(`SELECT id, ip, ip_network AS network, path, method, user_agent AS userAgent,
      country, member_id AS memberId, slack, created_at AS createdAt FROM honeypot_hits
      WHERE created_at >= ? ORDER BY created_at DESC, id DESC LIMIT ${size}`).all<HitRow>(now - retention),
    db.prepare(`SELECT ip, ip_network AS network, hits, expires_at AS expiresAt FROM ip_bans
      WHERE expires_at > ? ORDER BY expires_at ASC, ip`).all<IpBan>(now),
    db.prepare(`SELECT member_id AS memberId, expires_at AS expiresAt FROM member_bans
      WHERE expires_at > ? ORDER BY expires_at ASC, member_id`).all<MemberBan>(now),
  ]);
  return { hits, bans, memberBans };
}

export async function unbanIp(ip: string): Promise<void> {
  await getDatabase().prepare("DELETE FROM ip_bans WHERE ip = ?").run(ip);
  ips.delete(ip);
}

export async function unbanMember(memberId: string): Promise<void> {
  await getDatabase().prepare("DELETE FROM member_bans WHERE member_id = ?").run(memberId);
  members.delete(memberId);
}

export function parseMemberIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id) continue;
    if (id.length > 128 || /[\u0000-\u001f\u007f]/.test(id)) continue;
    ids.add(id);
    if (ids.size >= 200) break;
  }
  return [...ids];
}

/** Admin batch ban. Returns the number of member rows that now have an active ban. */
export async function banMembers(memberIds: string[], actor: string, days: number): Promise<number> {
  if (!memberIds.length) return 0;
  const duration = Number.isFinite(days) ? Math.max(1, Math.min(3650, Math.trunc(days))) : 30;
  const now = Date.now();
  const expiresAt = now + duration * day;
  const db = getDatabase();
  const banned = await db.transaction(async () => {
    const placeholders = memberIds.map(() => "?").join(", ");
    const existing = await db.prepare(`SELECT id FROM members WHERE id IN (${placeholders})`)
      .all<{ id: string }>(...memberIds);
    let count = 0;
    for (const row of existing) {
      await db.prepare(`INSERT INTO member_bans (member_id, reason, created_at, expires_at, banned_by)
        VALUES (?, 'admin', ?, ?, ?)
        ON DUPLICATE KEY UPDATE reason = VALUES(reason), created_at = VALUES(created_at),
          expires_at = GREATEST(expires_at, VALUES(expires_at)), banned_by = VALUES(banned_by)`)
        .run(row.id, now, expiresAt, actor.slice(0, 64));
      count++;
    }
    return count;
  });
  for (const id of memberIds) members.delete(id);
  return banned;
}

/** Admin batch unban. Returns the number of bans removed. */
export async function unbanMembers(memberIds: string[]): Promise<number> {
  if (!memberIds.length) return 0;
  const placeholders = memberIds.map(() => "?").join(", ");
  const result = await getDatabase().prepare(`DELETE FROM member_bans WHERE member_id IN (${placeholders})`)
    .run(...memberIds);
  for (const id of memberIds) members.delete(id);
  return result.changes;
}

/** Admin batch delete. Cascades member-owned tables and removes rows without foreign keys. */
export async function deleteMembers(memberIds: string[]): Promise<number> {
  if (!memberIds.length) return 0;
  const db = getDatabase();
  const deleted = await db.transaction(async () => {
    const placeholders = memberIds.map(() => "?").join(", ");
    const existing = await db.prepare(`SELECT id FROM members WHERE id IN (${placeholders})`)
      .all<{ id: string }>(...memberIds);
    const ids = existing.map((row) => row.id);
    if (!ids.length) return 0;
    const marks = ids.map(() => "?").join(", ");
    await db.prepare(`DELETE FROM usage_segments WHERE meter_id IN (
        SELECT id FROM usage_meters WHERE member_id IN (${marks}))
      OR (meter_id, day_key) IN (
        SELECT meter_id, day_key FROM usage_days WHERE bill_id IN (
          SELECT id FROM billing_records WHERE member_id IN (${marks})))`).run(...ids, ...ids);
    await db.prepare(`DELETE FROM usage_days WHERE meter_id IN (
        SELECT id FROM usage_meters WHERE member_id IN (${marks}))
      OR bill_id IN (SELECT id FROM billing_records WHERE member_id IN (${marks}))`).run(...ids, ...ids);
    await db.prepare(`DELETE FROM usage_readings WHERE meter_id IN (
      SELECT id FROM usage_meters WHERE member_id IN (${marks}))`).run(...ids);
    await db.prepare(`DELETE FROM usage_meters WHERE member_id IN (${marks})`).run(...ids);
    await db.prepare(`DELETE FROM billing_records WHERE member_id IN (${marks})`).run(...ids);
    await db.prepare(`DELETE FROM opening_requests WHERE member_id IN (${marks})`).run(...ids);
    await db.prepare(`DELETE FROM telegram_subscriptions WHERE member_id IN (${marks})`).run(...ids);
    await db.prepare(`DELETE FROM telegram_notification_outbox WHERE member_id IN (${marks})`).run(...ids);
    await db.prepare(`UPDATE honeypot_hits SET member_id = NULL WHERE member_id IN (${marks})`).run(...ids);
    const result = await db.prepare(`DELETE FROM members WHERE id IN (${marks})`).run(...ids);
    return result.changes;
  });
  for (const id of memberIds) members.delete(id);
  return deleted;
}

/** Active bans for a page of members, keyed by member ID. */
export async function getActiveMemberBans(memberIds: string[]): Promise<Map<string, number>> {
  const ids = parseMemberIds(memberIds);
  if (!ids.length) return new Map();
  const placeholders = ids.map(() => "?").join(", ");
  const rows = await getDatabase().prepare(`SELECT member_id AS memberId, expires_at AS expiresAt
    FROM member_bans WHERE member_id IN (${placeholders}) AND expires_at > ?`)
    .all<{ memberId: string; expiresAt: number }>(...ids, Date.now());
  return new Map(rows.map((row) => [row.memberId, Number(row.expiresAt)]));
}

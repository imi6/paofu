import "server-only";
import { createHash } from "node:crypto";
import { getDatabase } from "./mysql";
import { getTelegramRuntimeConfig } from "./runtime-settings";
import { readTelegramConfig } from "./telegram-config.cjs";

const messages = {
  "opening-approved": { "zh-CN": "你的申请已通过审核。", en: "Your application has been approved." },
  "opening-rejected": { "zh-CN": "你的申请未通过审核。", en: "Your application was not approved." },
  "bill-created": { "zh-CN": "你有一张新账单。", en: "You have a new bill." },
  "bill-verified": { "zh-CN": "你的账单已核定。", en: "Your bill has been verified." },
  "bill-paid": { "zh-CN": "你的账单已结清。", en: "Your bill has been paid." },
};
type Kind = keyof typeof messages;
type Job = { event_key: string; member_id: string; kind: Kind; attempts: number };
type CandidateJob = Job & { due_at: number | string };
type Binding = { telegram_id: string | null; recipient_hash: string | null };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

function configuration() {
  const { origin, username, secret } = readTelegramConfig(process.env);
  const token = process.env.TELEGRAM_NOTIFY_TOKEN?.trim();
  if (!origin || !username || !secret || !token || !/^[1-9]\d{0,15}:[A-Za-z0-9_-]{20,128}$/.test(token)) return null;
  return { origin, token };
}

export function notificationsConfigured(): boolean {
  return configuration() !== null;
}

async function runtimeConfiguration() {
  const config = await getTelegramRuntimeConfig();
  return config?.origin && config.username && config.secret && config.notifyToken
    ? { origin: config.origin, token: config.notifyToken } : null;
}

export async function notificationsConfiguredLive(): Promise<boolean> {
  return (await runtimeConfiguration()) !== null;
}

// Resolve native and linked accounts together. Lock the member even on first opt-in,
// when there is no subscription row to lock at READ COMMITTED.
const binding = `SELECT COALESCE(m.telegram_id, l.telegram_id) AS telegram_id, s.recipient_hash
  FROM members m LEFT JOIN member_telegram_links l ON l.member_id = m.id
  LEFT JOIN telegram_subscriptions s ON s.member_id = m.id WHERE m.id = ?`;

function privateChat(row: Binding | undefined) {
  const id = row?.telegram_id;
  return id && /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id)) ? id : null;
}

// Consent belongs to the current private chat, not to any future binding of this member.
function recipient(row: Binding | undefined) {
  const id = privateChat(row);
  return id && digest(id) === row?.recipient_hash ? id : null;
}

export async function notificationsEnabled(memberId: string): Promise<boolean> {
  return recipient(await getDatabase().prepare(binding).get<Binding>(memberId)) !== null;
}

export async function setNotifications(memberId: string, enabled: boolean): Promise<void> {
  if (enabled && !(await notificationsConfiguredLive())) return;
  const db = getDatabase();
  await db.transaction(async () => {
    const row = await db.prepare(`${binding} FOR UPDATE`).get<Binding>(memberId);
    const id = enabled === true ? privateChat(row) : null;
    if (id) {
      const hash = digest(id);
      if (row?.recipient_hash === hash) return;
      await db.prepare(`INSERT INTO telegram_subscriptions (member_id, recipient_hash) VALUES (?, ?)
        ON DUPLICATE KEY UPDATE recipient_hash = VALUES(recipient_hash)`).run(memberId, hash);
    } else {
      await db.prepare("DELETE FROM telegram_subscriptions WHERE member_id = ?").run(memberId);
    }
    // Keep only a deduplication receipt. Re-enabling must not resurrect pending retries.
    await db.prepare(`UPDATE telegram_notification_outbox SET member_id = NULL, kind = NULL, due_at = NULL
      WHERE member_id = ?`).run(memberId);
  });
}

export async function queueTelegramNotification(memberId: string, kind: Kind, eventId: string): Promise<void> {
  if (!(await notificationsConfiguredLive()) || !Object.hasOwn(messages, kind) || !eventId) return;
  const db = getDatabase();
  // Serialize with cancellation in the caller's business transaction. A duplicate
  // must never change the lease, retry schedule or a completed receipt.
  await db.transaction(async () => {
    const subscribed = await db.prepare("SELECT 1 FROM telegram_subscriptions WHERE member_id = ? FOR UPDATE").get(memberId);
    if (!subscribed) return;
    await db.prepare(`INSERT INTO telegram_notification_outbox (event_key, member_id, kind, due_at)
      VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE event_key = event_key`)
      .run(digest(JSON.stringify([memberId, kind, eventId])), memberId, kind, Date.now());
  });
}

async function message(id: string, kind: Kind, origin: string) {
  const { getBotLocale } = require("@/lib/telegram-workbench") as typeof import("@/lib/telegram-workbench");
  const locale = await getBotLocale(id, "zh-CN");
  const bill = kind.startsWith("bill-");
  const text = bill ? (locale === "en" ? "My bills" : "我的账单") : (locale === "en" ? "My account" : "个人中心");
  const url = new URL(bill ? "/bills" : "/me", origin).href;
  return {
    chat_id: Number(id), text: messages[kind][locale], protect_content: true,
    link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: [[{ text, url }]] },
  };
}

export async function flushTelegramNotifications(limit = 10, fetchImpl: typeof fetch = fetch): Promise<void> {
  const config = await runtimeConfiguration();
  if (!config || !Number.isFinite(limit) || limit < 1 || getDatabase().inTransaction) return;
  const db = getDatabase();
  const candidates = db.prepare(`SELECT event_key, member_id, kind, attempts, due_at
    FROM telegram_notification_outbox WHERE due_at <= ? ORDER BY due_at, seq LIMIT 25`);
  const claim = db.prepare(`UPDATE telegram_notification_outbox SET attempts = attempts + 1, due_at = ?
    WHERE event_key = ? AND due_at <= ?`);
  const claimedRow = db.prepare(`SELECT event_key, member_id, kind, attempts, due_at
    FROM telegram_notification_outbox WHERE event_key = ?`);
  const stillClaimed = db.prepare(`SELECT 1 FROM telegram_notification_outbox
    WHERE event_key = ? AND attempts = ? AND due_at = ? FOR UPDATE`);
  const finish = db.prepare(`UPDATE telegram_notification_outbox SET member_id = NULL, kind = NULL, due_at = NULL
    WHERE event_key = ? AND attempts = ? AND due_at = ?`);
  const retry = db.prepare(`UPDATE telegram_notification_outbox SET due_at = ?
    WHERE event_key = ? AND attempts = ? AND due_at = ?`);
  const blocked = new Set<string>();

  for (let i = 0; i < Math.min(25, Math.floor(limit)); i++) {
    const rows = (await candidates.all<CandidateJob>(Date.now()))
      .filter(row => !blocked.has(row.event_key));
    let job: (Job & { lease: number }) | undefined;
    for (const candidate of rows) {
      try {
        // MySQL 5.7 没有 SKIP LOCKED。短暂降低锁等待时间，逐条尝试锁定，
        // 被其他事务占用的任务直接跳过，继续处理后面的任务。
        const claimed = await db.transaction(async () => {
          await db.exec("SET SESSION innodb_lock_wait_timeout=1");
          try {
            const lease = Date.now() + 60_000;
            const result = await claim.run(lease, candidate.event_key, Date.now());
            if (!result.changes) return;
            const row = await claimedRow.get<CandidateJob>(candidate.event_key);
            if (!row) return;
            return { ...row, attempts: Number(row.attempts), lease };
          } finally {
            await db.exec("SET SESSION innodb_lock_wait_timeout=8");
          }
        });
        if (claimed) {
          job = claimed;
          break;
        }
      } catch (error) {
        if ((error as { code?: unknown })?.code !== "ER_LOCK_WAIT_TIMEOUT") throw error;
        blocked.add(candidate.event_key);
      }
    }
    if (!job) break;
    const owner = [job.event_key, job.attempts, job.lease] as const;
    // Use the same lock order as setNotifications. No transaction spans HTTP.
    const body = await db.transaction(async () => {
      const id = recipient(await db.prepare(`${binding} FOR UPDATE`).get<Binding>(job.member_id));
      if (!id || !Object.hasOwn(messages, job.kind)) {
        await finish.run(...owner);
        return;
      }
      const payload = await message(id, job.kind, config.origin);
      if (await stillClaimed.get(...owner)) return JSON.stringify(payload);
    });
    if (!body || Date.now() >= job.lease) continue;
    let delivered = false;
    let delay = Math.min(3_600_000, 30_000 * 2 ** (job.attempts - 1));
    try {
      const response = await fetchImpl(`https://api.telegram.org/bot${config.token}/sendMessage`, {
        method: "POST", headers: { "content-type": "application/json" }, body,
        redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8_000),
      });
      const data = await response.json();
      delivered = response.ok && data?.ok === true;
      const wait = data?.parameters?.retry_after;
      if (Number.isSafeInteger(wait)) delay = Math.max(delay, Math.min(wait, 86_400) * 1000);
    } catch {
      // Network errors can include the token-bearing URL. Never log or persist them.
    }
    // Both writes are conditional: a canceled or superseded lease cannot be revived.
    if (delivered || job.attempts >= 8) await finish.run(...owner);
    else await retry.run(Date.now() + delay, ...owner);
  }
}

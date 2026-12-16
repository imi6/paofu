import "server-only";
import { createHash } from "node:crypto";
import { getDatabase } from "@/lib/db";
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

function notificationDb() {
  const db = getDatabase();
  db.exec(`
    CREATE TABLE IF NOT EXISTS telegram_subscriptions (
      member_id TEXT PRIMARY KEY, recipient_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS telegram_notification_outbox (
      event_key TEXT PRIMARY KEY, member_id TEXT, kind TEXT, due_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS telegram_notification_due ON telegram_notification_outbox(due_at) WHERE due_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS telegram_notification_member ON telegram_notification_outbox(member_id) WHERE member_id IS NOT NULL;
  `);
  return db;
}

// Consent belongs to the current private chat, not to any future binding of this member.
function privateChat(memberId: string) {
  const { memberById } = require("@/lib/members") as typeof import("@/lib/members");
  const id = memberById(memberId)?.telegramId;
  return id && /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id)) ? id : null;
}

function recipient(db: ReturnType<typeof getDatabase>, memberId: string) {
  const subscription = db.prepare("SELECT recipient_hash FROM telegram_subscriptions WHERE member_id = ?")
    .get(memberId) as { recipient_hash: string } | undefined;
  if (!subscription) return null;
  const id = privateChat(memberId);
  return id && digest(id) === subscription.recipient_hash ? id : null;
}

export function notificationsEnabled(memberId: string): boolean {
  return recipient(notificationDb(), memberId) !== null;
}

export function setNotifications(memberId: string, enabled: boolean): void {
  if (enabled && !notificationsConfigured()) return;
  const db = notificationDb();
  db.transaction(() => {
    const id = enabled === true ? privateChat(memberId) : null;
    if (id) {
      const result = db.prepare(`INSERT INTO telegram_subscriptions (member_id, recipient_hash) VALUES (?, ?)
        ON CONFLICT(member_id) DO UPDATE SET recipient_hash = excluded.recipient_hash
        WHERE recipient_hash != excluded.recipient_hash`).run(memberId, digest(id));
      if (!result.changes) return;
    } else {
      db.prepare("DELETE FROM telegram_subscriptions WHERE member_id = ?").run(memberId);
    }
    // Keep only a deduplication receipt. Re-enabling must not resurrect pending retries.
    db.prepare(`UPDATE telegram_notification_outbox SET member_id = NULL, kind = NULL, due_at = NULL
      WHERE member_id = ?`).run(memberId);
  }).immediate();
}

export function queueTelegramNotification(memberId: string, kind: Kind, eventId: string): void {
  if (!notificationsConfigured() || !Object.hasOwn(messages, kind) || !eventId) return;
  // A single write joins the caller's business transaction, even before members has been initialized.
  notificationDb().prepare(`INSERT INTO telegram_notification_outbox (event_key, member_id, kind, due_at)
    SELECT ?, member_id, ?, ? FROM telegram_subscriptions WHERE member_id = ?
    ON CONFLICT(event_key) DO NOTHING`).run(digest(JSON.stringify([memberId, kind, eventId])), kind, Date.now(), memberId);
}

function message(id: string, kind: Kind, origin: string) {
  const { getBotLocale } = require("@/lib/telegram-workbench") as typeof import("@/lib/telegram-workbench");
  const locale = getBotLocale(id, "zh-CN");
  const bill = kind.startsWith("bill-");
  const text = bill ? (locale === "en" ? "My bills" : "我的账单") : (locale === "en" ? "My account" : "个人中心");
  const url = new URL(bill ? "/bills" : "/me", origin).href;
  return {
    chat_id: Number(id), text: messages[kind][locale], protect_content: true,
    link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: [[{ text, url }]] },
  };
}

export async function flushTelegramNotifications(limit = 10, fetchImpl: typeof fetch = fetch): Promise<void> {
  const config = configuration();
  if (!config || !Number.isFinite(limit) || limit < 1 || getDatabase().inTransaction) return;
  const db = notificationDb();
  // Claim one row at a time, never holding a transaction over HTTP. A crashed worker's lease expires.
  const claim = db.prepare(`UPDATE telegram_notification_outbox SET attempts = attempts + 1, due_at = ?
    WHERE event_key = (SELECT event_key FROM telegram_notification_outbox
      WHERE due_at <= ? ORDER BY due_at, rowid LIMIT 1)
    RETURNING event_key, member_id, kind, attempts`);
  const stillClaimed = db.prepare(`SELECT 1 FROM telegram_notification_outbox
    WHERE event_key = ? AND attempts = ? AND due_at > ?`);
  const finish = db.prepare(`UPDATE telegram_notification_outbox SET member_id = NULL, kind = NULL, due_at = NULL
    WHERE event_key = ? AND attempts = ? AND due_at IS NOT NULL`);
  const retry = db.prepare(`UPDATE telegram_notification_outbox SET due_at = ?
    WHERE event_key = ? AND attempts = ? AND due_at IS NOT NULL`);

  for (let i = 0; i < Math.min(25, Math.floor(limit)); i++) {
    const now = Date.now();
    const job = claim.get(now + 60_000, now) as Job | undefined;
    if (!job) break;
    const id = recipient(db, job.member_id);
    if (!id) {
      finish.run(job.event_key, job.attempts);
      continue;
    }
    const body = JSON.stringify(message(id, job.kind, config.origin));
    // Another worker may have canceled the job while we looked up the binding and locale.
    if (!stillClaimed.get(job.event_key, job.attempts, Date.now())) continue;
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
    if (delivered || job.attempts >= 8) finish.run(job.event_key, job.attempts);
    else retry.run(Date.now() + delay, job.event_key, job.attempts);
  }
}

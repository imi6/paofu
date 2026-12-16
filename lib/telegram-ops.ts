import "server-only";
import { getDatabase } from "./db";
import { commands, readTelegramConfig } from "./telegram-config.cjs";

const day = 86_400_000;
type Outcome = "handled" | "ignored" | "confirmed" | "denied";
export type TelegramResult = { outcome: Outcome; body: object };

// No chat IDs, message content, authentication material or full updates in the operational log.
function operations() {
  const db = getDatabase();
  db.exec(`
    CREATE TABLE IF NOT EXISTS telegram_receipts (
      bot TEXT NOT NULL, update_id INTEGER, outcome TEXT NOT NULL, at INTEGER NOT NULL,
      UNIQUE(bot, update_id)
    );
    CREATE INDEX IF NOT EXISTS telegram_receipts_by_time ON telegram_receipts(bot, at);
    CREATE TABLE IF NOT EXISTS telegram_activity (
      bot TEXT PRIMARY KEY, last_update INTEGER, last_login INTEGER
    );
  `);
  return db;
}

/** Serialize retries and the actual state transition. A failed handler consumes no update ID. */
export function handleTelegramUpdate(username: string, updateId: number, handle: () => TelegramResult): object {
  const db = operations();
  const bot = username.toLowerCase();
  return db.transaction(() => {
    const now = Date.now();
    db.prepare("DELETE FROM telegram_receipts WHERE bot = ? AND at < ?").run(bot, now - 2 * day);
    db.prepare(`INSERT INTO telegram_activity (bot, last_update) VALUES (?, ?)
      ON CONFLICT(bot) DO UPDATE SET last_update = excluded.last_update`).run(bot, now);
    const seen = db.prepare("SELECT 1 FROM telegram_receipts WHERE bot = ? AND update_id = ?").get(bot, updateId);
    const insert = db.prepare("INSERT INTO telegram_receipts (bot, update_id, outcome, at) VALUES (?, ?, ?, ?)");
    if (seen) {
      insert.run(bot, null, "duplicate", now);
      return { ok: true };
    }
    const { outcome, body } = handle();
    insert.run(bot, updateId, outcome, now);
    return body;
  }).immediate();
}

/** Called in the same transaction as the successful browser sign-in, not the bot click. */
export function recordTelegramLogin(username: string) {
  const db = operations();
  const bot = username.toLowerCase();
  const now = Date.now();
  db.prepare("INSERT INTO telegram_receipts (bot, outcome, at) VALUES (?, 'login', ?)").run(bot, now);
  db.prepare(`INSERT INTO telegram_activity (bot, last_login) VALUES (?, ?)
    ON CONFLICT(bot) DO UPDATE SET last_login = excluded.last_login`).run(bot, now);
}

export function getTelegramStatus() {
  const { username, secret, webhookUrl } = readTelegramConfig(process.env);
  const bot = username?.toLowerCase() ?? "";
  const db = operations();
  const activity = db.prepare("SELECT last_update, last_login FROM telegram_activity WHERE bot = ?").get(bot) as
    { last_update: number | null; last_login: number | null } | undefined;
  const counts = db.prepare(`
    SELECT COUNT(update_id) AS processed,
      COUNT(*) FILTER (WHERE outcome = 'ignored') AS ignored,
      COUNT(*) FILTER (WHERE outcome = 'duplicate') AS duplicates,
      COUNT(*) FILTER (WHERE outcome = 'confirmed') AS confirmed,
      COUNT(*) FILTER (WHERE outcome = 'denied') AS denied,
      COUNT(*) FILTER (WHERE outcome = 'login') AS logins
    FROM telegram_receipts WHERE bot = ? AND at >= ?
  `).get(bot, Date.now() - day) as Record<"processed" | "ignored" | "duplicates" | "confirmed" | "denied" | "logins", number>;
  return {
    username, secretReady: Boolean(secret), webhookUrl, commands, ...counts,
    lastUpdateAt: activity?.last_update == null ? null : new Date(activity.last_update).toISOString(),
    lastLoginAt: activity?.last_login == null ? null : new Date(activity.last_login).toISOString(),
  };
}

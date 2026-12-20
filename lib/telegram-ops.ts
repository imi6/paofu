import "server-only";
import { getDatabase } from "./mysql";
import { commands } from "./telegram-config.cjs";
import { getTelegramRuntimeConfig } from "./runtime-settings";

const day = 86_400_000;
type Outcome = "handled" | "ignored" | "confirmed" | "denied";
export type TelegramResult = { outcome: Outcome; body: object };
type StatusRow = Record<"processed" | "ignored" | "duplicates" | "confirmed" | "denied" | "logins", number> & {
  last_update: number | null;
  last_login: number | null;
};

/** Reserve the update ID and commit it only with the handler's state changes. */
export async function handleTelegramUpdate(
  username: string, updateId: number, handle: () => Promise<TelegramResult> | TelegramResult,
): Promise<object> {
  const db = getDatabase();
  const bot = username.toLowerCase();
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.transaction(async () => {
        const now = Date.now();
        await db.prepare("DELETE FROM telegram_receipts WHERE bot = ? AND `at` < ?").run(bot, now - 2 * day);
        // INSERT IGNORE waits for a concurrent unique-key insert and then reports it as a no-op.
        // This avoids the duplicate-key update lock cycle that MySQL 5.7 can raise as a deadlock.
        const claim = await db.prepare(`INSERT IGNORE INTO telegram_receipts (bot, update_id, outcome, \`at\`)
          VALUES (?, ?, 'ignored', ?)`).run(bot, updateId, now);
        let reply: object = { ok: true };
        if (claim.changes === 0) {
          await db.prepare("INSERT INTO telegram_receipts (bot, outcome, `at`) VALUES (?, 'duplicate', ?)").run(bot, now);
        } else {
          const { outcome, body } = await handle();
          // Only the outcome goes into the log, never the message, sender, callback or authentication data.
          await db.prepare("UPDATE telegram_receipts SET outcome = ? WHERE bot = ? AND update_id = ?")
            .run(outcome, bot, updateId);
          reply = body;
        }
        // Take the shared activity lock last, after any member/challenge locks used by sign-in.
        await db.prepare(`INSERT INTO telegram_activity (bot, last_update) VALUES (?, ?)
          ON DUPLICATE KEY UPDATE last_update = GREATEST(COALESCE(telegram_activity.last_update, 0), VALUES(last_update))`)
          .run(bot, now);
        return reply;
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "ER_LOCK_DEADLOCK" || attempt >= 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 5 * (attempt + 1)));
    }
  }
}

/** Called in the same transaction as the successful browser sign-in, not the bot click. */
export async function recordTelegramLogin(username: string): Promise<void> {
  const db = getDatabase();
  const bot = username.toLowerCase();
  await db.transaction(async () => {
    const now = Date.now();
    await db.prepare("INSERT INTO telegram_receipts (bot, outcome, `at`) VALUES (?, 'login', ?)").run(bot, now);
    await db.prepare(`INSERT INTO telegram_activity (bot, last_login) VALUES (?, ?)
      ON DUPLICATE KEY UPDATE last_login = GREATEST(COALESCE(telegram_activity.last_login, 0), VALUES(last_login))`)
      .run(bot, now);
  });
}

export async function getTelegramStatus() {
  const config = await getTelegramRuntimeConfig();
  const username = config?.username ?? null;
  const secret = config?.secret ?? null;
  const webhookUrl = config?.webhookUrl ?? null;
  const bot = username?.toLowerCase() ?? "";
  const row = await getDatabase().prepare(`
    SELECT counts.*, a.last_update, a.last_login
    FROM (
      SELECT COUNT(update_id) AS processed,
        COUNT(CASE WHEN outcome = 'ignored' THEN 1 END) AS ignored,
        COUNT(CASE WHEN outcome = 'duplicate' THEN 1 END) AS duplicates,
        COUNT(CASE WHEN outcome = 'confirmed' THEN 1 END) AS confirmed,
        COUNT(CASE WHEN outcome = 'denied' THEN 1 END) AS denied,
        COUNT(CASE WHEN outcome = 'login' THEN 1 END) AS logins
      FROM telegram_receipts WHERE bot = ? AND \`at\` >= ?
    ) AS counts LEFT JOIN telegram_activity a ON a.bot = ?
  `).get<StatusRow>(bot, Date.now() - day, bot);
  if (!row) throw new Error("Telegram status unavailable");
  const { last_update, last_login, ...counts } = row;
  return {
    username, secretReady: Boolean(secret), webhookUrl, commands, ...counts,
    lastUpdateAt: last_update == null ? null : new Date(last_update).toISOString(),
    lastLoginAt: last_login == null ? null : new Date(last_login).toISOString(),
  };
}

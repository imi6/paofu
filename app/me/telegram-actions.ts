"use server";

import { createHash } from "node:crypto";
import { getDatabase } from "@/lib/mysql";
import {
  cancelMemberLink, currentMember, finishMemberLink, memberLinkStatus, startMemberLink,
} from "@/lib/members";
import { notificationsConfiguredLive, notificationsEnabled, setNotifications } from "@/lib/telegram-notifications";
import { getTelegramAccountConfig } from "@/lib/runtime-settings";

export type TelegramCommand =
  | { action: "status"; ref?: string }
  | { action: "start" }
  | { action: "cancel"; ref: string }
  | { action: "finish"; ref: string; telegramId: string }
  | { action: "unlink"; telegramId: string }
  | { action: "notifications"; enabled: boolean };

export type TelegramView =
  | { kind: "idle" | "disabled" | "expired" | "cancelled" | "session" | "failed" }
  | { kind: "pending"; ref: string; expiresAt: number; telegramId: string | null; confirmed: boolean; url?: string }
  | { kind: "linked"; telegramId: string; notifications: boolean | null; switchBlocked: "native" | "disabled" | null };

async function linked(memberId: string, telegramId: string): Promise<TelegramView> {
  const notifications = await notificationsConfiguredLive() ? await notificationsEnabled(memberId) : null;
  // A native Telegram identity is the member's only login, not a removable link.
  const link = await getDatabase().prepare("SELECT 1 FROM member_telegram_links WHERE member_id = ? AND telegram_id = ?")
    .get(memberId, telegramId);
  const switchBlocked = !link ? "native" : await getTelegramAccountConfig() ? null : "disabled";
  return { kind: "linked", telegramId, notifications, switchBlocked };
}

async function beginLink(id: string, username: string): Promise<TelegramView> {
  const { url, ref, expiresAt } = await startMemberLink(id);
  if (!url.startsWith(`https://t.me/${username}?start=`)) throw new Error("Telegram configuration changed");
  return { kind: "pending", ref, expiresAt, url, telegramId: null, confirmed: false };
}

async function unlinkAndStart(id: string, telegramId: string): Promise<TelegramView> {
  const config = await getTelegramAccountConfig();
  if (!config) return { kind: "failed" };
  const db = getDatabase();
  return db.transaction<TelegramView>(async () => {
    // Match the identity -> member lock order used by Telegram login and finishMemberLink.
    const lock = createHash("sha256").update(`telegram:${telegramId}`).digest("hex");
    await db.prepare(`INSERT INTO telegram_identity_locks (lock_hash) VALUES (?)
      ON DUPLICATE KEY UPDATE lock_hash = lock_hash`).run(lock);
    const owner = await currentMember();
    if (!owner || owner.id !== id) return { kind: "session" };
    if (owner.telegramId !== telegramId) return { kind: "failed" };
    const removed = await db.prepare(`DELETE FROM member_telegram_links WHERE member_id = ? AND telegram_id = ?`)
      .run(owner.id, telegramId);
    if (removed.changes !== 1) return { kind: "failed" };
    await setNotifications(owner.id, false);
    await db.prepare("DELETE FROM member_mfa_challenges WHERE member_id = ? AND telegram_username IS NOT NULL").run(owner.id);
    await db.prepare("DELETE FROM member_telegram_challenges WHERE telegram_id = ?").run(telegramId);
    // startMemberLink requires a local login. Roll back the unlink if it cannot start.
    return beginLink(owner.id, config.username);
  });
}

export async function telegramAction(expectedId: string, command: TelegramCommand): Promise<TelegramView> {
  try {
    const member = await currentMember();
    if (!member || member.id !== expectedId) return { kind: "session" };
    const { id, telegramId } = member;
    if (command.action === "unlink") {
      if (!telegramId || command.telegramId !== telegramId) return { kind: "failed" };
      return await unlinkAndStart(id, telegramId);
    }
    if (telegramId) {
      if (command.action === "notifications" && await notificationsConfiguredLive()) {
        if (typeof command.enabled !== "boolean") return { kind: "failed" };
        await setNotifications(id, command.enabled);
      }
      return await linked(id, telegramId);
    }

    const config = await getTelegramAccountConfig();
    if (!config) return { kind: "disabled" };
    if (command.action === "start") return await beginLink(id, config.username);
    if (command.action === "notifications") return { kind: "failed" };

    const request = await memberLinkStatus(id);
    if (!request && command.action === "status" && command.ref === undefined) return { kind: "idle" };
    if (!request || request.expiresAt <= Date.now() ||
        (command.ref !== undefined && command.ref !== request.ref)) return { kind: "expired" };
    const { ref, expiresAt, confirmed } = request;
    if (command.action === "status") {
      return { kind: "pending", ref, expiresAt, confirmed, telegramId: request.telegramId };
    }
    // Mutations must match the exact request the member reviewed on this page.
    if (command.ref !== ref) return { kind: "expired" };
    if (command.action === "cancel") {
      await cancelMemberLink(id, ref);
      return { kind: "cancelled" };
    }
    if (command.action === "finish" && confirmed && request.telegramId && command.telegramId === request.telegramId) {
      await finishMemberLink(id, ref);
      return await linked(id, request.telegramId);
    }
    return { kind: "failed" };
  } catch {
    // Never return provider errors, configuration or internal challenge data.
    return { kind: "failed" };
  }
}

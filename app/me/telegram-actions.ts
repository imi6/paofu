"use server";

import {
  cancelMemberLink, currentMember, finishMemberLink, memberLinkStatus, startMemberLink,
} from "@/lib/members";
import { notificationsConfiguredLive, notificationsEnabled, setNotifications } from "@/lib/telegram-notifications";
import { getTelegramRuntimeConfig } from "@/lib/runtime-settings";

export type TelegramCommand =
  | { action: "status"; ref?: string }
  | { action: "start" }
  | { action: "cancel"; ref: string }
  | { action: "finish"; ref: string; telegramId: string }
  | { action: "notifications"; enabled: boolean };

export type TelegramView =
  | { kind: "idle" | "disabled" | "expired" | "cancelled" | "session" | "failed" }
  | { kind: "pending"; ref: string; expiresAt: number; telegramId: string | null; confirmed: boolean; url?: string }
  | { kind: "linked"; telegramId: string; notifications: boolean | null };

async function linked(memberId: string, telegramId: string): Promise<TelegramView> {
  const notifications = await notificationsConfiguredLive() ? await notificationsEnabled(memberId) : null;
  return { kind: "linked", telegramId, notifications };
}

export async function telegramAction(expectedId: string, command: TelegramCommand): Promise<TelegramView> {
  try {
    const member = await currentMember();
    if (!member || member.id !== expectedId) return { kind: "session" };
    const { id, telegramId } = member;
    if (telegramId) {
      if (command.action === "notifications" && await notificationsConfiguredLive()) {
        if (typeof command.enabled !== "boolean") return { kind: "failed" };
        await setNotifications(id, command.enabled);
      }
      return await linked(id, telegramId);
    }

    const config = await getTelegramRuntimeConfig();
    if (!config) return { kind: "disabled" };
    if (command.action === "start") {
      const { url, ref, expiresAt } = await startMemberLink(id);
      if (!url.startsWith(`https://t.me/${config.username}?start=`)) return { kind: "failed" };
      return { kind: "pending", ref, expiresAt, url, telegramId: null, confirmed: false };
    }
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

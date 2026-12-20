"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { DataValidationError, saveSiteAnnouncement, VersionConflictError } from "@/lib/db";
import { getI18n } from "@/lib/i18n-server";
import { localizeMessage } from "@/lib/i18n";

export async function saveHomepageNotice(text: string, updatedAt: string) {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target };
  const { t, locale } = await getI18n();
  if (typeof text !== "string" || typeof updatedAt !== "string" || text.length > 300 || updatedAt.length > 64) {
    return { error: t("请检查公告内容，最多 300 个字符。", "Check the announcement. Use at most 300 characters.") };
  }
  try {
    const saved = await saveSiteAnnouncement(text, updatedAt, process.env.ADMIN_USERNAME?.trim() || "管理员");
    revalidatePath("/", "layout");
    return { text: saved.announcement, updatedAt: saved.updatedAt };
  } catch (error) {
    if (error instanceof VersionConflictError) {
      return { error: t("站点资料已更新，请复制草稿，刷新后再保存。", "Site information has changed. Copy your draft, refresh and save again.") };
    }
    return { error: error instanceof DataValidationError ? localizeMessage(error.message, locale)
      : t("公告保存失败，请稍后重试。", "Could not save the announcement. Try again.") };
  }
}

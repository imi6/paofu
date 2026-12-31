"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { DataValidationError, deleteSiteAnnouncement, saveSiteAnnouncement, saveSiteAnnouncementRow, VersionConflictError } from "@/lib/db";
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

export interface SaveAnnouncementRowResult {
  error?: string;
  row?: { id: string; title: string; content: string; updatedAt: string };
}

export async function saveAnnouncementRowAction(id: string | null, title: string, text: string): Promise<SaveAnnouncementRowResult> {
  const target = await adminAccessRedirect();
  if (target) return { error: target };
  const { t, locale } = await getI18n();
  if (typeof title !== "string" || title.length > 80 || typeof text !== "string" || text.length > 300
    || (id !== null && typeof id !== "string")) {
    return { error: t("请检查公告标题和内容，标题最多 80 个字符，内容最多 300 个字符。", "Check the title and content. The title allows up to 80 characters and the content up to 300.") };
  }
  try {
    const saved = await saveSiteAnnouncementRow(id, title, text, process.env.ADMIN_USERNAME?.trim() || "管理员");
    revalidatePath("/", "layout");
    revalidatePath("/admin/announcements");
    return { row: { id: saved.id, title: saved.title, content: saved.content, updatedAt: saved.updatedAt } };
  } catch (error) {
    if (error instanceof VersionConflictError) {
      return { error: t("站点资料已更新，请刷新后再保存。", "Site information has changed. Refresh and save again.") };
    }
    return { error: error instanceof DataValidationError ? localizeMessage(error.message, locale)
      : t("公告保存失败，请稍后重试。", "Could not save the announcement. Try again.") };
  }
}

export async function deleteAnnouncementRowAction(id: string): Promise<{ error?: string }> {
  const target = await adminAccessRedirect();
  if (target) return { error: target };
  const { t, locale } = await getI18n();
  if (typeof id !== "string" || !id) return { error: t("公告不存在，请刷新页面。", "Announcement not found. Refresh the page.") };
  try {
    await deleteSiteAnnouncement(id, process.env.ADMIN_USERNAME?.trim() || "管理员");
    revalidatePath("/", "layout");
    revalidatePath("/admin/announcements");
    return {};
  } catch (error) {
    return { error: error instanceof DataValidationError ? localizeMessage(error.message, locale)
      : t("公告删除失败，请稍后重试。", "Could not delete the announcement. Try again.") };
  }
}

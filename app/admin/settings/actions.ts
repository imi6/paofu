"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { DataValidationError, saveSiteBasics, VersionConflictError } from "../../../lib/db";
import { saveSiteContactLinks } from "@/lib/site-contact-links";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import type { AdminActionResult } from "../admin-action-form";

export async function saveContactLinksAction(formData: FormData): Promise<AdminActionResult> {
  const adminPath = await getRequestAdminPath();
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  try {
    await saveSiteContactLinks({
      telegramUrl: String(formData.get("telegramUrl") ?? ""),
      serviceUrl: String(formData.get("serviceUrl") ?? ""),
    });
  } catch (error) {
    const message = error instanceof DataValidationError ? error.message : "保存失败，请检查输入后重试。";
    return { error: message, redirectTo: adminPath + `/settings?contactError=${encodeURIComponent(message)}` };
  }
  revalidatePath("/");
  revalidatePath("/admin/settings");
  return { redirectTo: adminPath + "/settings?contactSaved=1" };
}

export async function saveSettingsAction(formData: FormData): Promise<AdminActionResult> {
  const adminPath = await getRequestAdminPath();
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const actor = process.env.ADMIN_USERNAME?.trim() || "管理员";
  try {
    await saveSiteBasics({
      siteName: String(formData.get("siteName") ?? ""),
      introduction: String(formData.get("introduction") ?? ""),
      cooperationText: String(formData.get("cooperationText") ?? ""),
      channelUrl: String(formData.get("channelUrl") ?? ""),
      contactUrl: String(formData.get("contactUrl") ?? ""),
      siteUrl: String(formData.get("siteUrl") ?? ""),
      updatedAt: String(formData.get("updatedAt") ?? ""),
    }, actor);
  } catch (error) {
    const message = error instanceof DataValidationError || error instanceof VersionConflictError
      ? error.message : "保存失败，请检查输入后重试。";
    return { error: message, redirectTo: adminPath + `/settings?error=${encodeURIComponent(message)}` };
  }
  revalidatePath("/");
  revalidatePath("/admin/settings");
  return { redirectTo: adminPath + "/settings?saved=1" };
}

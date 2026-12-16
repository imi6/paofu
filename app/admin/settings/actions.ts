"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { hasAdminSession } from "../../../lib/auth";
import { DataValidationError, saveSiteSettings, VersionConflictError } from "../../../lib/db";
import { getRequestAdminPath } from "../../../lib/request-admin-path";

export async function saveSettingsAction(formData: FormData): Promise<void> {
  const adminPath = await getRequestAdminPath();
  if (!(await hasAdminSession())) redirect(adminPath + "/login");
  const actor = process.env.ADMIN_USERNAME?.trim() || "管理员";
  try {
    await saveSiteSettings({
      siteName: String(formData.get("siteName") ?? ""),
      introduction: String(formData.get("introduction") ?? ""),
      announcement: String(formData.get("announcement") ?? ""),
      cooperationText: String(formData.get("cooperationText") ?? ""),
      channelUrl: String(formData.get("channelUrl") ?? ""),
      contactUrl: String(formData.get("contactUrl") ?? ""),
      siteUrl: String(formData.get("siteUrl") ?? ""),
      updatedAt: String(formData.get("updatedAt") ?? ""),
    }, actor);
  } catch (error) {
    const message = error instanceof DataValidationError || error instanceof VersionConflictError
      ? error.message : "保存失败，请检查输入后重试。";
    redirect(adminPath + `/settings?error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/");
  redirect(adminPath + "/settings?saved=1");
}

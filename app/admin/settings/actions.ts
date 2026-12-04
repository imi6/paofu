"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { hasAdminSession } from "../../../lib/auth";
import { DataValidationError, saveSiteSettings } from "../../../lib/db";

export async function saveSettingsAction(formData: FormData): Promise<void> {
  if (!(await hasAdminSession())) redirect("/admin/login");
  const actor = process.env.ADMIN_USERNAME?.trim() || "管理员";
  try {
    saveSiteSettings({
      siteName: String(formData.get("siteName") ?? ""),
      introduction: String(formData.get("introduction") ?? ""),
      announcement: String(formData.get("announcement") ?? ""),
      cooperationText: String(formData.get("cooperationText") ?? ""),
      channelUrl: String(formData.get("channelUrl") ?? ""),
      contactUrl: String(formData.get("contactUrl") ?? ""),
      siteUrl: String(formData.get("siteUrl") ?? ""),
      updatedAt: "",
    }, actor);
  } catch (error) {
    const message = error instanceof DataValidationError ? error.message : "保存失败，请检查输入后重试。";
    redirect(`/admin/settings?error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/");
  redirect("/admin/settings?saved=1");
}

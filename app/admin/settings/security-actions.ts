"use server";

import { revalidatePath } from "next/cache";
import { hasAdminSession } from "@/lib/auth";
import { AdminSecurityValidationError, saveAdminSecurityConfig } from "@/lib/admin-security-settings";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import type { AdminActionResult } from "../admin-action-form";

export async function saveAdminSecurityAction(formData: FormData): Promise<AdminActionResult> {
  const adminPath = await getRequestAdminPath();
  if (!(await hasAdminSession())) return { redirectTo: adminPath + "/login", scroll: true };

  let adminTotpChanged = false;
  try {
    const result = await saveAdminSecurityConfig({
      turnstileSiteKey: String(formData.get("turnstileSiteKey") ?? ""),
      turnstileSecret: String(formData.get("turnstileSecret") ?? ""),
      turnstileHostname: String(formData.get("turnstileHostname") ?? ""),
      adminTotpSecret: String(formData.get("adminTotpSecret") ?? ""),
      adminTotpCode: String(formData.get("adminTotpCode") ?? ""),
      currentAdminTotpCode: String(formData.get("currentAdminTotpCode") ?? ""),
      disableTurnstile: formData.get("disableTurnstile") === "on",
    });
    adminTotpChanged = result.adminTotpChanged;
  } catch (error) {
    const message = error instanceof AdminSecurityValidationError
      ? error.message : "安全设置保存失败，请稍后重试。";
    return { error: message, redirectTo: adminPath + `/settings?securityError=${encodeURIComponent(message)}` };
  }

  revalidatePath("/");
  revalidatePath("/me");
  revalidatePath("/admin/settings");
  if (adminTotpChanged) return { redirectTo: adminPath + "/login?securityUpdated=1", scroll: true };
  return { redirectTo: adminPath + "/settings?securitySaved=1" };
}

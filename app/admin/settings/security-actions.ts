"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { hasAdminSession } from "@/lib/auth";
import { AdminSecurityValidationError, saveAdminSecurityConfig } from "@/lib/admin-security-settings";
import { getRequestAdminPath } from "@/lib/request-admin-path";

export async function saveAdminSecurityAction(formData: FormData): Promise<void> {
  const adminPath = await getRequestAdminPath();
  if (!(await hasAdminSession())) redirect(adminPath + "/login");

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
    redirect(adminPath + `/settings?securityError=${encodeURIComponent(message)}`);
  }

  revalidatePath("/");
  revalidatePath("/me");
  if (adminTotpChanged) redirect(adminPath + "/login?securityUpdated=1");
  redirect(adminPath + "/settings?securitySaved=1");
}

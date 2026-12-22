"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { YesCaptchaConfigError } from "@/lib/yescaptcha-config";
import { saveYesCaptchaSettings } from "@/lib/yescaptcha-settings";
import type { AdminActionResult } from "../admin-action-form";

export async function saveYesCaptchaSettingsAction(formData: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const adminPath = await getRequestAdminPath();
  const path = `${adminPath}/suppliers`;
  try {
    await saveYesCaptchaSettings({
      clientKey: String(formData.get("clientKey") ?? ""),
      proxy: String(formData.get("proxy") ?? ""),
      node: String(formData.get("node") ?? ""),
      clear: formData.get("clear") === "on",
    });
  } catch (error) {
    const message = error instanceof YesCaptchaConfigError
      ? error.message : "过盾配置保存失败，请稍后重试。";
    return { error: message, redirectTo: `${path}?tab=bykey&captchaError=${encodeURIComponent(message)}#yescaptcha-settings` };
  }
  revalidatePath("/admin/suppliers");
  revalidatePath("/admin/bykey");
  revalidatePath(path);
  return { redirectTo: `${path}?tab=bykey&captchaSaved=1#yescaptcha-settings` };
}

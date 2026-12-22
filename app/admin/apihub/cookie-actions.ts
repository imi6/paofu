"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { ApiHubGuardCookieError, saveApiHubGuardCookie } from "@/lib/apihub-guard-cookie";
import type { AdminActionResult } from "../admin-action-form";

export async function saveApiHubGuardCookieAction(formData: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const adminPath = await getRequestAdminPath();
  const path = `${adminPath}/suppliers`;
  try {
    await saveApiHubGuardCookie({
      cookie: String(formData.get("cookie") ?? ""),
      clear: formData.get("clear") === "on",
    });
  } catch (error) {
    const message = error instanceof ApiHubGuardCookieError
      ? error.message : "APIHub 验证 Cookie 保存失败，请稍后重试。";
    return { error: message, redirectTo: `${path}?tab=apihub&cookieError=${encodeURIComponent(message)}#apihub-guard-cookie` };
  }
  revalidatePath("/admin/suppliers");
  revalidatePath(path);
  return { redirectTo: `${path}?tab=apihub&cookieSaved=1#apihub-guard-cookie` };
}

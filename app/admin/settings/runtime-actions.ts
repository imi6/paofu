"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { RuntimeSettingsValidationError, saveRuntimeSettings } from "@/lib/runtime-settings";
import { savePayoutMethodSettings } from "@/lib/payout-method-settings";
import type { AdminActionResult } from "../admin-action-form";

export async function saveRuntimeSettingsAction(formData: FormData): Promise<AdminActionResult> {
  const adminPath = await getRequestAdminPath();
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  try {
    await saveRuntimeSettings({
      telegramPublicUrl: String(formData.get("telegramPublicUrl") ?? ""),
      telegramBotUsername: String(formData.get("telegramBotUsername") ?? ""),
      telegramWebhookSecret: String(formData.get("telegramWebhookSecret") ?? ""),
      telegramNotifyToken: String(formData.get("telegramNotifyToken") ?? ""),
      agentdataSupplierToken: String(formData.get("agentdataSupplierToken") ?? ""),
      agentdataUsageField: String(formData.get("agentdataUsageField") ?? ""),
      agentdataUsageTimezone: String(formData.get("agentdataUsageTimezone") ?? ""),
      agentdataUsageUnit: String(formData.get("agentdataUsageUnit") ?? ""),
      clearTelegramWebhookSecret: formData.get("clearTelegramWebhookSecret") === "on",
      clearTelegramNotifyToken: formData.get("clearTelegramNotifyToken") === "on",
      clearAgentdataSupplierToken: formData.get("clearAgentdataSupplierToken") === "on",
    });
  } catch (error) {
    const message = error instanceof RuntimeSettingsValidationError
      ? error.message : "运行配置保存失败，请稍后重试。";
    return { error: message, redirectTo: adminPath + `/settings?runtimeError=${encodeURIComponent(message)}` };
  }
  revalidatePath("/");
  revalidatePath("/me");
  revalidatePath("/admin/settings");
  revalidatePath("/admin/telegram");
  revalidatePath("/admin/usage");
  return { redirectTo: adminPath + "/settings?runtimeSaved=1" };
}

export async function savePayoutMethodSettingsAction(formData: FormData): Promise<AdminActionResult> {
  const adminPath = await getRequestAdminPath();
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  try {
    await savePayoutMethodSettings({
      alipayEnabled: formData.get("alipayEnabled") === "on",
      wechatEnabled: formData.get("wechatEnabled") === "on",
    });
  } catch {
    return { error: "收款方式设置保存失败，请稍后重试。", redirectTo: adminPath + "/settings?payoutError=1" };
  }
  revalidatePath("/me");
  revalidatePath("/bills");
  revalidatePath("/admin/settings");
  revalidatePath("/admin/withdrawals");
  return { redirectTo: adminPath + "/settings?payoutSaved=1" };
}

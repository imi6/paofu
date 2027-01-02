"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { getI18n } from "@/lib/i18n-server";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { saveSupplierSyncIntervals } from "@/lib/supplier-sync-intervals";
import type { AdminActionResult } from "../admin-action-form";

export async function saveSupplierSyncIntervalsAction(formData: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const { t } = await getI18n();
  const adminPath = await getRequestAdminPath();
  const path = `${adminPath}/suppliers`;
  const input: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (key.startsWith("interval_") && typeof value === "string") {
      input[key.slice("interval_".length)] = value;
    }
  }
  try {
    await saveSupplierSyncIntervals(input, process.env.ADMIN_USERNAME?.trim() || "管理员");
  } catch (error) {
    const message = error instanceof Error && error.message.includes("同步间隔")
      ? error.message
      : t("同步间隔保存失败，请检查后重试。", "Could not save sync intervals. Check the values and try again.");
    return { error: message, redirectTo: `${path}?syncError=${encodeURIComponent(message)}#supplier-sync-interval` };
  }
  revalidatePath("/admin/suppliers");
  revalidatePath(path);
  return { redirectTo: `${path}?syncSaved=1#supplier-sync-interval` };
}

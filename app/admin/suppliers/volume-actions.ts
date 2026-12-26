"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { getI18n } from "@/lib/i18n-server";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { setManualSupplierVolume } from "@/lib/supplier-volume";
import { setCustomSettlementU } from "@/lib/settlement-u";
import type { AdminActionResult } from "../admin-action-form";

export async function saveSupplierManualVolumeAction(formData: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const { t } = await getI18n();
  const adminPath = await getRequestAdminPath();
  const path = `${adminPath}/suppliers`;
  try {
    await setManualSupplierVolume(String(formData.get("amount") ?? ""));
  } catch {
    const message = t("请输入有效的非负金额（最多 4 位小数）。", "Enter a valid non-negative amount (up to 4 decimal places).");
    return { error: message, redirectTo: `${path}?volumeError=${encodeURIComponent(message)}#supplier-volume-manual` };
  }
  revalidatePath("/admin/suppliers");
  revalidatePath("/partner");
  revalidatePath(path);
  return { redirectTo: `${path}?volumeSaved=1#supplier-volume-manual` };
}

export async function saveSettlementUAction(formData: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const { t } = await getI18n();
  const adminPath = await getRequestAdminPath();
  const path = `${adminPath}/suppliers`;
  try {
    await setCustomSettlementU(String(formData.get("amount") ?? ""));
  } catch {
    const message = t("请输入有效的非负金额（最多 4 位小数）。", "Enter a valid non-negative amount (up to 4 decimal places).");
    return { error: message, redirectTo: `${path}?settlementError=${encodeURIComponent(message)}#settlement-u-manual` };
  }
  revalidatePath("/admin/suppliers");
  revalidatePath("/partner");
  revalidatePath("/");
  revalidatePath("/withdrawals");
  revalidatePath(path);
  return { redirectTo: `${path}?settlementSaved=1#settlement-u-manual` };
}

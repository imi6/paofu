"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { verifyAdminActionTotp } from "@/lib/admin-totp-action";
import { clearChangeHistory } from "@/lib/audit-cleanup";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import type { AdminActionResult } from "../admin-action-form";

export async function clearChangeHistoryAction(formData: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const path = (await getRequestAdminPath()) + "/changes";
  const failure = { error: "CLEAR_CHANGES_FAILED", redirectTo: `${path}?clearError=changes#clear-history` };
  try {
    if (!(await verifyAdminActionTotp(formData.get("code")))) return failure;
    await clearChangeHistory();
  } catch {
    return failure;
  }
  revalidatePath("/admin/changes");
  revalidatePath(path);
  return { redirectTo: `${path}?cleared=changes#clear-history` };
}

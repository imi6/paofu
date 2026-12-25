"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import {
  parsePlatformGroupPresetsText,
  PlatformGroupValidationError,
  savePlatformGroups,
} from "@/lib/platform-groups";
import type { AdminActionResult } from "../admin-action-form";

export async function savePlatformGroupsAction(formData: FormData): Promise<AdminActionResult> {
  const adminPath = await getRequestAdminPath();
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  try {
    const groups = parsePlatformGroupPresetsText(String(formData.get("platformGroups") ?? ""));
    await savePlatformGroups(groups);
  } catch (error) {
    const message = error instanceof PlatformGroupValidationError
      ? error.message : "平台分组保存失败，请稍后重试。";
    return { error: message, redirectTo: adminPath + `/settings?platformGroupsError=${encodeURIComponent(message)}` };
  }
  revalidatePath("/", "layout");
  revalidatePath("/platforms");
  revalidatePath("/claim");
  revalidatePath("/admin/settings");
  revalidatePath("/admin/stations");
  return { redirectTo: adminPath + "/settings?platformGroupsSaved=1" };
}

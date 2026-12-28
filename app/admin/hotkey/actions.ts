"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { syncHotkeySnapshots } from "@/lib/hotkey-sync";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import type { AdminActionResult } from "../admin-action-form";

export async function syncHotkeyAction(): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const adminPath = await getRequestAdminPath();
  let status = "idle";
  try {
    status = await syncHotkeySnapshots();
  } catch {
    status = "deferred";
  }
  revalidatePath(adminPath + "/hotkey");
  revalidatePath("/admin/hotkey");
  return { redirectTo: `${adminPath}/hotkey?sync=${status}` };
}

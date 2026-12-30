"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { deletePartnerApplications, deletePartnerTestApplications } from "@/lib/partner-applications";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import type { AdminActionResult } from "../admin-action-form";

function partnersPath(adminPath: string, status: string, count?: number): string {
  const params = new URLSearchParams();
  params.set("deleted", status);
  if (count !== undefined) params.set("count", String(count));
  return `${adminPath}/partners?${params.toString()}`;
}

export async function deletePartnerApplicationsAction(formData: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const adminPath = await getRequestAdminPath();
  const mode = formData.get("mode");
  try {
    let count = 0;
    if (mode === "test") {
      count = await deletePartnerTestApplications();
    } else {
      count = await deletePartnerApplications(formData.getAll("ids"));
    }
    revalidatePath("/admin/partners");
    revalidatePath(`${adminPath}/partners`);
    return { redirectTo: partnersPath(adminPath, "ok", count) };
  } catch {
    return { redirectTo: partnersPath(adminPath, "failed") };
  }
}

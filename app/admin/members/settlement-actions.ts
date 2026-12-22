"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { DataValidationError } from "@/lib/db";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { saveSeatSettlement } from "@/lib/seat-settlements";
import type { AdminActionResult } from "../admin-action-form";

function safeReturnPath(value: FormDataEntryValue | null, adminPath: string, status: string): string {
  const base = `${adminPath}/members`;
  if (typeof value === "string" && value.length <= 2048 && !/[\\\u0000-\u001f\u007f]/.test(value)) {
    try {
      const url = new URL(value, "https://admin.local");
      if (url.origin === "https://admin.local" && url.pathname === base) {
        url.searchParams.set("settlement", status);
        return `${url.pathname}?${url.searchParams.toString()}${url.hash}`;
      }
    } catch {
      // Fall back to the members list below.
    }
  }
  return `${base}?settlement=${status}`;
}

export async function saveSeatSettlementAction(form: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const adminPath = await getRequestAdminPath();
  if (!(form instanceof FormData)) return { redirectTo: safeReturnPath(null, adminPath, "invalid") };

  function single(key: string): string | null {
    const values = form.getAll(key);
    return values.length === 1 && typeof values[0] === "string" ? values[0] : null;
  }

  const returnTo = form.getAll("returnTo").length === 1 ? form.get("returnTo") : null;
  const memberId = single("memberId");
  const stationId = single("stationId");
  const settledUsd = single("settledUsd");
  if (memberId === null || stationId === null || settledUsd === null ||
      !memberId.trim() || !stationId.trim() || !settledUsd.trim()) {
    return { redirectTo: safeReturnPath(returnTo, adminPath, "invalid") };
  }

  try {
    await saveSeatSettlement(memberId, stationId, settledUsd);
  } catch (error) {
    const status = error instanceof DataValidationError ? "invalid" : "failed";
    return { redirectTo: safeReturnPath(returnTo, adminPath, status) };
  }

  revalidatePath("/bills");
  revalidatePath("/me");
  revalidatePath(adminPath + "/members");
  revalidatePath("/admin/members");
  return { redirectTo: safeReturnPath(returnTo, adminPath, "saved") };
}

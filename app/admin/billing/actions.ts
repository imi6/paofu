"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { createBill, markBillPaid, verifyBill } from "@/lib/billing";
import { DataValidationError } from "@/lib/db";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import type { AdminActionResult } from "../admin-action-form";

export async function billingAction(form: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const adminPath = await getRequestAdminPath();

  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  const memberId = field("memberId");
  const url = `${adminPath}/billing?memberId=${encodeURIComponent(memberId)}`;
  const action = field("action");
  try {
    if (action === "create") {
      await createBill({
        memberId,
        quoteKey: field("quoteKey"),
        startDate: field("startDate"),
        endDate: field("endDate"),
        usage: field("usage") || null,
      });
    } else if (action === "verify") {
      await verifyBill(memberId, field("id"), field("usage"));
    } else if (action === "pay") {
      await markBillPaid(memberId, field("id"), field("receipt"));
    } else {
      throw new DataValidationError("未知对账操作。");
    }
  } catch (error) {
    const message = error instanceof DataValidationError ? error.message : "保存失败，请刷新后重试。";
    return { error: message, redirectTo: `${url}&error=${encodeURIComponent(message)}` };
  }
  revalidatePath("/bills");
  revalidatePath("/admin/billing");
  revalidatePath(adminPath + "/billing");
  return { redirectTo: `${url}&saved=${action}` };
}

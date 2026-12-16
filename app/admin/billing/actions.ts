"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { hasAdminSession } from "@/lib/auth";
import { createBill, markBillPaid, verifyBill } from "@/lib/billing";
import { DataValidationError } from "@/lib/db";
import { getRequestAdminPath } from "@/lib/request-admin-path";

export async function billingAction(form: FormData): Promise<void> {
  const adminPath = await getRequestAdminPath();
  if (!(await hasAdminSession())) redirect(adminPath + "/login");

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
    redirect(`${url}&error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/bills");
  revalidatePath(adminPath + "/billing");
  redirect(`${url}&saved=${action}`);
}

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { adminAccessRedirect } from "@/lib/admin-access";
import { DataValidationError } from "@/lib/db";
import { reviewOpening } from "@/lib/opening";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import type { AdminActionResult } from "../admin-action-form";

async function executeReviewOpening(data: FormData): Promise<AdminActionResult & { redirectTo: string }> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const adminPath = await getRequestAdminPath();

  const path = adminPath + "/openings";
  const params = new URLSearchParams();
  const status = data.get("status");
  const page = data.get("page");
  if (status === "all" || status === "pending" || status === "approved" || status === "rejected") params.set("status", status);
  if (typeof page === "string" && /^[1-9]\d{0,7}$/.test(page)) params.set("page", page);

  const id = data.get("id");
  const decision = data.get("decision");
  if (typeof id !== "string" || (decision !== "approve" && decision !== "reject")) {
    params.set("result", "invalid");
    return { error: "invalid", redirectTo: `${path}?${params}` };
  }
  try {
    await reviewOpening(id, decision === "approve");
  } catch (error) {
    const result = error instanceof DataValidationError ? "invalid" : "failed";
    params.set("result", result);
    return { error: result, redirectTo: `${path}?${params}` };
  }
  if (decision === "approve") {
    revalidatePath("/");
    revalidatePath("/admin/inventory");
    revalidatePath(adminPath + "/inventory");
  }
  revalidatePath("/admin/openings");
  revalidatePath(path);
  params.set("result", decision === "approve" ? "approved" : "rejected");
  return { redirectTo: `${path}?${params}` };
}

export async function reviewOpeningInlineAction(data: FormData): Promise<AdminActionResult> {
  return executeReviewOpening(data);
}

export async function reviewOpeningAction(data: FormData): Promise<void> {
  const result = await executeReviewOpening(data);
  redirect(result.redirectTo);
}

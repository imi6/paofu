"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { rejectionReasons } from "@/lib/binding-types";
import { DataValidationError } from "@/lib/db";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { reviewBinding } from "@/lib/station-bindings";
import type { AdminActionResult } from "../admin-action-form";

export async function reviewBindingAction(form: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };

  const path = (await getRequestAdminPath()) + "/openings";
  const invalid = { error: "invalid", redirectTo: `${path}?binding=invalid` };
  if (!(form instanceof FormData)) return invalid;
  const id = form.get("id");
  const decision = form.get("decision");
  if (typeof id !== "string" || !id.trim() || form.getAll("id").length !== 1 ||
      (decision !== "approve" && decision !== "reject") || form.getAll("decision").length !== 1) return invalid;
  const approve = decision === "approve";
  if (approve && (form.get("confirmed") !== "on" || form.getAll("confirmed").length !== 1)) return invalid;
  const reasons = form.getAll("reason");
  const reason = rejectionReasons.find(value => value === reasons[0]);
  if (reasons.length > 1 || (!approve && !reason)) return invalid;

  const actor = process.env.ADMIN_USERNAME?.trim() || "管理员";
  try {
    await reviewBinding(id.trim(), approve, actor, approve ? undefined : reason);
  } catch (error) {
    if (error instanceof DataValidationError) return invalid;
    return { error: "failed", redirectTo: `${path}?binding=failed` };
  }

  revalidatePath("/claim");
  revalidatePath("/me");
  revalidatePath("/unsettled");
  revalidatePath("/admin/openings");
  revalidatePath(path);
  return { redirectTo: `${path}?binding=${approve ? "approved" : "rejected"}` };
}

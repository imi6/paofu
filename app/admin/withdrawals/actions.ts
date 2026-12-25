"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { DataValidationError } from "@/lib/db";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { reviewWithdrawalRequest } from "@/lib/withdrawal-requests";
import type { AdminActionResult } from "../admin-action-form";

const filters = ["pending", "approved", "rejected", "all"] as const;

export async function reviewWithdrawalAction(form: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const adminPath = await getRequestAdminPath();
  const path = adminPath + "/withdrawals";

  function single(key: string): string | null {
    const values = form instanceof FormData ? form.getAll(key) : [];
    return values.length === 1 && typeof values[0] === "string" ? values[0] : null;
  }

  const filterValue = single("filter");
  const filter = filters.find(item => item === filterValue) ?? "pending";
  const stationValue = single("station");
  const station = typeof stationValue === "string" && /^[^\s\0]{1,128}$/.test(stationValue) ? stationValue : null;
  const memberValue = single("member");
  const member = typeof memberValue === "string" && /^[^\s\0]{1,128}$/.test(memberValue) ? memberValue : null;
  const query = (key: "result", value: string) => {
    const params = new URLSearchParams({ status: filter });
    if (station) params.set("station", station);
    if (member) params.set("member", member);
    params.set(key, value);
    return `${path}?${params}`;
  };
  const invalid = { redirectTo: query("result", "invalid") };
  if (!(form instanceof FormData)) return invalid;
  const id = single("id");
  const decision = single("decision");
  if (!id || !id.trim() || (decision !== "approve" && decision !== "reject")) return invalid;
  const reasonValue = single("reason");
  const reason = typeof reasonValue === "string" ? reasonValue.trim() : "";
  if (decision === "reject" && (!reason || reason.length > 500 || /[\u0000-\u001f\u007f]/.test(reason))) {
    return { redirectTo: query("result", "reason") };
  }

  const actor = process.env.ADMIN_USERNAME?.trim() || "管理员";
  try {
    await reviewWithdrawalRequest(id.trim(), decision, actor, decision === "reject" ? reason : undefined);
  } catch (error) {
    if (error instanceof DataValidationError) return invalid;
    return { redirectTo: query("result", "failed") };
  }

  revalidatePath("/bills");
  revalidatePath("/me");
  revalidatePath("/admin/members");
  revalidatePath(adminPath + "/members");
  revalidatePath("/admin/withdrawals");
  revalidatePath(path);
  return { redirectTo: query("result", decision === "approve" ? "approved" : "rejected") };
}

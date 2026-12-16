"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { hasAdminSession } from "@/lib/auth";
import { DataValidationError } from "@/lib/db";
import { reviewOpening } from "@/lib/opening";
import { getRequestAdminPath } from "@/lib/request-admin-path";

export async function reviewOpeningAction(data: FormData): Promise<void> {
  const adminPath = await getRequestAdminPath();
  if (!(await hasAdminSession())) redirect(adminPath + "/login");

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
    redirect(`${path}?${params}`);
  }
  try {
    await reviewOpening(id, decision === "approve");
  } catch (error) {
    params.set("result", error instanceof DataValidationError ? "invalid" : "failed");
    redirect(`${path}?${params}`);
  }
  if (decision === "approve") {
    revalidatePath("/");
    revalidatePath(adminPath + "/inventory");
  }
  revalidatePath(path);
  params.set("result", decision === "approve" ? "approved" : "rejected");
  redirect(`${path}?${params}`);
}

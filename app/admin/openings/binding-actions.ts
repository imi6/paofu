"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { rejectionReasons } from "@/lib/binding-types";
import { DataValidationError } from "@/lib/db";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { adminDeleteBinding, adminDeleteBykeySnapshot, adminUnbindBinding, reviewBinding } from "@/lib/station-bindings";
import type { AdminActionResult } from "../admin-action-form";

const statuses = ["all", "pending", "approved", "rejected"] as const;

function single(form: FormData, key: string): string | null {
  const values = form.getAll(key);
  return values.length === 1 && typeof values[0] === "string" ? values[0] : null;
}

function returnQuery(form: FormData | null, result: string): string {
  const params = new URLSearchParams();
  if (form instanceof FormData) {
    const status = single(form, "status");
    if (status && statuses.includes(status as typeof statuses[number])) params.set("status", status);
    const page = single(form, "page");
    if (page && /^[1-9]\d{0,7}$/.test(page)) params.set("page", page);
    const bindingPage = single(form, "bindingPage");
    if (bindingPage && /^[1-9]\d{0,7}$/.test(bindingPage)) params.set("bindingPage", bindingPage);
  }
  params.set("binding", result);
  return params.toString();
}

function actorName() {
  return process.env.ADMIN_USERNAME?.trim() || "管理员";
}

function revalidateBindingPaths(path: string, adminPath: string) {
  revalidatePath("/claim");
  revalidatePath("/me");
  revalidatePath("/unsettled");
  revalidatePath("/admin/openings");
  revalidatePath(path);
  revalidatePath("/bills");
}

export async function reviewBindingAction(form: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };

  const adminPath = await getRequestAdminPath();
  const path = adminPath + "/openings";
  const invalid = { error: "invalid", redirectTo: `${path}?${returnQuery(form instanceof FormData ? form : null, "invalid")}` };
  if (!(form instanceof FormData)) return invalid;
  const id = single(form, "id");
  const decision = single(form, "decision");
  if (!id || !id.trim() || (decision !== "approve" && decision !== "reject")) return invalid;
  const approve = decision === "approve";
  if (approve && (form.get("confirmed") !== "on" || form.getAll("confirmed").length !== 1)) return invalid;
  const reasons = form.getAll("reason");
  const reason = rejectionReasons.find(value => value === reasons[0]);
  if (reasons.length > 1 || (!approve && !reason)) return invalid;

  try {
    await reviewBinding(id.trim(), approve, actorName(), approve ? undefined : reason);
  } catch (error) {
    if (error instanceof DataValidationError) return invalid;
    return { error: "failed", redirectTo: `${path}?${returnQuery(form, "failed")}` };
  }

  revalidatePath("/claim");
  revalidatePath("/me");
  revalidatePath("/unsettled");
  revalidatePath("/admin/openings");
  revalidatePath(path);
  return { redirectTo: `${path}?${returnQuery(form, approve ? "approved" : "rejected")}` };
}

export async function unbindBindingAction(form: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const adminPath = await getRequestAdminPath();
  const path = adminPath + "/openings";
  const invalid = { error: "invalid", redirectTo: `${path}?${returnQuery(form instanceof FormData ? form : null, "invalid")}` };
  if (!(form instanceof FormData)) return invalid;
  const id = single(form, "id");
  if (!id || !id.trim()) return invalid;

  try {
    await adminUnbindBinding(id.trim(), actorName());
  } catch (error) {
    if (error instanceof DataValidationError) return invalid;
    return { error: "failed", redirectTo: `${path}?${returnQuery(form, "failed")}` };
  }
  revalidateBindingPaths(path, adminPath);
  return { redirectTo: `${path}?${returnQuery(form, "unbound")}` };
}

export async function deleteBindingAction(form: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const adminPath = await getRequestAdminPath();
  const path = adminPath + "/openings";
  const invalid = { error: "invalid", redirectTo: `${path}?${returnQuery(form instanceof FormData ? form : null, "invalid")}` };
  if (!(form instanceof FormData)) return invalid;
  const id = single(form, "id");
  const kind = single(form, "kind");
  if (!id || !id.trim() || (kind !== "binding" && kind !== "bykey_snapshot")) return invalid;

  try {
    if (kind === "bykey_snapshot") await adminDeleteBykeySnapshot(id.trim(), actorName());
    else await adminDeleteBinding(id.trim(), actorName());
  } catch (error) {
    if (error instanceof DataValidationError) return invalid;
    return { error: "failed", redirectTo: `${path}?${returnQuery(form, "failed")}` };
  }
  revalidateBindingPaths(path, adminPath);
  return { redirectTo: `${path}?${returnQuery(form, "deleted")}` };
}

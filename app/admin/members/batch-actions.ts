"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { verifyAdminActionTotp } from "@/lib/admin-totp-action";
import { banMembers, deleteMembers, parseMemberIds, unbanMembers } from "@/lib/honeypot";
import { releaseSeatsForMembers } from "@/lib/inventory";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import type { AdminActionResult } from "../admin-action-form";

type BatchStatus = "ban" | "unban" | "release" | "delete" | "no-selection" | "code" | "failed";

function safeReturnPath(
  value: FormDataEntryValue | null,
  adminPath: string,
  status: BatchStatus,
  counts?: { count?: number; failed?: number },
): string {
  const base = `${adminPath}/members`;
  let target = new URL(base, "https://admin.local");
  if (typeof value === "string" && value.length <= 2048 && !/[\\\u0000-\u001f\u007f]/.test(value)) {
    try {
      const parsed = new URL(value, "https://admin.local");
      if (parsed.origin === "https://admin.local" && parsed.pathname === base) target = parsed;
    } catch {
      // Fall back to the unfiltered member list below.
    }
  }
  target.searchParams.delete("batch");
  target.searchParams.delete("count");
  target.searchParams.delete("failed");
  if (status === "ban" || status === "unban" || status === "release" || status === "delete") target.searchParams.set("batch", status);
  else target.searchParams.set("batchError", status);
  if (counts?.count !== undefined) target.searchParams.set("count", String(counts.count));
  if (counts?.failed) target.searchParams.set("failed", String(counts.failed));
  return `${target.pathname}?${target.searchParams.toString()}${target.hash}`;
}

async function runBatch(
  form: FormData,
  kind: "ban" | "unban" | "release" | "delete",
): Promise<AdminActionResult> {
  const redirect = await adminAccessRedirect();
  if (redirect) return { redirectTo: redirect, scroll: true };
  const adminPath = await getRequestAdminPath();
  const returnTo = form.getAll("returnTo").length === 1 ? form.get("returnTo") : null;
  const ids = parseMemberIds(form.getAll("ids"));
  if (!ids.length) return { redirectTo: safeReturnPath(returnTo, adminPath, "no-selection") };
  try {
    if (!(await verifyAdminActionTotp(form.get("code")))) {
      return { redirectTo: safeReturnPath(returnTo, adminPath, "code") };
    }
    let count = 0;
    let failed = 0;
    const actor = process.env.ADMIN_USERNAME?.trim() || "管理员";
    if (kind === "ban") {
      const days = Number(form.get("days"));
      count = await banMembers(ids, actor, Number.isFinite(days) ? days : 30);
      if (!count) failed = ids.length;
    } else if (kind === "unban") {
      count = await unbanMembers(ids);
      if (!count) failed = ids.length;
    } else if (kind === "release") {
      const result = await releaseSeatsForMembers(ids, actor);
      count = result.released;
      failed = result.failed;
    } else {
      for (const id of ids) {
        const released = await releaseSeatsForMembers([id], actor);
        if (released.failed) {
          failed++;
          continue;
        }
        const removed = await deleteMembers([id]);
        if (removed) count += removed;
        else failed++;
      }
    }
    revalidatePath("/admin/members");
    revalidatePath(adminPath + "/members");
    revalidatePath("/admin/security");
    revalidatePath("/admin/inventory");
    revalidatePath(adminPath + "/security");
    revalidatePath(adminPath + "/inventory");
    revalidatePath("/bills");
    revalidatePath("/me");
    return { redirectTo: safeReturnPath(returnTo, adminPath, kind, { count, failed }) };
  } catch {
    return { redirectTo: safeReturnPath(returnTo, adminPath, "failed") };
  }
}

export async function batchBanMembersAction(form: FormData): Promise<AdminActionResult> {
  return runBatch(form, "ban");
}

export async function batchUnbanMembersAction(form: FormData): Promise<AdminActionResult> {
  return runBatch(form, "unban");
}

export async function batchReleaseMembersAction(form: FormData): Promise<AdminActionResult> {
  return runBatch(form, "release");
}

export async function batchDeleteMembersAction(form: FormData): Promise<AdminActionResult> {
  return runBatch(form, "delete");
}

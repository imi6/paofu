"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { DataValidationError } from "../../../lib/db";
import { listAvailableSeats, releaseSeat, saveInventory } from "../../../lib/inventory";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import type { AvailableSeat } from "../../../lib/portal-types";
import type { AdminActionResult } from "../admin-action-form";

function field(data: FormData, name: string): string {
  const value = data.get(name);
  if (typeof value !== "string") throw new DataValidationError("请刷新页面后重新提交完整表单。");
  return value;
}

export async function saveInventoryAction(data: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const adminPath = await getRequestAdminPath();

  const path = adminPath + "/inventory";
  const params = new URLSearchParams();
  try {
    const stationId = field(data, "stationId");
    if (/^[A-Za-z0-9_-]{1,128}$/.test(stationId)) params.set("station", stationId);
    const revision = field(data, "revision");
    if (!/^\d+$/.test(revision)) throw new DataValidationError("请刷新页面后重新提交。");
    const added = await saveInventory({
      stationId,
      revision: Number(revision),
      mode: field(data, "mode"),
      message: field(data, "message"),
      codes: field(data, "codes"),
    });
    params.set("added", String(added));
  } catch (error) {
    const message = error instanceof DataValidationError ? error.message : "保存失败，请稍后重试。";
    params.set("error", message);
    return { error: message, redirectTo: `${path}?${params}#inventory-editor` };
  }
  revalidatePath("/");
  revalidatePath("/admin/inventory");
  revalidatePath(path);
  return { redirectTo: `${path}?${params}#inventory-editor` };
}

export type AvailableSeatsResult = { seats: AvailableSeat[] } | { error: "UNAUTHORIZED" | "INVALID" | "FAILED" };

/** Admin-only: decrypts unassigned seats for one station on demand when the dialog opens. */
export async function listAvailableSeatsAction(stationId: string): Promise<AvailableSeatsResult> {
  const target = await adminAccessRedirect();
  if (target) return { error: "UNAUTHORIZED" };
  if (typeof stationId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(stationId)) return { error: "INVALID" };
  try {
    return { seats: await listAvailableSeats(stationId) };
  } catch {
    return { error: "FAILED" };
  }
}

export async function releaseSeatAction(data: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const adminPath = await getRequestAdminPath();
  const path = adminPath + "/inventory";
  const params = new URLSearchParams();
  try {
    const stationId = field(data, "stationId");
    if (data.get("filtered") === "1" && /^[A-Za-z0-9_-]{1,128}$/.test(stationId)) params.set("station", stationId);
    const actor = process.env.ADMIN_USERNAME?.trim() || "管理员";
    await releaseSeat(field(data, "seatCode"), actor, {
      stationId,
      memberId: field(data, "memberId"),
      claimedAt: field(data, "claimedAt"),
    });
    params.set("released", "1");
  } catch (error) {
    const message = error instanceof DataValidationError ? error.message : "RELEASE_FAILED";
    params.set("releaseError", message);
    return { error: message, redirectTo: `${path}?${params}#claimed-seats` };
  }
  revalidatePath("/");
  revalidatePath("/claim");
  revalidatePath("/me");
  revalidatePath("/admin/inventory");
  revalidatePath(path);
  revalidatePath("/admin/changes");
  revalidatePath(adminPath + "/changes");
  return { redirectTo: `${path}?${params}#claimed-seats` };
}

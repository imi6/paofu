"use server";

import { revalidatePath } from "next/cache";
import { hasAdminSession } from "../../../lib/auth";
import { DataValidationError } from "../../../lib/db";
import { saveInventory } from "../../../lib/inventory";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import type { AdminActionResult } from "../admin-action-form";

function field(data: FormData, name: string): string {
  const value = data.get(name);
  if (typeof value !== "string") throw new DataValidationError("请刷新页面后重新提交完整表单。");
  return value;
}

export async function saveInventoryAction(data: FormData): Promise<AdminActionResult> {
  const adminPath = await getRequestAdminPath();
  if (!(await hasAdminSession())) return { redirectTo: adminPath + "/login", scroll: true };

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

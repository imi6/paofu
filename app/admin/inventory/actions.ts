"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { DataValidationError } from "../../../lib/db";
import { deleteAvailableSeat, listAvailableSeats, releaseSeat, saveInventory, updateAvailableSeat } from "../../../lib/inventory";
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
    let autoProvision: { provider: "g1" | "apihub" | "kangaroo" | "supper" | "tmd" | "nonoapi" | "bykey" | "hotkey" | "oai" | "8088" | "xlink" | "lk999"; enabled: boolean; targetStock: number; usernamePrefix: string; gasRate?: number; gcpRate?: number } | undefined;
    const autoEnabled = data.get("autoEnabled");
    const autoTarget = data.get("autoTarget");
    const autoPrefix = data.get("autoPrefix");
    const autoProvider = data.get("autoProvider");
    if (autoEnabled !== null || autoTarget !== null || autoPrefix !== null || autoProvider !== null) {
      const targetText = typeof autoTarget === "string" ? autoTarget.trim() : "";
      if (!/^\d{1,3}$/.test(targetText)) {
        throw new DataValidationError("自动开号目标库存必须为 0–500 的整数。");
      }
      const prefixText = typeof autoPrefix === "string" ? autoPrefix.trim() : "";
      if (!/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(prefixText)) {
        throw new DataValidationError("子账号前缀必须为 1–16 位英文字母、数字、连字符或下划线，且以字母开头。");
      }
      const providerText = typeof autoProvider === "string" ? autoProvider.trim() : "g1";
      if (providerText !== "g1" && providerText !== "apihub" && providerText !== "kangaroo" && providerText !== "supper" &&
          providerText !== "tmd" && providerText !== "nonoapi" && providerText !== "bykey" &&
          providerText !== "hotkey" && providerText !== "oai" && providerText !== "8088" && providerText !== "xlink" && providerText !== "lk999") {
        throw new DataValidationError("请选择有效的自动开号平台。");
      }
      const gasText = data.get("autoGasRate");
      const gcpText = data.get("autoGcpRate");
      let gasRate: number | undefined;
      let gcpRate: number | undefined;
      if (gasText !== null || gcpText !== null) {
        const gas = typeof gasText === "string" ? gasText.trim() : "";
        const gcp = typeof gcpText === "string" ? gcpText.trim() : "";
        if (!/^\d{1,3}$/.test(gas) || Number(gas) > 100) {
          throw new DataValidationError("Google AI Studio (AS) 结算比例必须为 0–100 的整数。");
        }
        if (!/^\d{1,3}$/.test(gcp) || Number(gcp) > 100) {
          throw new DataValidationError("GCP 结算比例必须为 0–100 的整数。");
        }
        gasRate = Number(gas);
        gcpRate = Number(gcp);
      }
      autoProvision = {
        provider: providerText,
        enabled: autoEnabled === "1",
        targetStock: Number(targetText),
        usernamePrefix: prefixText,
        ...(gasRate !== undefined ? { gasRate } : {}),
        ...(gcpRate !== undefined ? { gcpRate } : {}),
      };
    }
    let withdrawalDailyLimit: number | null | undefined;
    const dailyLimitRaw = data.get("withdrawalDailyLimit");
    if (dailyLimitRaw !== null) {
      const text = typeof dailyLimitRaw === "string" ? dailyLimitRaw.trim() : "";
      if (text === "") withdrawalDailyLimit = null;
      else if (/^\d{1,2}$/.test(text) && Number(text) >= 1 && Number(text) <= 99) withdrawalDailyLimit = Number(text);
      else throw new DataValidationError("每日提现申请次数必须是 1–99 的整数，留空则使用全局默认。");
    }
    const added = await saveInventory({
      stationId,
      revision: Number(revision),
      mode: field(data, "mode"),
      message: field(data, "message"),
      codes: field(data, "codes"),
      credentialProvider: data.get("credentialProvider") === "hotkey" ? "hotkey"
        : data.get("credentialProvider") === "oai" ? "oai"
          : data.get("credentialProvider") === "8088" ? "8088"
            : data.get("credentialProvider") === "xlink" ? "xlink"
              : data.get("credentialProvider") === "lk999" ? "lk999" : "apihub",
      withdrawalEnabled: data.get("withdrawalEnabled") === "1",
      ...(withdrawalDailyLimit !== undefined ? { withdrawalDailyLimit } : {}),
      ...(autoProvision ? { autoProvision } : {}),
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

type SeatMutationResult = { seats: AvailableSeat[] } | { error: string };

async function refreshAvailableSeats(stationId: string): Promise<SeatMutationResult> {
  const adminPath = await getRequestAdminPath();
  revalidatePath("/");
  revalidatePath("/admin/inventory");
  revalidatePath(adminPath + "/inventory");
  return { seats: await listAvailableSeats(stationId) };
}

/** Admin-only: edit one unassigned seat in the current available stock. */
export async function updateAvailableSeatAction(input: {
  stationId: string;
  code: string;
  username?: string;
  password?: string;
  newCode?: string;
}): Promise<SeatMutationResult> {
  const target = await adminAccessRedirect();
  if (target) return { error: "UNAUTHORIZED" };
  if (!input || typeof input !== "object" ||
      typeof input.stationId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(input.stationId) ||
      typeof input.code !== "string" || input.code.length > 64) return { error: "INVALID" };
  try {
    await updateAvailableSeat(input.stationId, input.code, {
      username: typeof input.username === "string" ? input.username : undefined,
      password: typeof input.password === "string" ? input.password : undefined,
      newCode: typeof input.newCode === "string" ? input.newCode : undefined,
    });
    return await refreshAvailableSeats(input.stationId);
  } catch (error) {
    return { error: error instanceof DataValidationError ? error.message : "保存失败，请稍后重试。" };
  }
}

/** Admin-only: delete one unassigned seat from available stock. */
export async function deleteAvailableSeatAction(stationId: string, code: string): Promise<SeatMutationResult> {
  const target = await adminAccessRedirect();
  if (target) return { error: "UNAUTHORIZED" };
  if (typeof stationId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(stationId) ||
      typeof code !== "string" || code.length > 64) return { error: "INVALID" };
  try {
    await deleteAvailableSeat(stationId, code);
    return await refreshAvailableSeats(stationId);
  } catch (error) {
    return { error: error instanceof DataValidationError ? error.message : "删除失败，请稍后重试。" };
  }
}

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
  params.set("tab", "claimed");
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
    return { error: message, redirectTo: `${path}?${params}` };
  }
  revalidatePath("/");
  revalidatePath("/claim");
  revalidatePath("/me");
  revalidatePath("/admin/inventory");
  revalidatePath(path);
  revalidatePath("/admin/changes");
  revalidatePath(adminPath + "/changes");
  return { redirectTo: `${path}?${params}` };
}

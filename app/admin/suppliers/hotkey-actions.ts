"use server";

import { adminAccessRedirect } from "@/lib/admin-access";
import {
  clearSupplierCredentials,
  getSavedSupplierCredentials,
  saveSupplierCredentials,
  type SupplierCredentialsSummary,
} from "@/lib/admin-supplier-credentials";
import { HotkeyError, readHotkeyPrincipalSummary, type HotkeyPrincipalSummary } from "@/lib/hotkey";
import { getI18n } from "@/lib/i18n-server";
import { persistHotkeyAdminResult } from "@/lib/supplier-sync-worker";

export type HotkeyAdminQueryResult =
  | { ok: true; result?: HotkeyPrincipalSummary; saved?: SupplierCredentialsSummary; warning?: string }
  | { ok: false; message: string; redirectTo?: string; scroll?: boolean; seq?: number };

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export async function queryHotkeyAction(formData: FormData): Promise<HotkeyAdminQueryResult> {
  const target = await adminAccessRedirect();
  if (target) return { ok: false, message: "", redirectTo: target, scroll: true, seq: Date.now() };
  const { t } = await getI18n();
  const action = field(formData, "action") || "query";
  if (action === "save") {
    try {
      const saved = await saveSupplierCredentials("hotkey", field(formData, "username"), field(formData, "password"));
      return { ok: true, saved };
    } catch (error) {
      const message = error instanceof Error && error.message.startsWith("请填写")
        ? error.message : t("Hotkey 总供应商账号密码保存失败，请稍后重试。", "Could not save the Hotkey supplier credentials. Try again later.");
      return { ok: false, message };
    }
  }
  if (action === "clear") {
    try {
      await clearSupplierCredentials("hotkey");
      return { ok: true, saved: { configured: false, usernameMasked: "", updatedAt: null } };
    } catch {
      return { ok: false, message: t("删除已保存的 Hotkey 账号失败，请稍后重试。", "Could not delete the saved Hotkey account. Try again later.") };
    }
  }
  if (action !== "query") return { ok: false, message: t("请求操作无效。", "Invalid request action.") };
  try {
    let username = field(formData, "username");
    let password = field(formData, "password");
    if (!username && !password) {
      const saved = await getSavedSupplierCredentials("hotkey");
      if (!saved) return { ok: false, message: t("还没有保存 Hotkey 总供应商账号密码，请先填写并保存。", "No Hotkey supplier credentials are saved yet. Fill them in and save first.") };
      username = saved.username;
      password = saved.password;
    } else if (!username || !password) {
      return { ok: false, message: t("请同时填写 Hotkey 总供应商账号和密码，或使用已保存的账号。", "Enter both the Hotkey supplier account and password, or use the saved account.") };
    }
    const result = await readHotkeyPrincipalSummary(username, password);
    let warning: string | undefined;
    try {
      await persistHotkeyAdminResult(result);
    } catch {
      console.warn("Hotkey query save failed");
      warning = t("Hotkey 数据已拉取，但保存到数据库失败，请稍后重试。", "Hotkey data was retrieved, but saving it failed. Try again later.");
    }
    return { ok: true, result, ...(warning ? { warning } : {}) };
  } catch (error) {
    if (error instanceof HotkeyError) {
      switch (error.code) {
        case "invalidUsername": return { ok: false, message: t("请填写有效的 Hotkey 总供应商账号。", "Enter a valid Hotkey supplier account.") };
        case "invalidPassword": return { ok: false, message: t("请填写有效的 Hotkey 总供应商密码。", "Enter a valid Hotkey supplier password.") };
        case "auth": return { ok: false, message: t("Hotkey 总供应商账号或密码不正确。", "The Hotkey supplier account or password is incorrect.") };
        case "timeout": return { ok: false, message: t("Hotkey 请求超时，请稍后重试。", "The Hotkey request timed out. Try again later.") };
        case "network": return { ok: false, message: t("暂时无法连接 Hotkey，请稍后重试。", "Could not reach Hotkey. Try again later.") };
        case "unavailable": return { ok: false, message: t("暂时无法从 Hotkey 获取数据，请稍后重试。", "Could not retrieve data from Hotkey. Try again later.") };
        case "upstream": return { ok: false, message: t("Hotkey 平台返回异常，请稍后重试。", "Hotkey returned an error. Try again later.") };
        case "invalidResponse": return { ok: false, message: t("Hotkey 返回的数据不完整，请稍后重试。", "Hotkey returned incomplete data. Try again later.") };
      }
    }
    return { ok: false, message: t("Hotkey 查询失败，请稍后重试。", "The Hotkey query failed. Try again later.") };
  }
}

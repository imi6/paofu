"use server";

import { adminAccessRedirect } from "@/lib/admin-access";
import {
  clearSupplierCredentials,
  getSavedSupplierCredentials,
  saveSupplierCredentials,
  type SupplierCredentialsSummary,
} from "@/lib/admin-supplier-credentials";
import { getI18n } from "@/lib/i18n-server";
import { NonoapiError, readNonoapiSummary, type NonoapiSummary } from "@/lib/nonoapi";
import { persistNonoapiAdminResult } from "@/lib/supplier-sync-worker";

export type NonoapiAdminQueryResult =
  | { ok: true; result?: NonoapiSummary; saved?: SupplierCredentialsSummary; warning?: string }
  | { ok: false; message: string; redirectTo?: string; scroll?: boolean; seq?: number };

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export async function queryNonoapiAction(formData: FormData): Promise<NonoapiAdminQueryResult> {
  const target = await adminAccessRedirect();
  if (target) return { ok: false, message: "", redirectTo: target, scroll: true, seq: Date.now() };
  const { t } = await getI18n();
  const action = field(formData, "action") || "query";
  if (action === "save") {
    try {
      const saved = await saveSupplierCredentials("nonoapi", field(formData, "username"), field(formData, "password"));
      return { ok: true, saved };
    } catch (error) {
      const message = error instanceof Error && error.message.startsWith("请填写")
        ? error.message : t("NonoAPI 总供应商账号密码保存失败，请稍后重试。", "Could not save the NonoAPI supplier credentials. Try again later.");
      return { ok: false, message };
    }
  }
  if (action === "clear") {
    try {
      await clearSupplierCredentials("nonoapi");
      return { ok: true, saved: { configured: false, usernameMasked: "", updatedAt: null } };
    } catch {
      return { ok: false, message: t("删除已保存的 NonoAPI 总供应商账号失败，请稍后重试。", "Could not delete the saved NonoAPI supplier account. Try again later.") };
    }
  }
  if (action !== "query") return { ok: false, message: t("请求操作无效。", "Invalid request action.") };

  try {
    let username = field(formData, "username");
    let password = field(formData, "password");
    if (!username && !password) {
      const saved = await getSavedSupplierCredentials("nonoapi");
      if (!saved) return { ok: false, message: t("还没有保存 NonoAPI 总供应商账号密码，请先填写并保存。", "No NonoAPI supplier credentials are saved yet. Fill them in and save first.") };
      username = saved.username;
      password = saved.password;
    } else if (!username || !password) {
      return { ok: false, message: t("请同时填写 NonoAPI 总供应商账号和密码，或使用已保存的账号。", "Enter both the NonoAPI supplier account and password, or use the saved account.") };
    }
    const result = await readNonoapiSummary(username, password);
    let warning: string | undefined;
    try {
      await persistNonoapiAdminResult(result);
    } catch {
      // Never log database details: they may belong to encrypted supplier records.
      console.warn("Nonoapi query save failed");
      warning = t("NonoAPI 总供应商数据已拉取，但保存到数据库失败，请稍后重试。", "NonoAPI supplier data was retrieved, but saving it failed. Try again later.");
    }
    return { ok: true, result, ...(warning ? { warning } : {}) };
  } catch (error) {
    if (error instanceof NonoapiError) {
      switch (error.code) {
        case "invalidUsername": return { ok: false, message: t("请填写有效的 NonoAPI 总供应商账号。", "Enter a valid NonoAPI supplier account.") };
        case "invalidPassword": return { ok: false, message: t("请填写有效的 NonoAPI 总供应商密码。", "Enter a valid NonoAPI supplier password.") };
        case "auth": return { ok: false, message: t("NonoAPI 总供应商账号或密码不正确。", "The NonoAPI supplier account or password is incorrect.") };
        case "unavailable": return { ok: false, message: t("暂时无法从 NonoAPI 总供应商获取数据，请稍后重试。", "Could not retrieve data from the NonoAPI supplier. Try again later.") };
        case "invalidResponse": return { ok: false, message: t("NonoAPI 总供应商返回的数据不完整，请稍后重试。", "The NonoAPI supplier returned incomplete data. Try again later.") };
        case "rateLimited": return { ok: false, message: t("NonoAPI 总供应商请求过于频繁，请稍后重试。", "The NonoAPI supplier is rate-limiting requests. Try again later.") };
        case "conflict":
        case "rejected": return { ok: false, message: t("NonoAPI 总供应商未接受该操作，请稍后重试。", "The NonoAPI supplier did not accept this request. Try again later.") };
        case "forbidden": return { ok: false, message: t("当前 NonoAPI 总供应商账号没有访问该数据的权限。", "This NonoAPI supplier account does not have permission to access this data.") };
      }
    }
    return { ok: false, message: t("NonoAPI 总供应商查询失败，请稍后重试。", "The NonoAPI supplier query failed. Try again later.") };
  }
}

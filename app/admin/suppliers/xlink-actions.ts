"use server";

import { adminAccessRedirect } from "@/lib/admin-access";
import {
  clearSupplierCredentials,
  getSavedSupplierCredentials,
  saveSupplierCredentials,
  type SupplierCredentialsSummary,
} from "@/lib/admin-supplier-credentials";
import { XlinkError, readXlinkSummary, type XlinkSummary } from "@/lib/xlink";
import { getI18n } from "@/lib/i18n-server";
import { persistXlinkAdminResult } from "@/lib/supplier-sync-worker";

export type XlinkAdminQueryResult =
  | { ok: true; result?: XlinkSummary; saved?: SupplierCredentialsSummary; warning?: string }
  | { ok: false; message: string; redirectTo?: string; scroll?: boolean; seq?: number };

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export async function queryXlinkAction(formData: FormData): Promise<XlinkAdminQueryResult> {
  const target = await adminAccessRedirect();
  if (target) return { ok: false, message: "", redirectTo: target, scroll: true, seq: Date.now() };
  const { t } = await getI18n();
  const action = field(formData, "action") || "query";
  if (action === "save") {
    try {
      const saved = await saveSupplierCredentials("xlink", field(formData, "username"), field(formData, "password"));
      return { ok: true, saved };
    } catch (error) {
      const message = error instanceof Error && error.message.startsWith("请填写")
        ? error.message : t("Xlink 总供应商账号密码保存失败，请稍后重试。", "Could not save the Xlink supplier credentials. Try again later.");
      return { ok: false, message };
    }
  }
  if (action === "clear") {
    try {
      await clearSupplierCredentials("xlink");
      return { ok: true, saved: { configured: false, usernameMasked: "", updatedAt: null } };
    } catch {
      return { ok: false, message: t("删除已保存的 Xlink 账号失败，请稍后重试。", "Could not delete the saved Xlink account. Try again later.") };
    }
  }
  if (action !== "query") return { ok: false, message: t("请求操作无效。", "Invalid request action.") };
  try {
    let username = field(formData, "username");
    let password = field(formData, "password");
    if (!username && !password) {
      const saved = await getSavedSupplierCredentials("xlink");
      if (!saved) return { ok: false, message: t("还没有保存 Xlink 总供应商账号密码，请先填写并保存。", "No Xlink supplier credentials are saved yet. Fill them in and save first.") };
      username = saved.username;
      password = saved.password;
    } else if (!username || !password) {
      return { ok: false, message: t("请同时填写 Xlink 总供应商账号和密码，或使用已保存的账号。", "Enter both the Xlink supplier account and password, or use the saved account.") };
    }
    const result = await readXlinkSummary(username, password);
    let warning: string | undefined;
    try {
      await persistXlinkAdminResult(result);
    } catch {
      console.warn("Xlink query save failed");
      warning = t("Xlink 数据已拉取，但保存到数据库失败，请稍后重试。", "Xlink data was retrieved, but saving it failed. Try again later.");
    }
    return { ok: true, result, ...(warning ? { warning } : {}) };
  } catch (error) {
    if (error instanceof XlinkError) {
      switch (error.code) {
        case "invalidUsername": return { ok: false, message: t("请填写有效的 Xlink 总供应商账号。", "Enter a valid Xlink supplier account.") };
        case "invalidPassword": return { ok: false, message: t("请填写有效的 Xlink 总供应商密码。", "Enter a valid Xlink supplier password.") };
        case "auth": return { ok: false, message: t("Xlink 总供应商账号或密码不正确。", "The Xlink supplier account or password is incorrect.") };
        case "timeout": return { ok: false, message: t("Xlink 请求超时，请稍后重试。", "The Xlink request timed out. Try again later.") };
        case "network": return { ok: false, message: t("暂时无法连接 Xlink 平台，请稍后重试。", "Could not reach the Xlink platform. Try again later.") };
        case "unavailable": return { ok: false, message: t("暂时无法从 Xlink 平台获取数据，请稍后重试。", "Could not retrieve data from the Xlink platform. Try again later.") };
        case "upstream": return { ok: false, message: t("Xlink 平台返回异常，请稍后重试。", "The Xlink platform returned an error. Try again later.") };
        case "invalidResponse": return { ok: false, message: t("Xlink 返回的数据不完整，请稍后重试。", "The Xlink platform returned incomplete data. Try again later.") };
        case "rateLimited": return { ok: false, message: t("Xlink 平台请求过于频繁，请稍后重试。", "The Xlink platform is rate limiting requests. Try again later.") };
      }
    }
    return { ok: false, message: t("Xlink 查询失败，请稍后重试。", "The Xlink query failed. Try again later.") };
  }
}

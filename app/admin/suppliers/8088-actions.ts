"use server";

import { adminAccessRedirect } from "@/lib/admin-access";
import {
  clearSupplierCredentials,
  getSavedSupplierCredentials,
  saveSupplierCredentials,
  type SupplierCredentialsSummary,
} from "@/lib/admin-supplier-credentials";
import { Gateway8088Error, readGateway8088Summary, type Gateway8088Summary } from "@/lib/8088";
import { getI18n } from "@/lib/i18n-server";
import { persistGateway8088AdminResult } from "@/lib/supplier-sync-worker";

export type Gateway8088AdminQueryResult =
  | { ok: true; result?: Gateway8088Summary; saved?: SupplierCredentialsSummary; warning?: string }
  | { ok: false; message: string; redirectTo?: string; scroll?: boolean; seq?: number };

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export async function queryGateway8088Action(formData: FormData): Promise<Gateway8088AdminQueryResult> {
  const target = await adminAccessRedirect();
  if (target) return { ok: false, message: "", redirectTo: target, scroll: true, seq: Date.now() };
  const { t } = await getI18n();
  const action = field(formData, "action") || "query";
  if (action === "save") {
    try {
      const saved = await saveSupplierCredentials("8088", field(formData, "username"), field(formData, "password"));
      return { ok: true, saved };
    } catch (error) {
      const message = error instanceof Error && error.message.startsWith("请填写")
        ? error.message : t("8088 总供货商账号密码保存失败，请稍后重试。", "Could not save the 8088 supplier credentials. Try again later.");
      return { ok: false, message };
    }
  }
  if (action === "clear") {
    try {
      await clearSupplierCredentials("8088");
      return { ok: true, saved: { configured: false, usernameMasked: "", updatedAt: null } };
    } catch {
      return { ok: false, message: t("删除已保存的 8088 账号失败，请稍后重试。", "Could not delete the saved 8088 account. Try again later.") };
    }
  }
  if (action !== "query") return { ok: false, message: t("请求操作无效。", "Invalid request action.") };
  try {
    let username = field(formData, "username");
    let password = field(formData, "password");
    if (!username && !password) {
      const saved = await getSavedSupplierCredentials("8088");
      if (!saved) return { ok: false, message: t("还没有保存 8088 总供货商账号密码，请先填写并保存。", "No 8088 supplier credentials are saved yet. Fill them in and save first.") };
      username = saved.username;
      password = saved.password;
    } else if (!username || !password) {
      return { ok: false, message: t("请同时填写 8088 总供货商账号和密码，或使用已保存的账号。", "Enter both the 8088 supplier account and password, or use the saved account.") };
    }
    const result = await readGateway8088Summary(username, password);
    let warning: string | undefined;
    try {
      await persistGateway8088AdminResult(result);
    } catch {
      console.warn("8088 query save failed");
      warning = t("8088 数据已拉取，但保存到数据库失败，请稍后重试。", "8088 data was retrieved, but saving it failed. Try again later.");
    }
    return { ok: true, result, ...(warning ? { warning } : {}) };
  } catch (error) {
    if (error instanceof Gateway8088Error) {
      switch (error.code) {
        case "invalidUsername": return { ok: false, message: t("请填写有效的 8088 总供货商账号。", "Enter a valid 8088 supplier account.") };
        case "invalidPassword": return { ok: false, message: t("请填写有效的 8088 总供货商密码。", "Enter a valid 8088 supplier password.") };
        case "auth": return { ok: false, message: t("8088 总供货商账号或密码不正确。", "The 8088 supplier account or password is incorrect.") };
        case "timeout": return { ok: false, message: t("8088 请求超时，请稍后重试。", "The 8088 request timed out. Try again later.") };
        case "network": return { ok: false, message: t("暂时无法连接 8088 平台，请稍后重试。", "Could not reach the 8088 platform. Try again later.") };
        case "unavailable": return { ok: false, message: t("暂时无法从 8088 平台获取数据，请稍后重试。", "Could not retrieve data from the 8088 platform. Try again later.") };
        case "upstream": return { ok: false, message: t("8088 平台返回异常，请稍后重试。", "The 8088 platform returned an error. Try again later.") };
        case "invalidResponse": return { ok: false, message: t("8088 返回的数据不完整，请稍后重试。", "The 8088 platform returned incomplete data. Try again later.") };
        case "rateLimited": return { ok: false, message: t("8088 平台请求过于频繁，请稍后重试。", "The 8088 platform is rate limiting requests. Try again later.") };
      }
    }
    return { ok: false, message: t("8088 查询失败，请稍后重试。", "The 8088 query failed. Try again later.") };
  }
}

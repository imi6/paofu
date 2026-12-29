"use server";

import { adminAccessRedirect } from "@/lib/admin-access";
import {
  clearSupplierCredentials,
  getSavedSupplierCredentials,
  saveSupplierCredentials,
  type SupplierCredentialsSummary,
} from "@/lib/admin-supplier-credentials";
import { OaiError, readOaiSummary, type OaiSummary } from "@/lib/oai";
import { getI18n } from "@/lib/i18n-server";
import { persistOaiAdminResult } from "@/lib/supplier-sync-worker";

export type OaiAdminQueryResult =
  | { ok: true; result?: OaiSummary; saved?: SupplierCredentialsSummary; warning?: string }
  | { ok: false; message: string; redirectTo?: string; scroll?: boolean; seq?: number };

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export async function queryOaiAction(formData: FormData): Promise<OaiAdminQueryResult> {
  const target = await adminAccessRedirect();
  if (target) return { ok: false, message: "", redirectTo: target, scroll: true, seq: Date.now() };
  const { t } = await getI18n();
  const action = field(formData, "action") || "query";
  if (action === "save") {
    try {
      const saved = await saveSupplierCredentials("oai", field(formData, "username"), field(formData, "password"));
      return { ok: true, saved };
    } catch (error) {
      const message = error instanceof Error && error.message.startsWith("请填写")
        ? error.message : t("OAI 总供应商账号密码保存失败，请稍后重试。", "Could not save the OAI supplier credentials. Try again later.");
      return { ok: false, message };
    }
  }
  if (action === "clear") {
    try {
      await clearSupplierCredentials("oai");
      return { ok: true, saved: { configured: false, usernameMasked: "", updatedAt: null } };
    } catch {
      return { ok: false, message: t("删除已保存的 OAI 账号失败，请稍后重试。", "Could not delete the saved OAI account. Try again later.") };
    }
  }
  if (action !== "query") return { ok: false, message: t("请求操作无效。", "Invalid request action.") };
  try {
    let username = field(formData, "username");
    let password = field(formData, "password");
    if (!username && !password) {
      const saved = await getSavedSupplierCredentials("oai");
      if (!saved) return { ok: false, message: t("还没有保存 OAI 总供应商账号密码，请先填写并保存。", "No OAI supplier credentials are saved yet. Fill them in and save first.") };
      username = saved.username;
      password = saved.password;
    } else if (!username || !password) {
      return { ok: false, message: t("请同时填写 OAI 总供应商账号和密码，或使用已保存的账号。", "Enter both the OAI supplier account and password, or use the saved account.") };
    }
    const result = await readOaiSummary(username, password);
    let warning: string | undefined;
    try {
      await persistOaiAdminResult(result);
    } catch {
      console.warn("OAI query save failed");
      warning = t("OAI 数据已拉取，但保存到数据库失败，请稍后重试。", "OAI data was retrieved, but saving it failed. Try again later.");
    }
    return { ok: true, result, ...(warning ? { warning } : {}) };
  } catch (error) {
    if (error instanceof OaiError) {
      switch (error.code) {
        case "invalidUsername": return { ok: false, message: t("请填写有效的 OAI 总供应商账号。", "Enter a valid OAI supplier account.") };
        case "invalidPassword": return { ok: false, message: t("请填写有效的 OAI 总供应商密码。", "Enter a valid OAI supplier password.") };
        case "auth": return { ok: false, message: t("OAI 总供应商账号或密码不正确。", "The OAI supplier account or password is incorrect.") };
        case "timeout": return { ok: false, message: t("OAI 请求超时，请稍后重试。", "The OAI request timed out. Try again later.") };
        case "network": return { ok: false, message: t("暂时无法连接 OAI 平台，请稍后重试。", "Could not reach the OAI platform. Try again later.") };
        case "unavailable": return { ok: false, message: t("暂时无法从 OAI 平台获取数据，请稍后重试。", "Could not retrieve data from the OAI platform. Try again later.") };
        case "upstream": return { ok: false, message: t("OAI 平台返回异常，请稍后重试。", "The OAI platform returned an error. Try again later.") };
        case "invalidResponse": return { ok: false, message: t("OAI 返回的数据不完整，请稍后重试。", "The OAI platform returned incomplete data. Try again later.") };
        case "rateLimited": return { ok: false, message: t("OAI 平台请求过于频繁，请稍后重试。", "The OAI platform is rate limiting requests. Try again later.") };
      }
    }
    return { ok: false, message: t("OAI 查询失败，请稍后重试。", "The OAI query failed. Try again later.") };
  }
}

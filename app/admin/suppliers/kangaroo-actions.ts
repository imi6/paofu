"use server";

import { adminAccessRedirect } from "@/lib/admin-access";
import {
  clearSupplierCredentials,
  getSavedSupplierCredentials,
  saveSupplierCredentials,
  type SupplierCredentialsSummary,
} from "@/lib/admin-supplier-credentials";
import { getI18n } from "@/lib/i18n-server";
import { KangarooError, readKangarooSummary, type KangarooSummary } from "@/lib/kangaroo";
import { persistKangarooAdminResult } from "@/lib/supplier-sync-worker";

export type KangarooAdminQueryResult =
  | { ok: true; result?: KangarooSummary; saved?: SupplierCredentialsSummary; warning?: string }
  | { ok: false; message: string; redirectTo?: string; scroll?: boolean; seq?: number };

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export async function queryKangarooAction(formData: FormData): Promise<KangarooAdminQueryResult> {
  const target = await adminAccessRedirect();
  if (target) return { ok: false, message: "", redirectTo: target, scroll: true, seq: Date.now() };
  const { t } = await getI18n();
  const action = field(formData, "action") || "query";
  if (action === "save") {
    try {
      const saved = await saveSupplierCredentials("kangaroo", field(formData, "username"), field(formData, "password"));
      return { ok: true, saved };
    } catch (error) {
      const message = error instanceof Error && error.message.startsWith("请填写")
        ? error.message : t("袋鼠总供货商账号密码保存失败，请稍后重试。", "Could not save the Kangaroo supplier credentials. Try again later.");
      return { ok: false, message };
    }
  }
  if (action === "clear") {
    try {
      await clearSupplierCredentials("kangaroo");
      return { ok: true, saved: { configured: false, usernameMasked: "", updatedAt: null } };
    } catch {
      return { ok: false, message: t("删除已保存的袋鼠总供货商账号失败，请稍后重试。", "Could not delete the saved Kangaroo supplier account. Try again later.") };
    }
  }
  if (action !== "query") return { ok: false, message: t("请求操作无效。", "Invalid request action.") };

  try {
    let username = field(formData, "username");
    let password = field(formData, "password");
    if (!username && !password) {
      const saved = await getSavedSupplierCredentials("kangaroo");
      if (!saved) return { ok: false, message: t("还没有保存袋鼠总供货商账号密码，请先填写并保存。", "No Kangaroo supplier credentials are saved yet. Fill them in and save first.") };
      username = saved.username;
      password = saved.password;
    } else if (!username || !password) {
      return { ok: false, message: t("请同时填写袋鼠总供货商账号和密码，或使用已保存的账号。", "Enter both the Kangaroo supplier account and password, or use the saved account.") };
    }
    const result = await readKangarooSummary(username, password);
    let warning: string | undefined;
    try {
      await persistKangarooAdminResult(result);
    } catch {
      // Never log database details: they may belong to encrypted supplier records.
      console.warn("Kangaroo query save failed");
      warning = t("袋鼠总供货商数据已拉取，但保存到数据库失败，请稍后重试。", "Kangaroo supplier data was retrieved, but saving it failed. Try again later.");
    }
    return { ok: true, result, ...(warning ? { warning } : {}) };
  } catch (error) {
    if (error instanceof KangarooError) {
      switch (error.code) {
        case "invalidUsername": return { ok: false, message: t("请填写有效的袋鼠总供货商账号。", "Enter a valid Kangaroo supplier account.") };
        case "invalidPassword": return { ok: false, message: t("请填写有效的袋鼠总供货商密码。", "Enter a valid Kangaroo supplier password.") };
        case "auth": return { ok: false, message: t("袋鼠总供货商账号或密码不正确。", "The Kangaroo supplier account or password is incorrect.") };
        case "unavailable": return { ok: false, message: t("暂时无法从袋鼠总供货商获取数据，请稍后重试。", "Could not retrieve data from the Kangaroo supplier. Try again later.") };
        case "invalidResponse": return { ok: false, message: t("袋鼠总供货商返回的数据不完整，请稍后重试。", "The Kangaroo supplier returned incomplete data. Try again later.") };
        case "rateLimited": return { ok: false, message: t("袋鼠总供货商请求过于频繁，请稍后重试。", "The Kangaroo supplier is rate-limiting requests. Try again later.") };
        case "paused":
          return { ok: false, message: t("袋鼠总供货商已暂停子供应商开通。", "The Kangaroo supplier has paused onboarding sub-suppliers.") };
        case "conflict":
        case "rejected": return { ok: false, message: t("袋鼠总供货商未接受该操作，请稍后重试。", "The Kangaroo supplier did not accept this request. Try again later.") };
      }
    }
    return { ok: false, message: t("袋鼠总供货商查询失败，请稍后重试。", "The Kangaroo supplier query failed. Try again later.") };
  }
}

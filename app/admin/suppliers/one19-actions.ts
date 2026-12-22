"use server";

import { adminAccessRedirect } from "@/lib/admin-access";
import {
  clearSupplierCredentials,
  getSavedSupplierCredentials,
  saveSupplierCredentials,
  type SupplierCredentialsSummary,
} from "@/lib/admin-supplier-credentials";
import { getI18n } from "@/lib/i18n-server";
import { One19Error, one19ErrorMessage, readOne19Finance, type One19KnifeSummary } from "@/lib/one19";
import { persistOne19AdminResult } from "@/lib/supplier-sync-worker";

export type One19AdminQueryResult =
  | { ok: true; result?: One19KnifeSummary; saved?: SupplierCredentialsSummary; warning?: string }
  | { ok: false; message: string; redirectTo?: string; scroll?: boolean; seq?: number };

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export async function queryOne19Action(formData: FormData): Promise<One19AdminQueryResult> {
  const target = await adminAccessRedirect();
  if (target) return { ok: false, message: "", redirectTo: target, scroll: true, seq: Date.now() };
  const { t } = await getI18n();
  const action = field(formData, "action") || "query";
  if (action === "save") {
    try {
      const saved = await saveSupplierCredentials("119", field(formData, "username"), field(formData, "password"));
      return { ok: true, saved };
    } catch (error) {
      const message = error instanceof Error && error.message.startsWith("请填写")
        ? error.message : t("119 账号密码保存失败，请稍后重试。", "Could not save the 119 platform credentials. Try again later.");
      return { ok: false, message };
    }
  }
  if (action === "clear") {
    try {
      await clearSupplierCredentials("119");
      return { ok: true, saved: { configured: false, usernameMasked: "", updatedAt: null } };
    } catch {
      return { ok: false, message: t("删除已保存的 119 账号失败，请稍后重试。", "Could not delete the saved 119 platform account. Try again later.") };
    }
  }
  if (action !== "query") return { ok: false, message: t("请求操作无效。", "Invalid request action.") };

  try {
    let username = field(formData, "username");
    let password = field(formData, "password");
    if (!username && !password) {
      const saved = await getSavedSupplierCredentials("119");
      if (!saved) return { ok: false, message: t("还没有保存 119 平台账号密码，请先填写并保存。", "No 119 platform credentials are saved yet. Fill them in and save first.") };
      username = saved.username;
      password = saved.password;
    } else if (!username || !password) {
      return { ok: false, message: t("请同时填写 119 平台账号和密码，或使用已保存的账号。", "Enter both the 119 platform account and password, or use the saved account.") };
    }
    const result = await readOne19Finance(username, password);
    let warning: string | undefined;
    try {
      await persistOne19AdminResult(result);
    } catch {
      // Never log database details: they may belong to encrypted supplier records.
      console.warn("119 query save failed");
      warning = t("119 数据已拉取，但保存到数据库失败，请稍后重试。", "119 data was retrieved, but saving it failed. Try again later.");
    }
    return { ok: true, result, ...(warning ? { warning } : {}) };
  } catch (error) {
    if (error instanceof One19Error) {
      switch (error.code) {
        case "invalidUsername": return { ok: false, message: t("请填写有效的 119 平台账号。", "Enter a valid 119 platform account.") };
        case "invalidPassword": return { ok: false, message: t("请填写有效的 119 平台密码。", "Enter a valid 119 platform password.") };
        case "auth": return { ok: false, message: t("119 平台账号或密码不正确。", "The 119 platform account or password is incorrect.") };
        case "unavailable": return { ok: false, message: t("暂时无法从 119 平台获取数据，请稍后重试。", "Could not retrieve data from the 119 platform. Try again later.") };
        case "invalidResponse": return { ok: false, message: t("119 平台返回的数据不完整，请稍后重试。", "The 119 platform returned incomplete data. Try again later.") };
        case "invalidBillShape": return { ok: false, message: t("119 平台账单格式暂时无法识别，请联系管理员。", "The 119 platform bill format could not be recognized. Contact the administrator.") };
      }
    }
    return { ok: false, message: t("119 查询失败，请稍后重试。", "The 119 query failed. Try again later.") };
  }
}

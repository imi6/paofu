"use server";

import { adminAccessRedirect } from "@/lib/admin-access";
import {
  clearSupplierCredentials,
  getSavedSupplierCredentials,
  saveSupplierCredentials,
  type SupplierCredentialsSummary,
} from "@/lib/admin-supplier-credentials";
import { G1Error, readG1Summary, type G1Summary } from "@/lib/g1";
import { getI18n } from "@/lib/i18n-server";
import { persistG1AdminResult } from "@/lib/supplier-sync-worker";

export type G1AdminQueryResult =
  | { ok: true; result?: G1Summary; saved?: SupplierCredentialsSummary; warning?: string }
  | { ok: false; message: string; redirectTo?: string; scroll?: boolean; seq?: number };

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export async function queryG1Action(formData: FormData): Promise<G1AdminQueryResult> {
  const target = await adminAccessRedirect();
  if (target) return { ok: false, message: "", redirectTo: target, scroll: true, seq: Date.now() };
  const { t } = await getI18n();
  const action = field(formData, "action") || "query";
  if (action === "save") {
    try {
      const saved = await saveSupplierCredentials("g1", field(formData, "username"), field(formData, "password"));
      return { ok: true, saved };
    } catch (error) {
      const message = error instanceof Error && error.message.startsWith("请填写")
        ? error.message : t("G1 平台账号密码保存失败，请稍后重试。", "Could not save the G1 platform credentials. Try again later.");
      return { ok: false, message };
    }
  }
  if (action === "clear") {
    try {
      await clearSupplierCredentials("g1");
      return { ok: true, saved: { configured: false, usernameMasked: "", updatedAt: null } };
    } catch {
      return { ok: false, message: t("删除已保存的 G1 账号失败，请稍后重试。", "Could not delete the saved G1 platform account. Try again later.") };
    }
  }
  if (action !== "query") return { ok: false, message: t("请求操作无效。", "Invalid request action.") };

  try {
    let username = field(formData, "username");
    let password = field(formData, "password");
    if (!username && !password) {
      const saved = await getSavedSupplierCredentials("g1");
      if (!saved) return { ok: false, message: t("还没有保存 G1 平台账号密码，请先填写并保存。", "No G1 platform credentials are saved yet. Fill them in and save first.") };
      username = saved.username;
      password = saved.password;
    } else if (!username || !password) {
      return { ok: false, message: t("请同时填写 G1 平台账号和密码，或使用已保存的账号。", "Enter both the G1 platform account and password, or use the saved account.") };
    }
    const result = await readG1Summary(username, password);
    let warning: string | undefined;
    try {
      await persistG1AdminResult(result);
    } catch {
      // Never log database details: they may belong to encrypted supplier records.
      console.warn("G1 query save failed");
      warning = t("G1 数据已拉取，但保存到数据库失败，请稍后重试。", "G1 data was retrieved, but saving it failed. Try again later.");
    }
    return { ok: true, result, ...(warning ? { warning } : {}) };
  } catch (error) {
    if (error instanceof G1Error) {
      switch (error.code) {
        case "invalidUsername": return { ok: false, message: t("请填写有效的 G1 平台账号。", "Enter a valid G1 platform account.") };
        case "invalidPassword": return { ok: false, message: t("请填写有效的 G1 平台密码。", "Enter a valid G1 platform password.") };
        case "auth": return { ok: false, message: t("G1 平台账号或密码不正确。", "The G1 platform account or password is incorrect.") };
        case "unavailable": return { ok: false, message: t("暂时无法从 G1 平台获取数据，请稍后重试。", "Could not retrieve data from the G1 platform. Try again later.") };
        case "invalidResponse": return { ok: false, message: t("G1 平台返回的数据不完整，请稍后重试。", "The G1 platform returned incomplete data. Try again later.") };
        case "rateLimited": return { ok: false, message: t("G1 平台请求过于频繁，请稍后重试。", "G1 is rate-limiting requests. Try again later.") };
        case "blocked":
        case "conflict":
        case "rejected":
        case "quota": return { ok: false, message: t("G1 平台未接受该操作，请稍后重试。", "The G1 platform did not accept this request. Try again later.") };
      }
    }
    return { ok: false, message: t("G1 查询失败，请稍后重试。", "The G1 query failed. Try again later.") };
  }
}

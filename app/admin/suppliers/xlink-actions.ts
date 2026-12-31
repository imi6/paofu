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
        case "session": return { ok: false, message: t("Xlink 登录成功但会话校验失败，请稍后重试。", "Xlink sign-in succeeded but the session check failed. Try again later.") };
        case "timeout": return { ok: false, message: t("Xlink 请求超时，请稍后重试。", "The Xlink request timed out. Try again later.") };
        case "network": return { ok: false, message: t("暂时无法连接 Xlink 平台，请稍后重试。", "Could not reach the Xlink platform. Try again later.") };
        case "unavailable": return { ok: false, message: t("暂时无法从 Xlink 平台获取数据，请稍后重试。", "Could not retrieve data from the Xlink platform. Try again later.") };
        case "upstream": return { ok: false, message: t("Xlink 平台返回异常，请稍后重试。", "The Xlink platform returned an error. Try again later.") };
        case "invalidResponse": return { ok: false, message: t("Xlink 返回的数据不完整，请稍后重试。", "The Xlink platform returned incomplete data. Try again later.") };
        case "rateLimited": return { ok: false, message: t("Xlink 平台请求过于频繁，请稍后重试。", "The Xlink platform is rate limiting requests. Try again later.") };
        case "conflict": return { ok: false, message: t("Xlink 平台提示账号已存在或请求冲突，请稍后重试。", "The Xlink platform reported a conflict. Try again later.") };
        case "rejected": return { ok: false, message: t("Xlink 平台拒绝了本次登录或查询请求，请稍后重试。", "The Xlink platform rejected the request. Try again later.") };
        case "forbidden": return { ok: false, message: t("当前 Xlink 账号没有查询权限。", "This Xlink account is not allowed to query data.") };
        case "captchaRequired":
        case "captcha_not_configured": return { ok: false, message: t("Xlink 登录需要人机验证，请先在「供应商」页配置 YesCaptcha Client Key。", "Xlink sign-in requires verification. Configure the YesCaptcha Client Key on the Suppliers page first.") };
        case "captcha_config": return { ok: false, message: t("YesCaptcha 密钥无效、已过期或被限制，请检查配置。", "The YesCaptcha key is invalid, expired or restricted. Check the settings.") };
        case "captcha_balance": return { ok: false, message: t("YesCaptcha 余额或额度不足。", "The YesCaptcha balance or quota is insufficient.") };
        case "captcha_proxy": return { ok: false, message: t("YesCaptcha 代理配置不可用，请检查过盾代理。", "The YesCaptcha proxy is unavailable. Check the proxy setting.") };
        case "captcha_challenge": return { ok: false, message: t("Xlink 人机验证求解失败，请稍后重试。", "Could not solve the Xlink verification challenge. Try again later.") };
        case "captcha_timeout": return { ok: false, message: t("Xlink 人机验证超时，请稍后重试。", "The Xlink verification timed out. Try again later.") };
        case "captcha_unavailable": return { ok: false, message: t("YesCaptcha 服务暂时不可用，请稍后重试。", "The YesCaptcha service is temporarily unavailable. Try again later.") };
        case "captcha_invalidResponse": return { ok: false, message: t("YesCaptcha 返回的数据不完整，请稍后重试。", "YesCaptcha returned incomplete data. Try again later.") };
      }
    }
    return { ok: false, message: t("Xlink 查询失败，请稍后重试。", "The Xlink query failed. Try again later.") };
  }
}

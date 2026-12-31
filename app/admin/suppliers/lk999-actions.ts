"use server";

import { adminAccessRedirect } from "@/lib/admin-access";
import {
  clearSupplierCredentials,
  getSavedSupplierCredentials,
  saveSupplierCredentials,
  type SupplierCredentialsSummary,
} from "@/lib/admin-supplier-credentials";
import { Lk999Error, readLk999Summary, type Lk999Summary } from "@/lib/lk999";
import { getI18n } from "@/lib/i18n-server";
import { persistLk999AdminResult } from "@/lib/supplier-sync-worker";

export type Lk999AdminQueryResult =
  | { ok: true; result?: Lk999Summary; saved?: SupplierCredentialsSummary; warning?: string }
  | { ok: false; message: string; redirectTo?: string; scroll?: boolean; seq?: number };

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export async function queryLk999Action(formData: FormData): Promise<Lk999AdminQueryResult> {
  const target = await adminAccessRedirect();
  if (target) return { ok: false, message: "", redirectTo: target, scroll: true, seq: Date.now() };
  const { t } = await getI18n();
  const action = field(formData, "action") || "query";
  if (action === "save") {
    try {
      const saved = await saveSupplierCredentials("lk999", field(formData, "username"), field(formData, "password"));
      return { ok: true, saved };
    } catch (error) {
      const message = error instanceof Error && error.message.startsWith("请填写")
        ? error.message : t("Lk999 总供应商账号密码保存失败，请稍后重试。", "Could not save the Lk999 supplier credentials. Try again later.");
      return { ok: false, message };
    }
  }
  if (action === "clear") {
    try {
      await clearSupplierCredentials("lk999");
      return { ok: true, saved: { configured: false, usernameMasked: "", updatedAt: null } };
    } catch {
      return { ok: false, message: t("删除已保存的 Lk999 账号失败，请稍后重试。", "Could not delete the saved Lk999 account. Try again later.") };
    }
  }
  if (action !== "query") return { ok: false, message: t("请求操作无效。", "Invalid request action.") };
  try {
    let username = field(formData, "username");
    let password = field(formData, "password");
    if (!username && !password) {
      const saved = await getSavedSupplierCredentials("lk999");
      if (!saved) return { ok: false, message: t("还没有保存 Lk999 总供应商账号密码，请先填写并保存。", "No Lk999 supplier credentials are saved yet. Fill them in and save first.") };
      username = saved.username;
      password = saved.password;
    } else if (!username || !password) {
      return { ok: false, message: t("请同时填写 Lk999 总供应商账号和密码，或使用已保存的账号。", "Enter both the Lk999 supplier account and password, or use the saved account.") };
    }
    const result = await readLk999Summary(username, password);
    let warning: string | undefined;
    try {
      await persistLk999AdminResult(result);
    } catch {
      console.warn("Lk999 query save failed");
      warning = t("Lk999 数据已拉取，但保存到数据库失败，请稍后重试。", "Lk999 data was retrieved, but saving it failed. Try again later.");
    }
    return { ok: true, result, ...(warning ? { warning } : {}) };
  } catch (error) {
    if (error instanceof Lk999Error) {
      switch (error.code) {
        case "invalidUsername": return { ok: false, message: t("请填写有效的 Lk999 总供应商账号。", "Enter a valid Lk999 supplier account.") };
        case "invalidPassword": return { ok: false, message: t("请填写有效的 Lk999 总供应商密码。", "Enter a valid Lk999 supplier password.") };
        case "auth": return { ok: false, message: t("Lk999 总供应商账号或密码不正确。", "The Lk999 supplier account or password is incorrect.") };
        case "session": return { ok: false, message: t("Lk999 登录成功但会话校验失败，请稍后重试。", "Lk999 sign-in succeeded but the session check failed. Try again later.") };
        case "timeout": return { ok: false, message: t("Lk999 请求超时，请稍后重试。", "The Lk999 request timed out. Try again later.") };
        case "network": return { ok: false, message: t("暂时无法连接 Lk999 平台，请稍后重试。", "Could not reach the Lk999 platform. Try again later.") };
        case "unavailable": return { ok: false, message: t("暂时无法从 Lk999 平台获取数据，请稍后重试。", "Could not retrieve data from the Lk999 platform. Try again later.") };
        case "upstream": return { ok: false, message: t("Lk999 平台返回异常，请稍后重试。", "The Lk999 platform returned an error. Try again later.") };
        case "invalidResponse": return { ok: false, message: t("Lk999 返回的数据不完整，请稍后重试。", "The Lk999 platform returned incomplete data. Try again later.") };
        case "rateLimited": return { ok: false, message: t("Lk999 平台请求过于频繁，请稍后重试。", "The Lk999 platform is rate limiting requests. Try again later.") };
        case "conflict": return { ok: false, message: t("Lk999 平台提示账号已存在或请求冲突，请稍后重试。", "The Lk999 platform reported a conflict. Try again later.") };
        case "rejected": return { ok: false, message: t("Lk999 平台拒绝了本次登录或查询请求，请稍后重试。", "The Lk999 platform rejected the request. Try again later.") };
        case "forbidden": return { ok: false, message: t("当前 Lk999 账号没有查询权限。", "This Lk999 account is not allowed to query data.") };
        case "captchaRequired":
        case "captcha_not_configured": return { ok: false, message: t("Lk999 登录需要人机验证，请先在「供应商」页配置 YesCaptcha Client Key。", "Lk999 sign-in requires verification. Configure the YesCaptcha Client Key on the Suppliers page first.") };
        case "captcha_config": return { ok: false, message: t("YesCaptcha 密钥无效、已过期或被限制，请检查配置。", "The YesCaptcha key is invalid, expired or restricted. Check the settings.") };
        case "captcha_balance": return { ok: false, message: t("YesCaptcha 余额或额度不足。", "The YesCaptcha balance or quota is insufficient.") };
        case "captcha_proxy": return { ok: false, message: t("YesCaptcha 代理配置不可用，请检查过盾代理。", "The YesCaptcha proxy is unavailable. Check the proxy setting.") };
        case "captcha_challenge": return { ok: false, message: t("Lk999 人机验证求解失败，请稍后重试。", "Could not solve the Lk999 verification challenge. Try again later.") };
        case "captcha_timeout": return { ok: false, message: t("Lk999 人机验证超时，请稍后重试。", "The Lk999 verification timed out. Try again later.") };
        case "captcha_unavailable": return { ok: false, message: t("YesCaptcha 服务暂时不可用，请稍后重试。", "The YesCaptcha service is temporarily unavailable. Try again later.") };
        case "captcha_invalidResponse": return { ok: false, message: t("YesCaptcha 返回的数据不完整，请稍后重试。", "YesCaptcha returned incomplete data. Try again later.") };
      }
    }
    return { ok: false, message: t("Lk999 查询失败，请稍后重试。", "The Lk999 query failed. Try again later.") };
  }
}

"use server";

import { BykeyError, readBykeyBills } from "@/lib/bykey";
import { getI18n } from "@/lib/i18n-server";
import { displaySummary, type ExternalSummary } from "@/lib/external-summary";
import { rememberReading } from "@/lib/member-query-result";
import { currentMember } from "@/lib/members";
import { YesCaptchaConfigError, type YesCaptchaConfig } from "@/lib/yescaptcha-config";
import { getYesCaptchaConfig } from "@/lib/yescaptcha-settings";

const cooldownMs = 15_000;
const recentQueries = new Map<string, number>();

export type MemberBykeyResult =
  | { ok: true; result: ExternalSummary; warning?: string }
  | { ok: false; message: string; sessionChanged?: boolean };

function bykeyMemberError(code: BykeyError["code"], t: (zh: string, en: string) => string): string {
  switch (code) {
    case "invalidUsername": return t("请填写有效的量序账号。", "Enter a valid Liangxu username.");
    case "invalidPassword": return t("请填写有效的量序密码。", "Enter a valid Liangxu password.");
    case "captcha_not_configured":
    case "captcha_config":
    case "captcha_balance":
    case "transportMissing":
      return t("量序查询服务暂不可用，请联系管理员。", "Liangxu lookup is temporarily unavailable. Contact the administrator.");
    case "captcha_proxy":
    case "captcha_challenge":
    case "captcha_timeout":
    case "captcha_unavailable":
    case "captcha_invalidResponse":
      return t("量序验证未通过或服务暂时不可用，请稍后重试。", "Liangxu verification or service is temporarily unavailable. Try again later.");
    case "auth": return t("量序账号或密码不正确。", "The Liangxu username or password is incorrect.");
    case "rateLimit":
      return t("量序登录请求过于频繁，请稍后重试。", "Too many Liangxu sign-in attempts. Try again later.");
    case "captchaRequired":
    case "challenge":
      return t("量序登录验证未通过，请稍后重试。", "Liangxu sign-in verification failed. Try again later.");
    case "unavailable":
    case "proxy":
    case "timeout":
    case "network":
    case "session":
    case "upstream":
      return t("暂时无法从量序获取数据，请稍后重试。", "Could not retrieve data from Liangxu. Try again later.");
    case "invalidResponse": return t("量序返回的数据不完整，暂时无法确认未结算刀数。", "Liangxu returned incomplete data. Unsettled knife USD cannot be confirmed right now.");
    case "invalidBillShape": return t("量序账单格式暂时无法识别，请联系管理员。", "The Liangxu bill format could not be recognized. Contact the administrator.");
    case "conflict":
    case "forbidden":
    case "rejected":
      return t("暂时无法从量序获取数据，请稍后重试。", "Could not retrieve data from Liangxu. Try again later.");
  }
}

export async function queryMemberBykeyAction(
  expectedMemberId: string,
  form: FormData,
): Promise<MemberBykeyResult> {
  const { t } = await getI18n();
  try {
    const member = await currentMember();
    if (!member || !member.id.trim() || member.id !== expectedMemberId) {
      return { ok: false, sessionChanged: true, message: t("登录信息有变化，请刷新页面并确认当前会员。", "Your session has changed. Refresh and check your account.") };
    }
    if (!(form instanceof FormData)) {
      return { ok: false, message: t("查询信息无效，请检查后重试。", "Invalid query details. Check the form and try again.") };
    }
    const allowed = ["username", "password"];
    for (const key of form.keys()) {
      if (!allowed.includes(key) || form.getAll(key).length !== 1) {
        return { ok: false, message: t("查询信息无效，请检查后重试。", "Invalid query details. Check the form and try again.") };
      }
    }
    const username = form.get("username");
    const password = form.get("password");
    if (typeof username !== "string" || !username.trim()) {
      return { ok: false, message: t("请填写有效的量序账号。", "Enter a valid Liangxu username.") };
    }
    if (typeof password !== "string" || !password) {
      return { ok: false, message: t("请填写有效的量序密码。", "Enter a valid Liangxu password.") };
    }

    const now = Date.now();
    if (recentQueries.size > 5_000) {
      for (const [id, until] of recentQueries) if (until <= now) recentQueries.delete(id);
    }
    if ((recentQueries.get(member.id) ?? 0) > now) {
      return { ok: false, message: t("查询过于频繁，请稍后再试。", "Too many queries. Try again in a moment.") };
    }

    let config: YesCaptchaConfig | null;
    try {
      config = await getYesCaptchaConfig();
    } catch (error) {
      if (error instanceof YesCaptchaConfigError) config = null;
      else throw error;
    }

    recentQueries.set(member.id, now + cooldownMs);
    const result = await readBykeyBills(username, password, config);
    const summary = displaySummary("bykey", result);
    return { ok: true, result: summary, ...await rememberReading(member.id, summary, t) };
  } catch (error) {
    if (error instanceof BykeyError) return { ok: false, message: bykeyMemberError(error.code, t) };
    return { ok: false, message: t("量序查询失败，请稍后重试。", "The Liangxu query failed. Try again later.") };
  }
}

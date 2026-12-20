"use server";

import { BykeyError, readBykeyBills, type BykeyKnifeSummary } from "@/lib/bykey";
import { getI18n } from "@/lib/i18n-server";
import { saveMemberBykeyCredentials } from "@/lib/member-bykey-store";
import { currentMember } from "@/lib/members";
import { YesCaptchaConfigError, type YesCaptchaConfig } from "@/lib/yescaptcha-config";
import { getYesCaptchaConfig } from "@/lib/yescaptcha-settings";

const cooldownMs = 15_000;
const recentQueries = new Map<string, number>();

export type MemberBykeySummary = Pick<
  BykeyKnifeSummary, "username" | "totalUsd" | "settledUsd" | "unsettledUsd" | "entryCount" | "fetchedAt"
>;

export type MemberBykeyResult =
  | { ok: true; result: MemberBykeySummary }
  | { ok: false; message: string };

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
    case "challenge": return t("量序登录验证未通过，请稍后重试。", "Liangxu sign-in verification failed. Try again later.");
    case "unavailable": return t("暂时无法从量序获取数据，请稍后重试。", "Could not retrieve data from Liangxu. Try again later.");
    case "invalidResponse": return t("量序返回的数据不完整，暂时无法确认未结算刀数。", "Liangxu returned incomplete data. Unsettled knife USD cannot be confirmed right now.");
    case "invalidBillShape": return t("量序账单格式暂时无法识别，请联系管理员。", "The Liangxu bill format could not be recognized. Contact the administrator.");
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
      return { ok: false, message: t("登录信息有变化，请刷新页面并确认当前会员。", "Your session has changed. Refresh and check your account.") };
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
    if (!config) {
      return { ok: false, message: t("量序查询服务暂未配置，请联系管理员。", "Liangxu lookup is not configured yet. Contact the administrator.") };
    }

    recentQueries.set(member.id, now + cooldownMs);
    const result = await readBykeyBills(username, password, config);
    try {
      await saveMemberBykeyCredentials(member.id, result.username, password);
    } catch {
      return { ok: false, message: t("量序账号密码保存失败，请稍后重试。", "Could not save the encrypted Liangxu credentials. Try again later.") };
    }
    return {
      ok: true,
      result: {
        username: result.username,
        totalUsd: result.totalUsd,
        settledUsd: result.settledUsd,
        unsettledUsd: result.unsettledUsd,
        entryCount: result.entryCount,
        fetchedAt: result.fetchedAt,
      },
    };
  } catch (error) {
    if (error instanceof BykeyError) return { ok: false, message: bykeyMemberError(error.code, t) };
    return { ok: false, message: t("量序查询失败，请稍后重试。", "The Liangxu query failed. Try again later.") };
  }
}

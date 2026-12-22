"use server";

import { revalidatePath } from "next/cache";
import { localizeMessage } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { ApiHubKnifeError, readApiHubKnife } from "@/lib/apihub-knife";
import { apiHubGuardCookieJar } from "@/lib/apihub-guard-cookie";
import { bindingProof, verifiedBinding } from "@/lib/binding-proof";
import { DataValidationError } from "@/lib/db";
import { displaySummary, type ExternalSummary } from "@/lib/external-summary";
import { rememberReading } from "@/lib/member-query-result";
import { currentMember } from "@/lib/members";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { bindVerifiedAccount, cancelBinding } from "@/lib/station-bindings";

const apiHubErrors: Record<ApiHubKnifeError["code"], string> = {
  invalidUsername: "请填写有效的 APIHub 账号。",
  invalidPassword: "请填写有效的 APIHub 密码。",
  auth: "APIHub 账号或密码不正确。",
  notSupplier: "APIHub 登录成功，但当前账号没有读取供应商账单的权限。请确认使用的是供货账号。",
  unavailable: "暂时无法从 APIHub 获取数据，请稍后重试。",
  verification: "APIHub 当前要求完成人机验证，请先在供应商查询页配置有效的验证 Cookie 后重试。",
  invalidResponse: "APIHub 返回的数据不完整，暂时无法确认未结算刀数。",
};

export type BindingActionResult =
  | { error: string; ok?: false; sessionChanged?: boolean }
  | { ok: true; summary?: undefined }
  | { ok: true; summary: ExternalSummary; proof?: string; warning?: string };

export async function bindingAction(expectedMemberId: string, form: FormData): Promise<BindingActionResult> {
  const { locale, t } = await getI18n();
  try {
    const member = await currentMember();
    if (!member || !member.id.trim() || member.id !== expectedMemberId) {
      return { sessionChanged: true, error: t("登录信息有变化，请刷新页面并确认当前会员。", "Your session has changed. Refresh and check your account.") };
    }

    const invalid = { error: t("绑定信息无效，请检查后重试。", "Invalid binding details. Check the form and try again.") };
    if (!(form instanceof FormData)) return invalid;
    const action = form.get("action");
    if (action !== "query" && action !== "submit" && action !== "cancel") return invalid;
    const allowed = action === "query" ? ["action", "accountId", "password"]
      : action === "submit" ? ["action", "stationId", "proof"] : ["action", "id"];
    for (const key of form.keys()) {
      if (!allowed.includes(key) || form.getAll(key).length !== 1) return invalid;
    }
    if (allowed.some(key => typeof form.get(key) !== "string" || !form.get(key))) return invalid;
    if (action !== "cancel" && !hasPayoutAddress(await getSettlementProfile(member.id))) {
      return { error: t("请先在个人中心绑定收款方式。", "Add a payout method in My Account first.") };
    }
    if (action === "query") {
      const account = String(form.get("accountId")).trim();
      try {
        const reading = await readApiHubKnife(account, form.get("password"), undefined, undefined, apiHubGuardCookieJar);
        const summary = displaySummary("apihub", reading);
        const history = await rememberReading(member.id, summary, t);
        try {
          return { ok: true, summary, ...history, proof: bindingProof(member.id, reading.username, String(form.get("password"))) };
        } catch {
          return { ok: true, summary, warning: t("金额已查到，本次暂不能申请绑定。", "Amount retrieved. Linking is temporarily unavailable.") };
        }
      } catch (error) {
        if (error instanceof ApiHubKnifeError) {
          return { error: localizeMessage(apiHubErrors[error.code], locale) };
        }
        return { error: t("APIHub 查询失败，请稍后重试。", "The APIHub query failed. Try again later.") };
      }
    }
    if (action === "submit") {
      const verified = verifiedBinding(member.id, String(form.get("proof")));
      if (!verified) return { error: t("绑定验证已失效，请重新查询后再绑定。", "The verification expired. Check the account again before linking.") };
      try {
        await bindVerifiedAccount(member.id, String(form.get("stationId")).trim(), verified.accountId, verified.password);
      } catch (error) {
        if (!(error instanceof DataValidationError)) throw error;
        return { error: t("绑定未完成。请检查号台是否仍已发布，以及该账号是否已绑定到其他会员。", "Could not link the account. Check that the platform is still published and the account is not linked to another member.") };
      }
    } else {
      const id = form.get("id");
      if (typeof id !== "string" || !id.trim()) return invalid;
      await cancelBinding(member.id, id.trim());
    }

    revalidatePath("/claim");
    revalidatePath("/unsettled");
    revalidatePath("/me");
    revalidatePath("/admin/openings");
    revalidatePath((await getRequestAdminPath()) + "/openings");
    return { ok: true };
  } catch {
    return { error: t("绑定操作失败，请稍后重试。", "Could not update the binding. Please try again later.") };
  }
}

"use server";

import { revalidatePath } from "next/cache";
import { localizeMessage } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { ApiHubKnifeError, readApiHubKnife } from "@/lib/apihub-knife";
import type { BindingKnifeSummary } from "@/lib/binding-types";
import { currentMember } from "@/lib/members";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { cancelBinding, submitBinding } from "@/lib/station-bindings";

const apiHubErrors: Record<ApiHubKnifeError["code"], string> = {
  invalidUsername: "请填写有效的 APIHub 账号。",
  invalidPassword: "请填写有效的 APIHub 密码。",
  auth: "APIHub 账号或密码不正确。",
  notSupplier: "该账号不是 APIHub 供应商账号，无法查询未结算刀数。",
  unavailable: "暂时无法从 APIHub 获取数据，请稍后重试。",
  invalidResponse: "APIHub 返回的数据不完整，暂时无法确认未结算刀数。",
};

export type BindingActionResult = { error?: string; ok?: boolean; summary?: BindingKnifeSummary };

export async function bindingAction(expectedMemberId: string, form: FormData): Promise<BindingActionResult> {
  const { locale, t } = await getI18n();
  try {
    const member = await currentMember();
    if (!member || !member.id.trim() || member.id !== expectedMemberId) {
      return { error: t("登录信息有变化，请刷新页面并确认当前会员。", "Your session has changed. Refresh and check your account.") };
    }

    const invalid = { error: t("绑定信息无效，请检查后重试。", "Invalid binding details. Check the form and try again.") };
    const action = form.get("action");
    if (action !== "submit" && action !== "cancel") return invalid;
    const allowed = action === "submit" ? ["action", "stationId", "accountId", "password"] : ["action", "id"];
    for (const key of form.keys()) {
      if (!allowed.includes(key) || form.getAll(key).length !== 1) return invalid;
    }

    let summary: BindingKnifeSummary | undefined;
    if (action === "submit") {
      const stationId = form.get("stationId");
      const accountId = form.get("accountId");
      const password = form.get("password");
      if (typeof stationId !== "string" || !stationId.trim() || typeof accountId !== "string" || !accountId.trim() ||
          typeof password !== "string" || !password) return invalid;
      if (!hasPayoutAddress(await getSettlementProfile(member.id))) {
        return { error: t("请先在个人中心绑定收款方式。", "Add a payout method in My Account first.") };
      }
      try {
        summary = await readApiHubKnife(accountId.trim(), password);
      } catch (error) {
        if (error instanceof ApiHubKnifeError) {
          return { error: localizeMessage(apiHubErrors[error.code], locale) };
        }
        return { error: t("APIHub 查询失败，请稍后重试。", "The APIHub query failed. Try again later.") };
      }
      await submitBinding(member.id, stationId.trim(), accountId.trim(), password);
    } else {
      const id = form.get("id");
      if (typeof id !== "string" || !id.trim()) return invalid;
      await cancelBinding(member.id, id.trim());
    }

    revalidatePath("/claim");
    revalidatePath("/me");
    revalidatePath("/admin/openings");
    revalidatePath((await getRequestAdminPath()) + "/openings");
    return summary ? { ok: true, summary } : { ok: true };
  } catch {
    return { error: t("绑定操作失败，请稍后重试。", "Could not update the binding. Please try again later.") };
  }
}

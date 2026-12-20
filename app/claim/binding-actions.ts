"use server";

import { revalidatePath } from "next/cache";
import { getI18n } from "@/lib/i18n-server";
import { currentMember } from "@/lib/members";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { cancelBinding, submitBinding } from "@/lib/station-bindings";

export async function bindingAction(expectedMemberId: string, form: FormData): Promise<{ error?: string; ok?: boolean }> {
  const { t } = await getI18n();
  try {
    const member = await currentMember();
    if (!member || !member.id.trim() || member.id !== expectedMemberId) {
      return { error: t("登录信息有变化，请刷新页面并确认当前会员。", "Your session has changed. Refresh and check your account.") };
    }

    const invalid = { error: t("绑定信息无效，请检查后重试。", "Invalid binding details. Check the form and try again.") };
    const action = form.get("action");
    if (action !== "submit" && action !== "cancel") return invalid;
    const allowed = action === "submit" ? ["action", "stationId", "accountId"] : ["action", "id"];
    for (const key of form.keys()) {
      if (!allowed.includes(key) || form.getAll(key).length !== 1) return invalid;
    }

    if (action === "submit") {
      const stationId = form.get("stationId");
      const accountId = form.get("accountId");
      if (typeof stationId !== "string" || !stationId.trim() || typeof accountId !== "string" || !accountId.trim()) return invalid;
      if (!hasPayoutAddress(await getSettlementProfile(member.id))) {
        return { error: t("请先在个人中心填写币安 UID。", "Add your Binance UID in My Account first.") };
      }
      await submitBinding(member.id, stationId.trim(), accountId.trim());
    } else {
      const id = form.get("id");
      if (typeof id !== "string" || !id.trim()) return invalid;
      await cancelBinding(member.id, id.trim());
    }

    revalidatePath("/claim");
    revalidatePath("/me");
    revalidatePath("/admin/openings");
    revalidatePath((await getRequestAdminPath()) + "/openings");
    return { ok: true };
  } catch {
    return { error: t("绑定操作失败，请稍后重试。", "Could not update the binding. Please try again later.") };
  }
}

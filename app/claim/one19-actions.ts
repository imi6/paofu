"use server";

import { revalidatePath } from "next/cache";
import { getI18n } from "@/lib/i18n-server";
import { One19Error, one19ErrorMessage, readOne19Finance } from "@/lib/one19";
import { one19BindingProof, verifiedOne19Binding } from "@/lib/binding-proof";
import { DataValidationError } from "@/lib/db";
import { saveBindingSnapshot } from "@/lib/external-snapshots";
import { displaySummary, type ExternalSummary } from "@/lib/external-summary";
import { rememberReading } from "@/lib/member-query-result";
import { currentMember } from "@/lib/members";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { bindVerifiedAccount, memberBindings } from "@/lib/station-bindings";

export type One19BindingActionResult =
  | { ok: false; error: string; sessionChanged?: boolean }
  | { ok: true; summary?: undefined; warning?: string }
  | { ok: true; summary: ExternalSummary; proof?: string; warning?: string };

export async function one19BindingAction(expectedMemberId: string, form: FormData): Promise<One19BindingActionResult> {
  const { t } = await getI18n();
  try {
    const member = await currentMember();
    if (!member || !member.id.trim() || member.id !== expectedMemberId) {
      return { ok: false, sessionChanged: true, error: t("登录信息有变化，请刷新页面并确认当前会员。", "Your session has changed. Refresh and check your account.") };
    }

    const invalid = { ok: false as const, error: t("绑定信息无效，请检查后重试。", "Invalid binding details. Check the form and try again.") };
    if (!(form instanceof FormData)) return invalid;
    const action = form.get("action");
    if (action !== "query" && action !== "submit") return invalid;
    const allowed = action === "query" ? ["action", "accountId", "password"] : ["action", "stationId", "proof"];
    for (const key of form.keys()) {
      if (!allowed.includes(key) || form.getAll(key).length !== 1) return invalid;
    }
    if (allowed.some(key => typeof form.get(key) !== "string" || !form.get(key))) return invalid;
    if (!hasPayoutAddress(await getSettlementProfile(member.id))) {
      return { ok: false, error: t("请先在个人中心绑定收款方式。", "Add a payout method in My Account first.") };
    }

    if (action === "query") {
      const account = String(form.get("accountId")).trim();
      const password = String(form.get("password"));
      try {
        const reading = await readOne19Finance(account, password);
        const summary = displaySummary("119", reading);
        const history = await rememberReading(member.id, summary, t);
        // Refresh the stored summary for an already-linked matching 119 account.
        const bindings = await memberBindings(member.id).catch(() => []);
        const linked = bindings.find(item => item.status === "approved" && item.provider === "119" && item.masked === summary.masked);
        if (linked) await saveBindingSnapshot(linked.id, member.id, linked.stationId, summary).catch(() => undefined);
        try {
          return { ok: true, summary, ...history, proof: one19BindingProof(member.id, reading.username, password, summary) };
        } catch {
          return { ok: true, summary, warning: t("金额已查到，本次暂不能申请绑定。", "Amount retrieved. Linking is temporarily unavailable.") };
        }
      } catch (error) {
        if (error instanceof One19Error) return { ok: false, error: t(one19ErrorMessage(error.code), englishMessage(error.code)) };
        return { ok: false, error: t("119 平台查询失败，请稍后重试。", "The 119 platform query failed. Try again later.") };
      }
    }

    const verified = verifiedOne19Binding(member.id, String(form.get("proof")));
    if (!verified) return { ok: false, error: t("绑定验证已失效，请重新查询后再绑定。", "The verification expired. Check the account again before linking.") };
    const stationId = String(form.get("stationId")).trim();
    let bindingId: string;
    try {
      bindingId = await bindVerifiedAccount(member.id, stationId, verified.accountId, verified.password, "119");
    } catch (error) {
      if (!(error instanceof DataValidationError)) throw error;
      return { ok: false, error: t("绑定未完成。请检查号台是否仍已发布，以及该账号是否已绑定到其他会员。", "Could not link the account. Check that the platform is still published and the account is not linked to another member.") };
    }
    await saveBindingSnapshot(bindingId, member.id, stationId, verified.summary).catch(() => undefined);

    revalidatePath("/claim");
    revalidatePath("/unsettled");
    revalidatePath("/me");
    revalidatePath("/bills");
    revalidatePath("/admin/openings");
    revalidatePath("/admin/members");
    revalidatePath((await getRequestAdminPath()) + "/openings");
    return { ok: true };
  } catch {
    return { ok: false, error: t("119 平台绑定操作失败，请稍后重试。", "Could not update the 119 platform binding. Please try again later.") };
  }
}

function englishMessage(code: One19Error["code"]): string {
  switch (code) {
    case "invalidUsername": return "Enter a valid 119 platform account.";
    case "invalidPassword": return "Enter a valid 119 platform password.";
    case "auth": return "The 119 platform account or password is incorrect.";
    case "unavailable": return "Could not retrieve data from the 119 platform. Try again later.";
    case "invalidResponse": return "The 119 platform returned incomplete data. Unsettled knife USD cannot be confirmed right now.";
    case "invalidBillShape": return "The 119 platform bill format could not be recognized. Contact the administrator.";
  }
}

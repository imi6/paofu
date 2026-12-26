"use server";

import { revalidatePath } from "next/cache";
import { getI18n } from "@/lib/i18n-server";
import { nonoapiBindingProof, verifiedNonoapiBinding } from "@/lib/binding-proof";
import { DataValidationError } from "@/lib/db";
import { saveBindingSnapshot } from "@/lib/external-snapshots";
import { displaySummary, type ExternalSummary } from "@/lib/external-summary";
import { NonoapiError, readNonoapiAccount } from "@/lib/nonoapi";
import { rememberReading } from "@/lib/member-query-result";
import { currentMember } from "@/lib/members";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { bindVerifiedAccount, memberBindings } from "@/lib/station-bindings";

export type NonoapiBindingActionResult =
  | { ok: false; error: string; sessionChanged?: boolean }
  | { ok: true; summary?: undefined; warning?: string }
  | { ok: true; summary: ExternalSummary; proof?: string; warning?: string };

export async function nonoapiBindingAction(expectedMemberId: string, form: FormData): Promise<NonoapiBindingActionResult> {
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
        const reading = await readNonoapiAccount(account, password);
        const summary = displaySummary("nonoapi", reading);
        const history = await rememberReading(member.id, summary, t);
        const bindings = await memberBindings(member.id).catch(() => []);
        const linked = bindings.find(item => item.status === "approved" && item.provider === "nonoapi" && item.masked === summary.masked);
        if (linked) await saveBindingSnapshot(linked.id, member.id, linked.stationId, summary).catch(() => undefined);
        try {
          return { ok: true, summary, ...history, proof: nonoapiBindingProof(member.id, reading.username, password, summary) };
        } catch {
          return { ok: true, summary, warning: t("金额已查到，本次暂不能申请绑定。", "Amount retrieved. Linking is temporarily unavailable.") };
        }
      } catch (error) {
        if (error instanceof NonoapiError) return { ok: false, error: t(nonoapiErrorMessage(error.code), englishMessage(error.code)) };
        return { ok: false, error: t("NonoAPI 总供应商查询失败，请稍后重试。", "The NonoAPI supplier query failed. Try again later.") };
      }
    }

    const verified = verifiedNonoapiBinding(member.id, String(form.get("proof")));
    if (!verified) return { ok: false, error: t("绑定验证已失效，请重新查询后再绑定。", "The verification expired. Check the account again before linking.") };
    const stationId = String(form.get("stationId")).trim();
    let bindingId: string;
    try {
      bindingId = await bindVerifiedAccount(member.id, stationId, verified.accountId, verified.password, "nonoapi");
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
    revalidatePath("/admin/bindings");
    revalidatePath((await getRequestAdminPath()) + "/openings");
    return { ok: true };
  } catch {
    return { ok: false, error: t("NonoAPI 总供应商绑定操作失败，请稍后重试。", "Could not update the NonoAPI supplier binding. Please try again later.") };
  }
}

function nonoapiErrorMessage(code: NonoapiError["code"]): string {
  switch (code) {
    case "invalidUsername": return "请填写有效的 NonoAPI 总供应商账号。";
    case "invalidPassword": return "请填写有效的 NonoAPI 总供应商密码。";
    case "auth": return "NonoAPI 总供应商账号或密码不正确。";
    case "unavailable": return "暂时无法从 NonoAPI 总供应商获取数据，请稍后重试。";
    case "invalidResponse": return "NonoAPI 总供应商返回的数据不完整，暂时无法确认未结算金额。";
    case "rateLimited": return "NonoAPI 总供应商请求过于频繁，请稍后重试。";
    case "conflict":
    case "rejected":
    case "forbidden": return "NonoAPI 总供应商未接受该操作，请稍后重试。";
  }
}

function englishMessage(code: NonoapiError["code"]): string {
  switch (code) {
    case "invalidUsername": return "Enter a valid NonoAPI supplier account.";
    case "invalidPassword": return "Enter a valid NonoAPI supplier password.";
    case "auth": return "The NonoAPI supplier account or password is incorrect.";
    case "unavailable": return "Could not retrieve data from the NonoAPI supplier. Try again later.";
    case "invalidResponse": return "The NonoAPI supplier returned incomplete data. Unsettled USD cannot be confirmed right now.";
    case "rateLimited": return "The NonoAPI supplier is rate-limiting requests. Try again later.";
    case "conflict":
    case "rejected":
    case "forbidden": return "The NonoAPI supplier did not accept this request. Try again later.";
  }
}

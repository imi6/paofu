"use server";

import { revalidatePath } from "next/cache";
import { DataValidationError } from "@/lib/db";
import { getBindingSnapshots } from "@/lib/external-snapshots";
import { getI18n } from "@/lib/i18n-server";
import { isStationWithdrawalEnabled } from "@/lib/inventory";
import { remainingKnifeUsd, wholeKnifeUsd } from "@/lib/knife-usd";
import { currentMember } from "@/lib/members";
import { boundPayoutDestinations } from "@/lib/payout-method";
import { getPayoutMethodSettings } from "@/lib/payout-method-settings";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getSeatSettlement } from "@/lib/seat-settlements";
import { getSettlementImage, getSettlementProfile } from "@/lib/settlement-profile";
import { memberBindings } from "@/lib/station-bindings";
import { WithdrawalDailyLimitError } from "@/lib/withdrawal-daily-limit";
import { createWithdrawalRequest, getMemberWithdrawalRequests } from "@/lib/withdrawal-requests";
import { linkedAccountSummary } from "./statement";

export type WithdrawalActionResult =
  | { ok: true; message: string }
  | { ok: false; error: string; sessionChanged?: boolean };

export async function requestWithdrawalAction(expectedMemberId: string, stationId: string, payoutMethod: unknown): Promise<WithdrawalActionResult> {
  const { t } = await getI18n();
  try {
    const member = await currentMember();
    if (!member || !member.id.trim() || member.id !== expectedMemberId) {
      return { ok: false, sessionChanged: true, error: t("登录信息有变化，请刷新页面并确认当前会员。", "Your session has changed. Refresh and check your account.") };
    }
    if (typeof stationId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(stationId)) {
      return { ok: false, error: t("号台信息无效，请刷新页面后重试。", "Invalid platform. Refresh and try again.") };
    }
    if (!(await isStationWithdrawalEnabled(stationId))) {
      return { ok: false, error: t("该号台已关闭站内提现，请前往该号台自己的系统申请提现。", "Platform-side withdrawals are disabled for this platform. Withdraw through the supplier’s own system instead.") };
    }
    const [profile, payoutMethods] = await Promise.all([
      getSettlementProfile(member.id),
      getPayoutMethodSettings(),
    ]);
    const destinations = boundPayoutDestinations(profile, payoutMethods);
    if (!destinations.length) {
      return { ok: false, error: t("请先在个人中心绑定收款方式。", "Add a payout method in My Account first.") };
    }
    if (typeof payoutMethod !== "string") {
      return { ok: false, error: t("请选择已绑定的收款方式。", "Choose one of your linked payout methods.") };
    }
    const payout = destinations.find(item => item.method === payoutMethod);
    if (!payout) {
      return { ok: false, error: t("请选择已绑定的收款方式。", "Choose one of your linked payout methods.") };
    }
    let payoutQr: { bytes: Buffer; type: string } | null = null;
    if (payout.method === "alipay" || payout.method === "wechat") {
      const image = await getSettlementImage(member.id, payout.method, profile.revision);
      if (!image) {
        return { ok: false, error: t("所选收款码不存在，请先在个人中心重新上传。", "The selected QR code is unavailable. Upload it again in My Account first.") };
      }
      payoutQr = image;
    }

    const [bindings, snapshots, settlement, requests] = await Promise.all([
      memberBindings(member.id),
      getBindingSnapshots(member.id),
      getSeatSettlement(member.id, stationId),
      getMemberWithdrawalRequests(member.id),
    ]);
    if (requests.some(item => item.stationId === stationId && item.status === "pending")) {
      return { ok: false, error: t("该号台已有待处理的提现申请，请等待管理员处理。", "This platform already has a pending withdrawal request. Wait for an administrator to review it.") };
    }
    const binding = bindings.find(item => item.stationId === stationId && item.status === "approved");
    const linked = linkedAccountSummary(stationId, bindings, snapshots);
    if (!binding || !linked?.summary) {
      return { ok: false, error: t("该号台暂无已保存的绑定账号摘要，请先在「账号绑定」完成查询。", "No saved linked-account summary is available for this platform. Run the lookup on the Account linking page first.") };
    }
    const settledUsd = settlement?.settledUsd ?? "0.0000";
    const available = remainingKnifeUsd(linked.summary.totalUsd, settledUsd);
    const withdrawable = available ? wholeKnifeUsd(available) : null;
    if (!withdrawable || withdrawable === "0.0000") {
      return { ok: false, error: t("当前暂无可申请结算的整数刀数，不足 $1.00 的小数部分保留在余额。", "No whole-dollar amount is available to settle right now. Amounts under $1.00 stay in the balance.") };
    }

    const created = await createWithdrawalRequest(member.id, stationId, {
      stationName: binding.stationName,
      accountMasked: binding.masked,
      accountId: binding.accountId,
      totalUsd: linked.summary.totalUsd,
      settledUsd,
      payout,
      payoutQr,
    });

    const adminPath = await getRequestAdminPath();
    revalidatePath("/bills");
    revalidatePath("/me");
    revalidatePath("/admin/withdrawals");
    revalidatePath(adminPath + "/withdrawals");
    return {
      ok: true,
      message: t(`已提交提现申请 ${created.amountUsd} USD，等待管理员处理。`, `Withdrawal request for ${created.amountUsd} USD submitted. Waiting for administrator review.`),
    };
  } catch (error) {
    if (error instanceof WithdrawalDailyLimitError) {
      return {
        ok: false,
        error: t(
          `今日提现申请次数已用完（每天最多 ${error.limit} 次，按北京时间 00:00–23:59 计算），请明天再试。`,
          `You have used all withdrawal requests for today (up to ${error.limit} per day, Beijing time 00:00–23:59). Please try again tomorrow.`,
        ),
      };
    }
    if (error instanceof DataValidationError) {
      return { ok: false, error: t("当前无法提交提现申请，请刷新页面后重试。", "Could not submit the withdrawal request. Refresh and try again.") };
    }
    return { ok: false, error: t("提现申请失败，请稍后重试。", "The withdrawal request failed. Try again later.") };
  }
}

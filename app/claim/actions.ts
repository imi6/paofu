"use server";

import { revalidatePath } from "next/cache";
import { currentMember } from "@/lib/members";
import { claimSeat } from "@/lib/inventory";
import { completeG1ClaimSnapshot } from "@/lib/g1-claim-snapshot";
import { completeKangarooClaimSnapshot } from "@/lib/kangaroo-claim-snapshot";
import { completeSupperClaimSnapshot } from "@/lib/supper-claim-snapshot";
import { completeTmdClaimSnapshot } from "@/lib/tmd-claim-snapshot";
import { completeNonoapiClaimSnapshot } from "@/lib/nonoapi-claim-snapshot";
import { completeBykeyClaimSnapshot } from "@/lib/bykey-claim-snapshot";
import { completeHotkeyClaimSnapshot } from "@/lib/hotkey-sync";
import { completeGateway8088ClaimSnapshot } from "@/lib/8088-claim-snapshot";
import { completeXlinkClaimSnapshot } from "@/lib/xlink-claim-snapshot";
import { completeLk999ClaimSnapshot } from "@/lib/lk999-claim-snapshot";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { DataValidationError } from "@/lib/db";

export async function claimAction(station: string, expectedMember: string): Promise<{
  error?: string;
  code?: string;
  credentials?: { username: string; password: string };
}> {
  try {
    const member = await currentMember();
    if (!member || member.id !== expectedMember) return {error: "登录信息有变化，请刷新页面并确认当前会员。"};
    if (!hasPayoutAddress(await getSettlementProfile(member.id))) return {error: "请先在个人中心绑定收款方式。"};
    const seat = await claimSeat(member.id, station);
    let snapshot = false;
    if (seat.credentials) {
      snapshot = await completeG1ClaimSnapshot(member.id, station, seat.credentials);
      if (!snapshot) snapshot = await completeKangarooClaimSnapshot(member.id, station, seat.credentials);
      if (!snapshot) snapshot = await completeSupperClaimSnapshot(member.id, station, seat.credentials);
      if (!snapshot) snapshot = await completeTmdClaimSnapshot(member.id, station, seat.credentials);
      if (!snapshot) snapshot = await completeNonoapiClaimSnapshot(member.id, station, seat.credentials);
      if (!snapshot) snapshot = await completeBykeyClaimSnapshot(member.id, station, seat.credentials);
      if (!snapshot) snapshot = await completeHotkeyClaimSnapshot(member.id, station, seat.credentials);
      if (!snapshot) snapshot = await completeGateway8088ClaimSnapshot(member.id, station, seat.credentials);
      if (!snapshot) snapshot = await completeXlinkClaimSnapshot(member.id, station, seat.credentials);
      if (!snapshot) snapshot = await completeLk999ClaimSnapshot(member.id, station, seat.credentials);
    }
    revalidatePath("/claim");
    revalidatePath("/me");
    if (snapshot) {
      revalidatePath("/unsettled");
      revalidatePath("/bills");
    }
    return {code: seat.code, ...(seat.credentials ? { credentials: seat.credentials } : {})};
  } catch (error) {
    if (error instanceof DataValidationError) return {error: error.message};
    return {error: "保存失败，请稍后重试。"};
  }
}

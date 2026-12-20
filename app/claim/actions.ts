"use server";

import { revalidatePath } from "next/cache";
import { currentMember } from "@/lib/members";
import { claimSeat } from "@/lib/inventory";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { DataValidationError } from "@/lib/db";

export async function claimAction(station: string, expectedMember: string): Promise<{error?: string; code?: string}> {
  try {
    const member = await currentMember();
    if (!member || member.id !== expectedMember) return {error: "登录信息有变化，请刷新页面并确认当前会员。"};
    if (!hasPayoutAddress(await getSettlementProfile(member.id))) return {error: "请先在个人中心填写币安 UID。"};
    const seat = await claimSeat(member.id, station);
    revalidatePath("/claim");
    revalidatePath("/me");
    return {code: seat.code};
  } catch (error) {
    if (error instanceof DataValidationError) return {error: error.message};
    return {error: "保存失败，请稍后重试。"};
  }
}

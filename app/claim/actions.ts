"use server";

import { revalidatePath } from "next/cache";
import { currentMember } from "@/lib/members";
import { claimSeat } from "@/lib/inventory";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { DataValidationError } from "@/lib/db";
import { getRequestAdminPath } from "@/lib/request-admin-path";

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
    revalidatePath("/claim");
    revalidatePath("/me");
    revalidatePath("/unsettled");
    revalidatePath((await getRequestAdminPath()) + "/openings");
    return {code: seat.code, credentials: seat.credentials};
  } catch (error) {
    if (error instanceof DataValidationError) return {error: error.message};
    return {error: "保存失败，请稍后重试。"};
  }
}

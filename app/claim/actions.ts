"use server";

import { revalidatePath } from "next/cache";
import { currentMember } from "@/lib/members";
import { claimSeat } from "@/lib/inventory";
import { DataValidationError } from "@/lib/db";

export async function claimAction(station: string, expectedMember: string): Promise<{error?: string; code?: string}> {
  const member = await currentMember();
  if (!member || member.id !== expectedMember) return {error: "登录信息有变化，请刷新页面并确认当前会员。"};
  try {
    const seat = claimSeat(member.id, station);
    revalidatePath("/claim");
    revalidatePath("/me");
    return {code: seat.code};
  } catch (error) {
    if (error instanceof DataValidationError) return {error: error.message};
    throw error;
  }
}

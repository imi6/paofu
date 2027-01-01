"use server";

import { revalidatePath } from "next/cache";
import { currentMember } from "@/lib/members";
import { DataValidationError } from "@/lib/db";
import { getMemberSettlementMethodState, setMemberSettlementMethod } from "@/lib/settlement-method";

export type SettlementMethodActionResult = { ok: true; method: "instant" | "daily"; expiresAt: string } | { ok: false; error: string };

export async function setSettlementMethodAction(method: unknown): Promise<SettlementMethodActionResult> {
  const member = await currentMember();
  if (!member || !member.id) return { ok: false, error: "请先登录。" };
  try {
    const saved = await setMemberSettlementMethod(member.id, method);
    const state = await getMemberSettlementMethodState(member.id);
    revalidatePath("/bills");
    return { ok: true, method: saved, expiresAt: state.expiresAt ?? "" };
  } catch (error) {
    if (error instanceof DataValidationError) return { ok: false, error: error.message };
    return { ok: false, error: "结算方式保存失败，请刷新后重试。" };
  }
}

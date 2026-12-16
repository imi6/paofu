"use server";

import { revalidatePath } from "next/cache";
import { DataValidationError } from "@/lib/db";
import { currentMember } from "@/lib/members";
import { saveSettlementProfile } from "@/lib/settlement-profile";

export type ProfileResult = { ok: boolean; message: string } | null;

export async function saveProfileAction(
  expectedOwner: string,
  _previous: ProfileResult,
  form: FormData,
): Promise<ProfileResult> {
  try {
    const member = await currentMember();
    // A form left open while switching accounts must not overwrite the new account.
    if (!member || member.id !== expectedOwner) {
      return { ok: false, message: "登录已失效或账号已切换，请重新登录后刷新页面。" };
    }
    const saved = await saveSettlementProfile(member.id, form);
    revalidatePath("/me");
    return { ok: true, message: saved.revision ? "收款信息已保存。" : "收款信息已清空。" };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof DataValidationError ? error.message : "暂时无法保存收款信息，请稍后重试。",
    };
  }
}

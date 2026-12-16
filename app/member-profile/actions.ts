"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { DataValidationError } from "@/lib/db";
import { currentMember, memberDestination } from "@/lib/members";
import { getSettlementProfile, hasPayoutAddress, saveSettlementProfile } from "@/lib/settlement-profile";

export type ProfileResult = { ok: boolean; message: string } | null;

async function saveAddress(expectedOwner: string, form: FormData, first: boolean) {
  try {
    const member = await currentMember();
    if (!member || member.id !== expectedOwner) {
      return { ok: false, message: "登录已失效或账号已切换，请重新登录后刷新页面。" };
    }
    if (!["bscAddress", "tronAddress"].some(key => {
      const value = form.get(key);
      return typeof value === "string" && value.trim();
    })) return { ok: false, message: "请至少填写一个 BSC 或 Tron 收款地址。" };

    if (first) {
      // This form may only add an address. Keep earlier UID/QR details, even across a stale tab.
      const previous = await getSettlementProfile(member.id);
      if (hasPayoutAddress(previous)) throw new DataValidationError("收款信息已在其他页面更新，请刷新后再修改。");
      for (const key of ["alipay", "wechat", "remove-alipay", "remove-wechat"]) {
        if (form.has(key)) throw new DataValidationError("请仅提交表单中的收款信息。");
      }
      form.set("binanceUid", previous.binanceUid);
    }
    // The vault validates both network formats and checks revision while locking the owner.
    await saveSettlementProfile(member.id, form);
    revalidatePath("/me");
    if (first) {
      revalidatePath("/claim");
      revalidatePath("/bills");
    }
    return { ok: true, message: "收款信息已保存。" };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof DataValidationError ? error.message : "暂时无法保存收款信息，请稍后重试。",
    };
  }
}

export async function saveProfileAction(expectedOwner: string, _previous: ProfileResult, form: FormData): Promise<ProfileResult> {
  return saveAddress(expectedOwner, form, false);
}

export async function bindAddressAction(expectedOwner: string, next: string, _previous: ProfileResult, form: FormData): Promise<ProfileResult> {
  const result = await saveAddress(expectedOwner, form, true);
  if (!result.ok) return result;
  redirect(memberDestination(typeof next === "string" ? next : "/me"));
}

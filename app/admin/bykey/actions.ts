"use server";

import { adminAccessRedirect } from "@/lib/admin-access";
import { BykeyError, bykeyErrorMessage, readBykeyBills, type BykeyKnifeSummary } from "@/lib/bykey";
import { getYesCaptchaConfig } from "@/lib/yescaptcha-settings";

export type BykeyQueryResult =
  | { ok: true; result: BykeyKnifeSummary }
  | { ok: false; message: string; redirectTo?: string; scroll?: boolean; seq?: number };

export async function queryBykeyAction(formData: FormData): Promise<BykeyQueryResult> {
  const target = await adminAccessRedirect();
  if (target) return { ok: false, message: "", redirectTo: target, scroll: true, seq: Date.now() };
  try {
    const config = await getYesCaptchaConfig();
    const result = await readBykeyBills(formData.get("username"), formData.get("password"), config);
    return { ok: true, result };
  } catch (error) {
    if (error instanceof BykeyError) return { ok: false, message: bykeyErrorMessage(error.code) };
    return { ok: false, message: "量序查询失败，请稍后重试。" };
  }
}

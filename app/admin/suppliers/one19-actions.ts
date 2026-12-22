"use server";

import { adminAccessRedirect } from "@/lib/admin-access";
import { getI18n } from "@/lib/i18n-server";
import { One19Error, readOne19Finance, type One19KnifeSummary } from "@/lib/one19";

export type One19AdminQueryResult =
  | { ok: true; result: One19KnifeSummary }
  | { ok: false; message: string; redirectTo?: string; scroll?: boolean; seq?: number };

export async function queryOne19Action(formData: FormData): Promise<One19AdminQueryResult> {
  const target = await adminAccessRedirect();
  if (target) return { ok: false, message: "", redirectTo: target, scroll: true, seq: Date.now() };
  const { t } = await getI18n();
  try {
    const result = await readOne19Finance(formData.get("username"), formData.get("password"));
    return { ok: true, result };
  } catch (error) {
    if (error instanceof One19Error) {
      switch (error.code) {
        case "invalidUsername": return { ok: false, message: t("请填写有效的 119 平台账号。", "Enter a valid 119 platform account.") };
        case "invalidPassword": return { ok: false, message: t("请填写有效的 119 平台密码。", "Enter a valid 119 platform password.") };
        case "auth": return { ok: false, message: t("119 平台账号或密码不正确。", "The 119 platform account or password is incorrect.") };
        case "unavailable": return { ok: false, message: t("暂时无法从 119 平台获取数据，请稍后重试。", "Could not retrieve data from the 119 platform. Try again later.") };
        case "invalidResponse": return { ok: false, message: t("119 平台返回的数据不完整，请稍后重试。", "The 119 platform returned incomplete data. Try again later.") };
        case "invalidBillShape": return { ok: false, message: t("119 平台账单格式暂时无法识别，请联系管理员。", "The 119 platform bill format could not be recognized. Contact the administrator.") };
      }
    }
    return { ok: false, message: t("119 查询失败，请稍后重试。", "The 119 query failed. Try again later.") };
  }
}

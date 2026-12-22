"use server";

import { adminAccessRedirect } from "@/lib/admin-access";
import { ApiHubKnifeError, readApiHubKnife, type ApiHubKnifeSummary } from "@/lib/apihub-knife";
import { apiHubGuardCookieJar } from "@/lib/apihub-guard-cookie";

const errors: Record<ApiHubKnifeError["code"], string> = {
  invalidUsername: "请填写有效的 APIHub 账号。",
  invalidPassword: "请填写有效的 APIHub 密码。",
  auth: "APIHub 账号或密码不正确。",
  notSupplier: "APIHub 登录成功，但当前账号没有读取供应商账单的权限。请确认使用的是供货账号。",
  unavailable: "暂时无法从 APIHub 获取数据，请稍后重试。",
  verification: "APIHub 当前要求完成人机验证，请先在供应商查询页配置有效的验证 Cookie 后重试。",
  invalidResponse: "APIHub 返回的数据不完整，暂时无法确认未结算刀数。",
};

export type ApiHubQueryResult =
  | { ok: true; result: ApiHubKnifeSummary }
  | { ok: false; message: string; redirectTo?: string; scroll?: boolean; seq?: number };

export async function queryApiHubKnifeAction(formData: FormData): Promise<ApiHubQueryResult> {
  const target = await adminAccessRedirect();
  if (target) return { ok: false, message: "", redirectTo: target, scroll: true, seq: Date.now() };
  try {
    const result = await readApiHubKnife(formData.get("username"), formData.get("password"), undefined, undefined, apiHubGuardCookieJar);
    return { ok: true, result };
  } catch (error) {
    if (error instanceof ApiHubKnifeError) return { ok: false, message: errors[error.code] };
    return { ok: false, message: "APIHub 查询失败，请稍后重试。" };
  }
}

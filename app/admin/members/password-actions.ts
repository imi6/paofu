"use server";

import { adminAccessRedirect } from "@/lib/admin-access";
import { verifyAdminActionTotp } from "@/lib/admin-totp-action";
import { DataValidationError } from "@/lib/db";
import { getI18n } from "@/lib/i18n-server";
import { resetMemberPassword } from "@/lib/members";

export type ResetMemberPasswordResult =
  | { ok: true }
  | { ok: false; error: string };

function single(form: FormData, key: string): string | null {
  const values = form.getAll(key);
  return values.length === 1 && typeof values[0] === "string" ? values[0] : null;
}

export async function resetMemberPasswordAction(formData: FormData): Promise<ResetMemberPasswordResult> {
  const target = await adminAccessRedirect();
  if (target) return { ok: false, error: "请重新登录管理员后再试。" };
  const { t } = await getI18n();
  if (!(formData instanceof FormData)) return { ok: false, error: t("请求无效。", "Invalid request.") };
  const memberId = single(formData, "memberId");
  const password = single(formData, "password");
  const code = single(formData, "code");
  if (!memberId || !password || !code) {
    return { ok: false, error: t("请填写新密码和管理员验证器动态码。", "Enter a new password and the admin authenticator code.") };
  }
  try {
    if (!(await verifyAdminActionTotp(code))) {
      return {
        ok: false,
        error: t(
          "管理员双重验证未通过。请确认已配置管理员 2FA，并输入当前未使用过的 6 位动态码。",
          "Admin two-factor verification failed. Make sure admin 2FA is configured and enter a current, unused 6-digit code.",
        ),
      };
    }
    await resetMemberPassword(memberId, password);
    return { ok: true };
  } catch (error) {
    if (error instanceof DataValidationError) return { ok: false, error: error.message };
    return { ok: false, error: t("重置密码失败，请稍后重试。", "Could not reset the password. Try again later.") };
  }
}

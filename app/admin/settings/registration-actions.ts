"use server";

import { revalidatePath } from "next/cache";
import { hasAdminSession } from "@/lib/auth";
import { DataValidationError, VersionConflictError } from "@/lib/db";
import { parseDomains } from "@/lib/email-policy";
import { getI18n } from "@/lib/i18n-server";
import { registrationMailReady } from "@/lib/registration-mail";
import { saveRegistrationPolicy } from "@/lib/registration-settings";
import type { RegistrationPolicy } from "@/lib/registration-types";
import { getRequestAdminPath } from "@/lib/request-admin-path";

const checkboxes = ["localEnabled", "registrationOpen", "blockDisposable"];
const fieldNames = new Set([...checkboxes, "revision", "emailMode", "allowDomains", "denyDomains"]);
// Each list may hold 100 full-length domains, including an optional @ and CRLF.
const maxListLength = 100 * 256;

function readPolicy(formData: FormData): RegistrationPolicy | null {
  if (!(formData instanceof FormData)) return null;
  const fields = new Map<string, string>();
  for (const [name, value] of formData) {
    if (!fieldNames.has(name) || fields.has(name) || typeof value !== "string" || value.length > maxListLength) return null;
    fields.set(name, value);
  }
  if (checkboxes.some(name => fields.has(name) && fields.get(name) !== "on")) return null;

  const revision = fields.get("revision") ?? "";
  const emailMode = fields.get("emailMode");
  const allow = fields.get("allowDomains");
  const deny = fields.get("denyDomains");
  if (!/^(0|[1-9]\d{0,9})$/.test(revision) || Number(revision) > 2_147_483_647 ||
      (emailMode !== "optional" && emailMode !== "required" && emailMode !== "verified") ||
      allow === undefined || deny === undefined) return null;

  return {
    localEnabled: fields.has("localEnabled"),
    registrationOpen: fields.has("registrationOpen"),
    blockDisposable: fields.has("blockDisposable"),
    emailMode,
    allowDomains: parseDomains(allow),
    denyDomains: parseDomains(deny),
    revision: Number(revision),
  };
}

export async function saveRegistrationAction(formData: FormData): Promise<{
  error?: string; policy?: RegistrationPolicy; redirectTo?: string;
}> {
  if (!(await hasAdminSession())) return { redirectTo: (await getRequestAdminPath()) + "/login" };
  const { t } = await getI18n();
  let input: RegistrationPolicy | null;
  try {
    input = readPolicy(formData);
  } catch {
    return { error: t("请检查邮箱域名格式，每份名单最多 100 个域名。", "Check the email domains. Each list allows up to 100 domains.") };
  }
  if (!input) return { error: t("注册设置无效，请刷新后重试。", "Invalid registration settings. Refresh and try again.") };

  let policy: RegistrationPolicy;
  try {
    if (input.localEnabled && input.registrationOpen && input.emailMode === "verified" && !registrationMailReady()) {
      return { error: t("请先配置 SMTP，再启用注册邮箱验证。", "Configure SMTP before enabling email verification at sign-up.") };
    }
    const actor = process.env.ADMIN_USERNAME?.trim() || "管理员";
    policy = await saveRegistrationPolicy(input, actor);
  } catch (error) {
    if (error instanceof VersionConflictError) {
      return { error: t("注册设置已更新，请刷新后再保存。", "Registration settings have changed. Refresh before saving again.") };
    }
    if (error instanceof DataValidationError) {
      return { error: t("注册设置无效，请检查允许的域名是否与拦截规则冲突。",
        "Invalid registration settings. Check whether any allowed domains are also blocked.") };
    }
    return { error: t("注册设置保存失败，请稍后重试。", "Could not save registration settings. Try again later.") };
  }
  revalidatePath("/");
  revalidatePath("/me");
  revalidatePath("/admin/settings");
  return { policy };
}

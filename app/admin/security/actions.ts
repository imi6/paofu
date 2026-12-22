"use server";

import { isIP } from "node:net";
import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { verifyAdminActionTotp } from "@/lib/admin-totp-action";
import { clearSecurityEventHistory } from "@/lib/audit-cleanup";
import { unbanIp, unbanMember } from "@/lib/honeypot";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import type { AdminActionResult } from "../admin-action-form";

async function unban(data: FormData, kind: "ip" | "member"): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const path = (await getRequestAdminPath()) + "/security";
  const failure = { error: "UNBAN_FAILED", redirectTo: `${path}?unbanError=1#honeypot-bans` };
  try {
    const value = data.get(kind === "ip" ? "ip" : "memberId");
    if (typeof value !== "string" || !value.trim() || value.length > 128) return failure;
    if (kind === "ip") {
      if (value.length > 45 || !isIP(value)) return failure;
      await unbanIp(value);
    } else {
      await unbanMember(value);
    }
  } catch {
    return failure;
  }
  revalidatePath("/admin/security");
  revalidatePath(path);
  return { redirectTo: `${path}?unbanned=${kind}#honeypot-bans` };
}

export async function unbanIpAction(formData: FormData): Promise<AdminActionResult> {
  return unban(formData, "ip");
}

export async function unbanMemberAction(formData: FormData): Promise<AdminActionResult> {
  return unban(formData, "member");
}

export async function clearSecurityEventsAction(formData: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const path = (await getRequestAdminPath()) + "/security";
  const failure = { error: "CLEAR_SECURITY_FAILED", redirectTo: `${path}?clearError=security#clear-history` };
  try {
    if (!(await verifyAdminActionTotp(formData.get("code")))) return failure;
    await clearSecurityEventHistory();
  } catch {
    return failure;
  }
  revalidatePath("/admin/security");
  revalidatePath(path);
  return { redirectTo: `${path}?cleared=security#clear-history` };
}

import "server-only";
import { hasAdminSession } from "./auth";
import { getAdminSecuritySummary } from "./admin-security-settings";
import { getRequestAdminPath } from "./request-admin-path";

// Check each business entry, not a shared layout that can be reused on soft navigation.
export async function needsAdminSetup() {
  return process.env.NODE_ENV === "production" && !(await getAdminSecuritySummary()).adminTotpConfigured;
}

export async function adminHome(path: string) {
  return path + (await needsAdminSetup() ? "/settings?securityRequired=1" : "/stations");
}

export async function adminAccessRedirect(): Promise<string | null> {
  if (!await hasAdminSession()) return (await getRequestAdminPath()) + "/login";
  if (await needsAdminSetup()) return (await getRequestAdminPath()) + "/settings?securityRequired=1";
  return null;
}

export async function requireAdminPage() {
  const target = await adminAccessRedirect();
  if (target) {
    const { redirect } = await import("next/navigation");
    redirect(target);
  }
}

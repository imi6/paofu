import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { hasAdminSession } from "@/lib/auth";
import { getAdminSecuritySummary } from "@/lib/admin-security-settings";
import { getRequestAdminPath } from "@/lib/request-admin-path";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: Readonly<{ children: ReactNode }>) {
  const requestHeaders = await headers();
  const route = requestHeaders.get("x-internal-admin-route");
  const securitySettingsPage = route === "/settings";
  if (route !== "/login" && !securitySettingsPage && process.env.NODE_ENV === "production" && await hasAdminSession()) {
    const security = await getAdminSecuritySummary();
    if (!security.adminTotpConfigured) {
      redirect((await getRequestAdminPath()) + "/settings?securityRequired=1");
    }
  }
  return children;
}

import { redirect } from "next/navigation";
import { hasAdminSession } from "../../lib/auth";
import { adminHome } from "@/lib/admin-access";
import { getRequestAdminPath } from "../../lib/request-admin-path";

export const metadata = { robots: { index: false, follow: false } };

export default async function AdminPage() {
  const adminPath = await getRequestAdminPath();
  redirect(await hasAdminSession() ? await adminHome(adminPath) : adminPath + "/login");
}

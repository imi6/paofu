import { redirect } from "next/navigation";
import { hasAdminSession } from "../../lib/auth";
import { getAdminPath } from "../../lib/admin-path";

export const metadata = { robots: { index: false, follow: false } };

export default async function AdminPage() {
  const adminPath = getAdminPath();
  redirect(await hasAdminSession() ? adminPath + "/stations" : adminPath + "/login");
}

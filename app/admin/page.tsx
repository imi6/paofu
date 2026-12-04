import { redirect } from "next/navigation";
import { hasAdminSession } from "../../lib/auth";

export const metadata = { robots: { index: false, follow: false } };

export default async function AdminPage() {
  redirect(await hasAdminSession() ? "/admin/stations" : "/admin/login");
}

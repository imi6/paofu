import { redirect } from "next/navigation";
import { requireAdminPage } from "@/lib/admin-access";
import { getRequestAdminPath } from "@/lib/request-admin-path";

export const dynamic = "force-dynamic";

export default async function LegacyApiHubPage() {
  await requireAdminPage();
  const adminPath = await getRequestAdminPath();
  redirect(`${adminPath}/suppliers?tab=apihub`);
}

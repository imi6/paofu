import Catalog from "@/components/catalog";
import { PortalShell } from "@/components/portal-shell";
import { getI18n } from "@/lib/i18n-server";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("号台大厅 · 跑付平台", "Platforms · Paofu") };
}

export default function PlatformsPage() {
  return <PortalShell><Catalog directory /></PortalShell>;
}

import { PortalShell } from "@/components/portal-shell";
import { getI18n } from "@/lib/i18n-server";
import { UpdatesFeed } from "./feed";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("行情动态", "Market updates") };
}

export default function UpdatesPage() {
  return <PortalShell><UpdatesFeed /></PortalShell>;
}

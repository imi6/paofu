import { PortalShell } from "@/components/portal-shell";
import { getI18n } from "@/lib/i18n-server";
import { UpdatesFeed } from "../feed";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("历史价格 · 价格记录", "Historical prices · Price history") };
}

export default function UpdatesHistoryPage() {
  return <PortalShell><UpdatesFeed view="history" /></PortalShell>;
}

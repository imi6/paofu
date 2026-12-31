import { PortalShell } from "@/components/portal-shell";
import { getI18n } from "@/lib/i18n-server";
import { UpdatesFeed } from "../feed";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("调价动态 · 价格记录", "Updates · Price history") };
}

export default function UpdatesChangesPage() {
  return <PortalShell><UpdatesFeed view="changes" /></PortalShell>;
}

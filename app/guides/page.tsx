import { PortalShell } from "@/components/portal-shell";
import { getPublicGuides } from "@/lib/guides";
import { getI18n } from "@/lib/i18n-server";
import { currentMember } from "@/lib/members";
import { GuideDirectory } from "./guide-directory";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("平台图文教程 · 跑付平台", "Platform tutorials · PaoFu") };
}

export default async function GuidesPage() {
  const [guides, member] = await Promise.all([getPublicGuides(), currentMember()]);
  return (
    <PortalShell member={member}>
      <GuideDirectory guides={guides} />
    </PortalShell>
  );
}

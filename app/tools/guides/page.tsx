import { PortalShell } from "@/components/portal-shell";
import { Toolbox } from "@/components/tools/toolbox";
import { getPublicGuides } from "@/lib/guides";
import { getI18n } from "@/lib/i18n-server";
import { currentMember } from "@/lib/members";
import { GuideDirectory } from "@/app/guides/guide-directory";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("平台图文教程 · 工具箱 · 跑付平台", "Platform tutorials · Toolbox · PaoFu") };
}

export default async function ToolsGuidesPage() {
  const [guides, member] = await Promise.all([getPublicGuides(), currentMember()]);
  return (
    <PortalShell member={member}>
      <Toolbox active="guides">
        <GuideDirectory guides={guides} embedded />
      </Toolbox>
    </PortalShell>
  );
}

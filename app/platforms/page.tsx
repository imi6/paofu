import Catalog from "@/components/catalog";
import { PortalShell } from "@/components/portal-shell";
import { getI18n } from "@/lib/i18n-server";
import { getAssignments } from "@/lib/inventory";
import { currentMember } from "@/lib/members";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("号台大厅 · 跑付平台", "Platforms · Paofu") };
}

export default async function PlatformsPage() {
  const member = await currentMember();
  const claimedStationIds = member
    ? [...new Set((await getAssignments(member.id)).map(item => item.stationId))]
    : [];
  return (
    <PortalShell member={member}>
      <Catalog directory claimedStationIds={claimedStationIds} />
    </PortalShell>
  );
}

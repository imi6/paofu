import { PortalShell } from "@/components/portal-shell";
import Catalog from "@/components/catalog";
import { getAssignments } from "@/lib/inventory";
import { currentMember } from "@/lib/members";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const member = await currentMember();
  const claimedStationIds = member
    ? [...new Set((await getAssignments(member.id)).map(item => item.stationId))]
    : [];
  return (
    <PortalShell member={member}>
      <Catalog claimedStationIds={claimedStationIds} />
    </PortalShell>
  );
}

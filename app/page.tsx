import { PortalShell } from "@/components/portal-shell";
import Catalog from "@/components/catalog";
import { getMemberYesterdayBillSummary } from "@/lib/billing";
import { getAssignments } from "@/lib/inventory";
import { currentMember } from "@/lib/members";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const member = await currentMember();
  const assignments = member ? await getAssignments(member.id) : [];
  const claimedStationIds = [...new Set(assignments.map(item => item.stationId))];
  const memberSummary = member
    ? {
      claimedSeats: assignments.length,
      yesterday: await getMemberYesterdayBillSummary(member.id).catch(() => null),
    }
    : null;
  return (
    <PortalShell member={member}>
      <Catalog claimedStationIds={claimedStationIds} memberSummary={memberSummary} />
    </PortalShell>
  );
}

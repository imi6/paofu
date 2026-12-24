import { PortalShell } from "@/components/portal-shell";
import Catalog from "@/components/catalog";
import { billStationOptions, totalUnsettledUsd } from "@/app/bills/statement";
import { getBindingSnapshots } from "@/lib/external-snapshots";
import { getAssignments } from "@/lib/inventory";
import { currentMember } from "@/lib/members";
import { getMemberSeatSettlements, type SeatSettlement } from "@/lib/seat-settlements";
import { memberBindings } from "@/lib/station-bindings";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const member = await currentMember();
  const [assignments, bindings, snapshots, settlements] = member
    ? await Promise.all([
      getAssignments(member.id).catch(() => []),
      memberBindings(member.id).catch(() => null),
      getBindingSnapshots(member.id).catch(() => null),
      getMemberSeatSettlements(member.id).catch(() => new Map<string, SeatSettlement>()),
    ])
    : [[], null, null, new Map<string, SeatSettlement>()];
  const claimedStationIds = [...new Set(assignments.map(item => item.stationId))];
  const unsettled = totalUnsettledUsd(billStationOptions({
    assignments,
    bindings: bindings ?? [],
    snapshots: snapshots ?? [],
    settlements,
  }));
  const memberSummary = member
    ? { claimedSeats: assignments.length, unsettled }
    : null;
  return (
    <PortalShell member={member}>
      <Catalog claimedStationIds={claimedStationIds} memberSummary={memberSummary} />
    </PortalShell>
  );
}

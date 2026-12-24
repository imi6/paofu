import { cache, type ReactNode } from "react";
import { publicMarket } from "@/app/public-data";
import { currentMember } from "@/lib/members";
import { getMarket } from "@/lib/market";
import { communityStats } from "@/lib/partner-stats";
import type { Member } from "@/lib/portal-types";
import { getRegistrationPolicy } from "@/lib/registration-settings";
import { publicRegistration } from "@/lib/registration-types";
import { PortalFrame } from "./portal-frame";

export const getPortalRegistration = cache(async () => {
  const policy = await getRegistrationPolicy();
  return publicRegistration(policy);
});

export async function PortalShell({
  children,
  member,
}: {
  children: ReactNode;
  member?: Member | null;
}) {
  const [resolvedMember, market, initialStats] = await Promise.all([
    member === undefined ? currentMember() : Promise.resolve(member),
    getMarket(),
    communityStats().catch(() => null),
  ]);
  const showRegister = !resolvedMember && (await getPortalRegistration()).registrationOpen;
  return (
    <PortalFrame
      initial={publicMarket(market)}
      initialStats={initialStats}
      memberName={resolvedMember?.name ?? null}
      showRegister={showRegister}
    >
      {children}
    </PortalFrame>
  );
}

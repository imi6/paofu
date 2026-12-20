import type { ReactNode } from "react";
import { publicMarket } from "@/app/public-data";
import { currentMember } from "@/lib/members";
import { getMarket } from "@/lib/market";
import type { Member } from "@/lib/portal-types";
import { PortalFrame } from "./portal-frame";

export async function PortalShell({
  children,
  member,
}: {
  children: ReactNode;
  member?: Member | null;
}) {
  const [resolvedMember, market] = await Promise.all([
    member === undefined ? currentMember() : Promise.resolve(member),
    getMarket(),
  ]);
  return (
    <PortalFrame initial={publicMarket(market)} memberName={resolvedMember?.name ?? null}>
      {children}
    </PortalFrame>
  );
}

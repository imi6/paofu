import type { ReactNode } from "react";
import { publicMarket } from "@/app/public-data";
import { currentMember } from "@/lib/members";
import { getMarket } from "@/lib/market";
import { PortalFrame } from "./portal-frame";

export async function PortalShell({ children }: { children: ReactNode }) {
  const [member, market] = await Promise.all([currentMember(), getMarket()]);
  return (
    <PortalFrame initial={publicMarket(market)} memberName={member?.name ?? null}>
      {children}
    </PortalFrame>
  );
}

import type { ReactNode } from "react";
import { currentMember } from "@/lib/members";
import { getMarket } from "@/lib/market";
import { PortalFrame } from "./portal-frame";

export async function PortalShell({ children }: { children: ReactNode }) {
  const member = await currentMember();
  return (
    <PortalFrame initial={getMarket()} memberName={member?.name ?? null}>
      {children}
    </PortalFrame>
  );
}

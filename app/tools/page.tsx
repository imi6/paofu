import { PortalShell } from "@/components/portal-shell";
import { Toolbox } from "@/components/tools/toolbox";

export const dynamic = "force-dynamic";

export default function ToolsPage() {
  return <PortalShell><Toolbox /></PortalShell>;
}

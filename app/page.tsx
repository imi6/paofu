import { PortalShell } from "@/components/portal-shell";
import Catalog from "@/components/catalog";

export const dynamic = "force-dynamic";

export default function HomePage() {
  return <PortalShell><Catalog /></PortalShell>;
}

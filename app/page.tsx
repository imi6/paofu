import Catalog from "@/components/catalog";
import { getPublicStations, getSiteSettings } from "@/lib/db";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const stations = getPublicStations();
  const settings = getSiteSettings();

  return <Catalog stations={stations} settings={settings} />;
}

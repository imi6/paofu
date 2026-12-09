import Catalog from "@/components/catalog";
import { getPublicStations, getSiteSettings, getTodayPublicVisitorCount } from "@/lib/db";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const stations = getPublicStations();
  const settings = getSiteSettings();
  const todayVisitorCount = getTodayPublicVisitorCount();

  return <Catalog stations={stations} settings={settings} todayVisitorCount={todayVisitorCount} />;
}

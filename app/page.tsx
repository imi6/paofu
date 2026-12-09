import Catalog from "@/components/catalog";
import { getPublicStations, getSiteSettings, getTodayPublicAccessLog } from "@/lib/db";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const stations = getPublicStations();
  const settings = getSiteSettings();
  const todayAccessLog = getTodayPublicAccessLog();

  return <Catalog stations={stations} settings={settings} todayAccessLog={todayAccessLog} />;
}

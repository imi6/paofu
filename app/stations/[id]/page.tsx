import { notFound } from "next/navigation";
import { PortalShell } from "@/components/portal-shell";
import { getI18n } from "@/lib/i18n-server";
import { getMarket } from "@/lib/market";
import { currentMember } from "@/lib/members";
import { StationDetail } from "./station-detail";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("号台详情 · 跑付平台", "Platform details · PaoFu") };
}

export default async function StationPage({params}: {params: Promise<{id:string}>}) {
  const [{id}, {stations}, member] = await Promise.all([params, getMarket(), currentMember()]);
  if (!stations.some(s => s.id === id)) notFound();
  return <PortalShell member={member}><StationDetail id={id}/></PortalShell>;
}

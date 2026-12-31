import { redirect } from "next/navigation";
import { PortalShell } from "@/components/portal-shell";
import { getI18n } from "@/lib/i18n-server";
import { UpdatesFeed } from "./feed";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("调价动态 · 价格记录", "Updates · Price history") };
}

export default async function UpdatesPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawView = params.view;
  const view = Array.isArray(rawView) ? rawView[0] : rawView;
  if (view === "history") {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (key === "view" || value === undefined) continue;
      for (const item of Array.isArray(value) ? value : [value]) query.append(key, item);
    }
    const qs = query.toString();
    redirect(`/updates/history${qs ? `?${qs}` : ""}`);
  }
  return <PortalShell><UpdatesFeed view="changes" /></PortalShell>;
}

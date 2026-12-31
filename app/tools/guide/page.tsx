import { PortalShell } from "@/components/portal-shell";
import { Toolbox } from "@/components/tools/toolbox";
import { Guide } from "@/components/tools/guide";
import { getI18n } from "@/lib/i18n-server";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("新手指南 · 工具箱 · 跑付平台", "Getting started · Toolbox · PaoFu") };
}

export default function ToolsGuidePage() {
  return <PortalShell><Toolbox active="guide"><Guide /></Toolbox></PortalShell>;
}

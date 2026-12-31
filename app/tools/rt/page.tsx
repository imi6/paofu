import { PortalShell } from "@/components/portal-shell";
import { Toolbox } from "@/components/tools/toolbox";
import { RtTool } from "@/components/tools/rt-tool";
import { getI18n } from "@/lib/i18n-server";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("RT 工具 · 工具箱 · 跑付平台", "RT tools · Toolbox · PaoFu") };
}

export default function ToolsRtPage() {
  return <PortalShell><Toolbox active="rt"><RtTool /></Toolbox></PortalShell>;
}

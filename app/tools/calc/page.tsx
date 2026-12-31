import { PortalShell } from "@/components/portal-shell";
import { Toolbox } from "@/components/tools/toolbox";
import { Breakeven } from "@/components/tools/breakeven";
import { getI18n } from "@/lib/i18n-server";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("回本测算 · 工具箱 · 跑付平台", "Break-even · Toolbox · PaoFu") };
}

export default function ToolsCalcPage() {
  return <PortalShell><Toolbox active="calc"><Breakeven /></Toolbox></PortalShell>;
}

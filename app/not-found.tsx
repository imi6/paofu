import Link from "next/link";
import { BrandMark } from "@/components/portal-icons";
import { getI18n } from "@/lib/i18n-server";
import { LanguageSwitch } from "@/components/i18n";

export default async function NotFound() {
  const { t } = await getI18n();
  return (
    <main className="pf-width pf-empty" style={{ borderTop: 0, paddingBlock: "72px 48px" }}>
      <BrandMark />
      <h1>{t("这条信息暂不可用", "This page is unavailable")}</h1>
      <p>{t("链接可能有误，或内容已下架。可以去大厅查看当前在列的号台。", "The link may be incorrect or the listing may have been removed. Browse the available platforms instead.")}</p>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center", marginTop: 8 }}>
        <Link className="pf-btn" href="/platforms">{t("返回号台大厅", "Browse platforms")}</Link>
        <Link className="pf-btn pf-secondary" href="/">{t("查看最新行情", "View the latest rates")}</Link>
      </div>
      <LanguageSwitch />
    </main>
  );
}

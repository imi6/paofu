import Link from "next/link";
import { PortalShell } from "@/components/portal-shell";
import { Icon } from "@/components/portal-icons";
import { getMarket } from "@/lib/market";
import { currentMember } from "@/lib/members";
import { getDatabase } from "@/lib/db";
import { getBillingStats } from "@/lib/billing";
import { registeredSeatCount } from "@/lib/partner-stats";
import { beijing } from "@/lib/catalog";
import { displayContent } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("号台合作 · 跑付平台", "Platform partnerships · PaoFu") };
}

export default async function PartnerPage() {
  const [{ locale, t }, { stations, settings }, stats, members, seats, member] = await Promise.all([
    getI18n(), getMarket(), getBillingStats(),
    getDatabase().prepare("SELECT COUNT(*) AS total FROM members").get<{ total: number }>(),
    registeredSeatCount(),
    currentMember(),
  ]);
  const metrics = [
    [t("累计核定用量", "Total verified usage"), stats.usage],
    [t("社区成员", "Community members"), members?.total ?? 0],
    [t("在册席位", "Registered seats"), seats],
    [t("公开号台", "Public platforms"), stations.length],
  ] as const;
  const comparison = t("比价咨询\n平台/套餐：\n对方报价：", "Price comparison inquiry\nPlatform/plan:\nOther offer:");
  return (
    <PortalShell member={member}>
      <section className="pf-partnership">
        <div className="pf-partner-intro">
          <p className="pf-partner-eyebrow">
            <span className="pf-live-dot" aria-hidden="true" />
            {displayContent(settings.siteName, locale)}{t(" · 号台合作", " · Platform partnerships")}
          </p>
          <h1>{t("与我们合作", "Partner with us")}</h1>
          <p>{displayContent(settings.cooperationText || settings.introduction, locale)}</p>
          <div className="pf-partner-links">
            {settings.contactUrl && <a className="pf-btn pf-lime" href={settings.contactUrl} target="_blank" rel="noopener noreferrer">{t("联系合作", "Discuss a partnership")} <Icon name="upRight" size={14} /></a>}
            {settings.channelUrl && <a className="pf-btn pf-light" href={settings.channelUrl} target="_blank" rel="noopener noreferrer">{t("关注频道", "Follow our channel")} <Icon name="upRight" size={14} /></a>}
            {!settings.contactUrl && <a className="pf-btn pf-lime" href="https://t.me/zhizhishushu" target="_blank" rel="noopener noreferrer">{t("联系咨询", "Contact us")} <Icon name="upRight" size={14} /></a>}
            <a className="pf-btn pf-light" href="https://t.me/zhizhishubot" target="_blank" rel="noopener noreferrer">{t("开户咨询", "Ask about opening an account")} <Icon name="upRight" size={14} /></a>
            <a className="pf-btn pf-light" href={`https://t.me/zhizhishushu?text=${encodeURIComponent(comparison)}`} target="_blank" rel="noopener noreferrer">{t("比价咨询", "Compare prices")} <Icon name="upRight" size={14} /></a>
          </div>
        </div>
        <div className="pf-partner-info">
          <h2>{t("平台概况", "Platform overview")}</h2>
          <dl>
            {metrics.map(([title, value]) => (
              <div key={title}>
                <dt>{title}</dt>
                <dd>{value.toLocaleString(locale, { maximumFractionDigits: 6 })}</dd>
              </div>
            ))}
          </dl>
          <p>{t("用量为已核算及已付款账单的原始计量值合计，包含不同单位，仅用于说明业务规模，不是结算金额。会员按本站账号去重；在册席位含公开号台中未领取的编号。", "Usage combines the raw quantities from calculated and paid bills across different units. It illustrates the scale of activity, not the settlement amount. Each site account counts as one member. Registered seats include unclaimed seat numbers on public platforms.")}</p>
          <p>{stats.updatedAt ? `${t("最近账单更新：", "Bills last updated: ")}${beijing(stats.updatedAt, locale)}${t("（北京时间）", " (Beijing time)")}` : t("暂无已核算账单", "No bills have been calculated yet")}</p>
          <Link className="pf-textlink" href="/platforms">{t("查看号台大厅", "Browse platforms")} <Icon name="arrow" size={14} /></Link>
        </div>
      </section>
    </PortalShell>
  );
}

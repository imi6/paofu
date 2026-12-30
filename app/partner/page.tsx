import Link from "next/link";
import { PortalShell } from "@/components/portal-shell";
import { Icon } from "@/components/portal-icons";
import { getMarket } from "@/lib/market";
import { currentMember } from "@/lib/members";
import { getDatabase } from "@/lib/db";
import { getSupplierVolumeTotal } from "@/lib/supplier-volume";
import { backfillSupplierVolumeTotals } from "@/lib/admin-supplier-snapshots";
import { registeredSeatCount } from "@/lib/partner-stats";
import { canClaim } from "@/lib/catalog";
import { beijingDateKey } from "@/lib/member-summary";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { displayContent } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { turnstileSiteKey } from "@/lib/turnstile";
import { PartnerApplication } from "./partner-application";
import { PartnerTemplate } from "./partner-template";

const TELEGRAM_CONTACT = "https://t.me/zhizhishushu";

function telegramHandleOf(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "t.me" || parsed.hostname === "telegram.me") {
      const name = parsed.pathname.split("/").filter(Boolean)[0];
      if (name && /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(name)) return `@${name}`;
    }
  } catch {
    // Fall through to the default handle.
  }
  return "@zhizhishushu";
}

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("号台合作 · 跑付平台", "Platform partnerships · PaoFu") };
}

export default async function PartnerPage() {
  await backfillSupplierVolumeTotals();
  const [{ locale, t }, { stations, settings }, volumeTotal, members, seats, member, siteKey] = await Promise.all([
    getI18n(), getMarket(), getSupplierVolumeTotal(),
    getDatabase().prepare("SELECT COUNT(*) AS total FROM members").get<{ total: number }>(),
    registeredSeatCount(),
    currentMember(),
    turnstileSiteKey(),
  ]);
  const inStock = stations.filter(s => s.collectionStatus === "collecting" && canClaim(s.stock)).length;
  const statsDate = volumeTotal.updatedAt ? beijingDateKey(new Date(volumeTotal.updatedAt)) : beijingDateKey();
  const steps = [
    [
      t("STEP 01 · 报价与生效口径", "STEP 01 · Rates and effective dates"),
      t("按号台列出收量模型、套餐档位、计价单位和单价。确认报价生效时间及统计时区，调价不追溯已出账用量。", "List the models each platform accepts, plan tiers, billing units and rates. Agree on the start time and reporting time zone. Rate changes do not affect billed usage."),
    ],
    [
      t("STEP 02 · 出账与日结对账", "STEP 02 · Billing and daily reconciliation"),
      t("约定每日出账时间和结算周期，按账号导出用量明细。双方核对日期、档位、用量与金额，差异项单独复核。", "Agree on a daily billing time and settlement cycle. Export usage by seat and compare dates, tiers, usage and amounts, flagging discrepancies for review."),
    ],
    [
      t("STEP 03 · 放量上线与异常处理", "STEP 03 · Rollout and incident handling"),
      t("首批账号试收量并完成对账后，再逐步放量。遇到用量异常或风控停用，暂停相关账号，凭账号编号和时间记录复核。", "Start with a small batch of seats and expand after reconciling the first bills. For unusual usage or risk suspensions, pause affected seats and review their IDs and timestamps."),
    ],
  ] as const;
  const comparison = t("比价咨询\n平台/套餐：\n对方报价：", "Price comparison inquiry\nPlatform/plan:\nOther offer:");
  const telegramUrl = settings.contactUrl || TELEGRAM_CONTACT;
  const telegramHandle = telegramHandleOf(telegramUrl);
  const groupUrl = settings.contactUrl || TELEGRAM_CONTACT;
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
            {!settings.contactUrl && <a className="pf-btn pf-lime" href={TELEGRAM_CONTACT} target="_blank" rel="noopener noreferrer">{t("联系咨询", "Contact us")} <Icon name="upRight" size={14} /></a>}
            <a className="pf-btn pf-light" href="https://t.me/zhizhishubot" target="_blank" rel="noopener noreferrer">{t("开户咨询", "Ask about opening an account")} <Icon name="upRight" size={14} /></a>
            <a className="pf-btn pf-light" href={`${TELEGRAM_CONTACT}?text=${encodeURIComponent(comparison)}`} target="_blank" rel="noopener noreferrer">{t("比价咨询", "Compare prices")} <Icon name="upRight" size={14} /></a>
          </div>
        </div>
        <div className="pf-partner-info pf-partner-stats">
          <div className="pf-partner-hero">
            <span className="pf-partner-hero-label">{t("累计跑量（折合 USD）", "Cumulative volume (USD)")}</span>
            <strong className="pf-partner-hero-value">{formatKnifeUsd(volumeTotal.totalUsd)}</strong>
            <span className="pf-partner-hero-note">
              {t(`累计跑量、成员及账号统计截至 ${statsDate}`, `Volume, members and seats as of ${statsDate}`)}
            </span>
          </div>
          <dl className="pf-partner-metrics">
            <div className="pf-partner-metric">
              <dt><Icon name="users" size={15} /><span>{t("社区成员", "Community members")}</span></dt>
              <dd>{(members?.total ?? 0).toLocaleString(locale)}</dd>
            </div>
            <div className="pf-partner-metric">
              <dt><Icon name="pulse" size={15} /><span>{t("跑量总额", "Total volume")}</span></dt>
              <dd>{formatKnifeUsd(volumeTotal.totalUsd)}</dd>
            </div>
            <div className="pf-partner-metric">
              <dt><Icon name="ticket" size={15} /><span>{t("在册账号", "Registered seats")}</span></dt>
              <dd>{seats.toLocaleString(locale)}</dd>
            </div>
            <div className="pf-partner-metric">
              <dt><Icon name="grid" size={15} /><span>{t("开放平台", "Public platforms")}</span></dt>
              <dd>{stations.length.toLocaleString(locale)}{locale === "zh-CN" && <small>家</small>}</dd>
              <small className="pf-partner-stock">{t(`有库存 ${inStock} 家`, `${inStock} with stock`)}</small>
            </div>
          </dl>
          <p className="pf-partner-hint">{t("有库存家数仅统计收量中且有可领账号的公开号台。", "Only public platforms accepting usage with seats available to claim count as in stock.")}</p>
          <Link className="pf-textlink" href="/platforms">{t("查看号台大厅", "Browse platforms")} <Icon name="arrow" size={14} /></Link>
        </div>
        <div className="pf-partner-info" style={{ gridColumn: "1 / -1" }}>
          <h2>{t("3 步接入与核对要求", "Three steps to onboarding and reconciliation")}</h2>
          <ol style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: 12, listStyle: "none", margin: 0, padding: 0 }}>
            {steps.map(([title, description]) => (
              <li key={title} style={{ padding: 18, borderRadius: "var(--radius-panel)", border: "1px solid var(--color-line)", borderTop: "3px solid var(--brand-forest)", background: "var(--color-surface-subtle)" }}>
                <h3 style={{ fontSize: 15, margin: 0 }}>{title}</h3>
                <p style={{ margin: "8px 0 0" }}>{description}</p>
              </li>
            ))}
          </ol>
        </div>
        <PartnerApplication
          channelUrl={settings.channelUrl}
          groupUrl={groupUrl}
          telegramHandle={telegramHandle}
          telegramUrl={telegramUrl}
          turnstileSiteKey={siteKey}
        />
        <PartnerTemplate contactUrl={TELEGRAM_CONTACT} />
      </section>
    </PortalShell>
  );
}

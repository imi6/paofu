"use client";

import Link from "next/link";
import { useState } from "react";
import { FollowButton } from "@/components/follows";
import { useI18n } from "@/components/i18n";
import { Calculator, TrendChart } from "@/components/market-tools";
import { useMarket } from "@/components/portal-frame";
import CopyInquiry from "@/components/copy-inquiry";
import { Icon, InlineIcon, StatusGlyph, type StatusTone } from "@/components/portal-icons";
import { SelectDropdown } from "@/components/select-dropdown";
import { formatStationPackage } from "@/lib/station-package";
import { beijing, canClaim, price, serviceLabel, statusLabel, stockLabel } from "@/lib/catalog";
import { displayContent, displayTier, displayUnit, localizeEvent } from "@/lib/i18n";
import type { MarketStation, ModelItem } from "@/lib/portal-types";

function stationTone(value: MarketStation["collectionStatus"]): { card: "operational" | "warning" | "neutral"; glyph: StatusTone } {
  if (value === "collecting") return { card: "operational", glyph: "operational" };
  if (value === "full") return { card: "warning", glyph: "degraded" };
  if (value === "paused") return { card: "neutral", glyph: "paused" };
  return { card: "neutral", glyph: "unknown" };
}

function Models({ items }: { items: ModelItem[] }) {
  const { locale, t } = useI18n();
  const [search, setSearch] = useState("");
  const [format, setFormat] = useState("");
  const [all, setAll] = useState(false);
  const formats = [...new Set(items.flatMap(item => item.formats))];
  const matches = items.filter(item => item.name.toLowerCase().includes(search.trim().toLowerCase()) && (!format || item.formats.includes(format)));
  const count = matches.length.toLocaleString(locale);
  return (
    <section className="pf-box sd-panel">
      <h2>
        {t("模型目录", "Model catalog")}
        <small>{count} / {items.length.toLocaleString(locale)}</small>
      </h2>
      <div className="sd-controls">
        <input type="search" placeholder={t("搜索模型", "Search models")} aria-label={t("搜索模型", "Search models")} value={search} onChange={e => { setAll(false); setSearch(e.target.value); }} />
        {!!formats.length && (
          <SelectDropdown
            className="sd-format-select"
            ariaLabel={t("接口格式", "API format")}
            value={format}
            options={[
              { value: "", label: t("全部接口格式", "All API formats") },
              ...formats.map(name => ({ value: name, label: name })),
            ]}
            onChange={next => { setAll(false); setFormat(next); }}
          />
        )}
      </div>
      {!matches.length && (
        <p>
          {t("没有匹配的模型。", "No matching models. ")}
          <button className="pf-textlink" onClick={() => { setFormat(""); setSearch(""); }}>{t("清空条件", "Clear filters")}</button>
        </p>
      )}
      <ul className="sd-models">
        {matches.slice(0, all ? undefined : 6).map(item => (
          <li key={item.name}>
            <b>{item.name}</b>
            <span>{item.formats.join(" · ") || t("接口格式待确认", "API format to be confirmed")}</span>
          </li>
        ))}
      </ul>
      {matches.length > 6 && (
        <button className="pf-textlink sd-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? t("收起目录", "Collapse catalog") : t(`查看全部 ${count} 个模型`, `View all ${count} models`)}
        </button>
      )}
    </section>
  );
}

export function StationDetail({ id }: { id: string }) {
  const { locale, t } = useI18n();
  const { market: { stations, settings, events, rate } } = useMarket();
  const [tier, setTier] = useState("");
  const [copied, setCopied] = useState<boolean | string>(false);
  const s = stations.find(item => item.id === id);
  if (!s) return <Link className="pf-textlink" href="/platforms">{t("号台已下线，返回大厅", "This platform is no longer available. Back to platforms")}</Link>;
  const quote = s.quotes.find(item => item.label === tier) ?? s.quotes[0];
  const changes = events.filter(e => e.stationId === s.id);
  const pageUrl = settings.siteUrl ? `${settings.siteUrl.replace(/\/$/, "")}/stations/${encodeURIComponent(id)}` : "";
  const updatedAt = s.publicUpdatedAt && beijing(s.publicUpdatedAt, locale);
  const tone = stationTone(s.collectionStatus);

  return (
    <div className="sd-detail">
      <nav className="sd-breadcrumb" aria-label={t("面包屑导航", "Breadcrumb")}>
        <Link href="/">{t("行情首页", "Status")}</Link>
        <span aria-hidden="true">/</span>
        <Link href="/platforms">{t("号台大厅", "Platforms")}</Link>
        <span aria-hidden="true">/</span>
        <span>{s.name}</span>
      </nav>

      {/* status.openai.com two-tone station status header card */}
      <section className="pf-status-card sd-hero" data-tone={tone.card}>
        <div className="pf-status-head">
          <h1 className="pf-status-title">
            <StatusGlyph tone={tone.glyph} size={17} />
            <span>{s.name}</span>
            <small className="sd-hero-status">{statusLabel(s.collectionStatus, locale)}</small>
          </h1>
          <div className="sd-controls">
            <FollowButton stationId={s.id} name={s.name} />
            <button
              className="pf-btn pf-secondary"
              onClick={async () => {
                const url = pageUrl || window.location.href;
                try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(url); }
              }}
            >
              <Icon name="copy" size={14} />
              {copied === true ? t("已复制", "Copied") : t("复制链接", "Copy link")}
            </button>
          </div>
        </div>
        <div className="pf-status-body">
          <p className="sd-hero-meta">
            {[...s.platformTags, ...s.serviceTypes.map(type => serviceLabel(type, locale)), s.instantSettlement && t("随时结算", "Settle anytime")].filter(Boolean).join(" · ")}
          </p>
          {updatedAt && <span className="sd-hero-time">{t(`${updatedAt} 更新 · 北京时间`, `Updated ${updatedAt} · Beijing time`)}</span>}
        </div>
      </section>

      {typeof copied === "string" && (
        <input readOnly className="sd-copy-url" aria-label={t("手动复制链接", "Copy link manually")} value={copied} onFocus={e => e.target.select()} />
      )}

      <div className="sd-grid">
        <div className="sd-column">
          <section className="pf-box sd-panel">
            <h2>
              {t("团队结算价", "Team settlement rates")}
              {updatedAt && <small>{t(`${updatedAt} 更新`, `Updated ${updatedAt}`)}</small>}
            </h2>
            <div className="sd-quotes">
              {s.quotes.map(q => {
                const change = changes.find(e => e.kind === "price" && e.label === q.label && e.unit === q.unitText && Number(e.after) === Number(q.amount));
                const changedAt = change && beijing(change.publishedAt, locale);
                return (
                  <button key={q.id} aria-pressed={quote?.id === q.id} onClick={() => setTier(q.label)}>
                    <span>{q.label ? displayTier(q.label, locale) : t("统一价", "Flat rate")}</span>
                    <strong>
                      ¥{price(q.amount, locale)} <small>/ {q.unitText ? displayUnit(q.unitText, locale) : t("单位待确认", "Unit to be confirmed")}</small>
                    </strong>
                    {q.note && <small>{displayContent(q.note, locale)}</small>}
                    {changedAt && <small>{t(`${changedAt} 调价`, `Rate changed ${changedAt}`)}</small>}
                  </button>
                );
              })}
            </div>
            {quote && <TrendChart key={quote.id} points={s.trends[quote.id] ?? []} unit={displayUnit(quote.unitText, locale)} />}
          </section>

          <section className="pf-box sd-panel">
            <h2>{t("号台要求", "Platform requirements")}</h2>
            <p>{formatStationPackage(s, locale)}</p>
            {s.modelDescription && <p>{displayContent(s.modelDescription, locale)}</p>}
            {s.publicNote && <p>{displayContent(s.publicNote, locale)}</p>}
            <div className="sd-controls">
              <CopyInquiry key={locale} station={s} pageUrl={pageUrl} />
              {s.websiteUrl && (
                <a className="pf-textlink" href={s.websiteUrl} target="_blank" rel="noopener noreferrer">
                  {t("访问网址", "Visit website")} <Icon name="upRight" size={14} />
                </a>
              )}
              {settings.contactUrl && (
                <a className="pf-textlink" href={settings.contactUrl} target="_blank" rel="noopener noreferrer">
                  {t("联系咨询", "Contact us")}
                </a>
              )}
            </div>
          </section>

          <Models items={s.models} />

          <section className="pf-box sd-panel">
            <h2>{t("变更记录", "Change history")}</h2>
            {!changes.length && <p>{t("还没有调价记录或近 24 小时公告。", "No rate changes on record or announcements in the past 24 hours.")}</p>}
            {changes.slice(0, 5).map(event => {
              const e = localizeEvent(event, locale);
              return (
                <Link key={e.id} className="sd-event" data-kind={e.kind} href={`/updates/${encodeURIComponent(e.id)}?station=${encodeURIComponent(s.id)}`}>
                  <span className="sd-event-bar" aria-hidden="true" />
                  <div>
                    <time dateTime={e.publishedAt}>{beijing(e.publishedAt, locale)} · {e.kind === "price" ? t("团队调价", "Rate change") : t("公告", "Notice")}</time>
                    <strong>{e.title}</strong>
                    <p>{e.body}</p>
                  </div>
                </Link>
              );
            })}
            <Link className="pf-textlink sd-more" href={`/updates?station=${encodeURIComponent(s.id)}`}>
              {t("全部动态", "All updates")} <Icon name="arrow" size={14} />
            </Link>
          </section>
        </div>

        <aside className="sd-column">
          <section className="pf-box sd-panel">
            <h2>{t("领号信息", "Seat availability")}</h2>
            <strong className="sd-available" data-open={canClaim(s.stock) ? "true" : "false"}>
              {stockLabel(s.stock, locale)}
            </strong>
            {s.stock.message && <p>{displayContent(s.stock.message, locale)}</p>}
            {s.stock.updatedAt && <p>{t("库存更新于", "Stock updated")} {beijing(s.stock.updatedAt, locale)} · {t("北京时间", "Beijing time")}</p>}
            <div className="sd-controls">
              {canClaim(s.stock) && <Link className="pf-btn" href={`/claim?station=${encodeURIComponent(s.id)}`}>{t("自助领号", "Claim a seat")}</Link>}
              <Link className="pf-textlink" href="/me">{t("我的账号", "My account")} <InlineIcon name="arrow" /></Link>
            </div>
          </section>
          <Calculator stations={stations} rate={rate} stationId={s.id} quoteId={quote?.id} />
        </aside>
      </div>
    </div>
  );
}

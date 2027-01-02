"use client";

import Link from "next/link";
import { useState } from "react";
import { PriceBasisDialog } from "@/app/updates/price-basis-dialog";
import { FollowButton } from "@/components/follows";
import { useI18n } from "@/components/i18n";
import { Calculator, TrendChart } from "@/components/market-tools";
import { PaybackButton } from "@/components/payback-button";
import { useMarket, useMarketSchedules } from "@/components/portal-frame";
import { SchedulePreview } from "@/components/schedule-preview";
import CopyInquiry from "@/components/copy-inquiry";
import { showFeedback } from "@/components/feedback-popup";
import { Icon, StatusGlyph, type StatusTone } from "@/components/portal-icons";
import { StationMark } from "@/components/station-mark";
import { bindingProviderLabel } from "@/lib/binding-types";
import { formatStationPackage } from "@/lib/station-package";
import { stationBindingProvider } from "@/lib/station-provider";
import { beijing, canClaim, serviceLabel, settlementCycleLabel, statusLabel, stockLabel } from "@/lib/catalog";
import { displayContent, displayTier, displayUnit, localizeEvent } from "@/lib/i18n";
import { dayChange, formatPrice } from "@/lib/price-display";
import type { MarketStation, PricePoint } from "@/lib/portal-types";
import type { Guide } from "@/lib/guides";

function stationTone(value: MarketStation["collectionStatus"]): { card: "operational" | "warning" | "neutral"; glyph: StatusTone } {
  if (value === "collecting") return { card: "operational", glyph: "operational" };
  if (value === "full") return { card: "warning", glyph: "degraded" };
  if (value === "paused") return { card: "neutral", glyph: "paused" };
  return { card: "neutral", glyph: "unknown" };
}

function PriceChange({ change }: { change: number | null }) {
  const { locale, t } = useI18n();
  if (change === null) return <small>{t("暂无昨日对比", "No comparison available")}</small>;
  if (change === 0) return <small>{t("与昨日持平", "Same as yesterday")}</small>;
  const delta = `${change > 0 ? "+" : "−"}¥${formatPrice(Math.abs(change), locale)}`;
  return (
    <small className="sd-change" data-direction={change > 0 ? "up" : "down"}>
      {t(`较昨日 ${delta}`, `${delta} vs. yesterday`)}
    </small>
  );
}

function hasPrice(point: PricePoint | undefined): point is PricePoint & { amount: number } {
  return point?.amount != null && Number.isFinite(point.amount);
}

function HistoryPriceCell({ quoteId, label, points, date, onOpen }: {
  quoteId: string;
  label: string;
  points: PricePoint[];
  date: string;
  onOpen: (quoteId: string, point: PricePoint) => void;
}) {
  const { locale, t } = useI18n();
  const index = points.findIndex(point => point.date === date);
  const point = index >= 0 ? points[index] : undefined;
  if (!hasPrice(point)) {
    return <td className="sd-history-missing" aria-label={t("当日无报价", "No quote for this day")}>—</td>;
  }

  const change = dayChange(points, index);
  const up = change !== null && change > 0;
  const action = t("查看单价依据", "View price basis");
  return (
    <td>
      <button
        type="button"
        className="sd-history-price"
        aria-haspopup="dialog"
        aria-label={`${label} · ${date} · ¥${formatPrice(point.amount, locale)}${change ? ` · ${change > 0 ? t("上涨", "up") : t("下跌", "down")} ¥${formatPrice(Math.abs(change), locale)}` : ""} · ${action}`}
        title={action}
        onClick={() => onOpen(quoteId, point)}
      >
        <span>¥{formatPrice(point.amount, locale)}</span>
        {change !== null && change !== 0 && (
          <small className="sd-history-delta" data-direction={up ? "up" : "down"}>
            <Icon name="arrow" size={12} />¥{formatPrice(Math.abs(change), locale)}
          </small>
        )}
      </button>
    </td>
  );
}

export function StationDetail({ id, guides = [] }: { id: string; guides?: Guide[] }) {
  const { locale, t } = useI18n();
  const { market: { stations, settings, events, rate } } = useMarket();
  const schedules = useMarketSchedules(id);
  const [quoteId, setQuoteId] = useState<string>();
  const [basis, setBasis] = useState<{ quoteId: string; date: string } | null>(null);
  const [copied, setCopied] = useState<boolean | string>(false);
  const s = stations.find(item => item.id === id);
  if (!s) return <Link className="pf-textlink" href="/platforms">{t("号台已下线，返回大厅", "This platform is no longer available. Back to platforms")}</Link>;
  const provider = stationBindingProvider(s);
  const providerLabel = provider ? bindingProviderLabel(provider, locale === "en") : null;
  const bindingHref = provider ? `/unsettled?station=${encodeURIComponent(s.id)}&tab=${provider}#${provider}` : null;
  const bindingActionLabel = provider === "bykey"
    ? t("量序云查询", "Check Liangxu")
    : provider === "apihub"
      ? t("APIHub 绑定与查询", "Link or check APIHub")
      : providerLabel
        ? t(`${providerLabel}绑定与查询`, `Link or check ${providerLabel}`)
        : null;
  const quote = s.quotes.find(item => item.id === quoteId) ?? s.quotes[0];
  // The server supplies Beijing calendar days, including days without a public quote.
  const points = quote ? (s.trends[quote.id] ?? []).slice(-7) : [];
  const historyRows = s.quotes.map(item => ({ quote: item, points: (s.trends[item.id] ?? []).slice(-7) }));
  const historyDates = [...new Set(historyRows.flatMap(row => row.points.map(day => day.date)))].sort().slice(-7).reverse();
  const historyDateLabel = (date: string) => locale === "en"
    ? new Intl.DateTimeFormat("en", { timeZone: "Asia/Shanghai", month: "short", day: "numeric" }).format(new Date(date))
    : date.slice(5).replace("-", "/");
  const point = basis && basis.quoteId === quote?.id ? points.find(p => p.date === basis.date) : undefined;
  const changes = events.filter(e => e.stationId === s.id);
  const pageUrl = settings.siteUrl ? `${settings.siteUrl.replace(/\/$/, "")}/stations/${encodeURIComponent(id)}` : "";
  const updatedAt = s.publicUpdatedAt && beijing(s.publicUpdatedAt, locale);
  const tone = stationTone(s.collectionStatus);
  const claimable = canClaim(s.stock);
  const stock = stockLabel(s.stock, locale);
  const basisLabel = t("查看价格依据", "View price basis");

  function showBasis(id: string, day: PricePoint) {
    setQuoteId(id);
    setBasis({ quoteId: id, date: day.date });
  }

  return (
    <div className="sd-detail">
      <nav className="sd-breadcrumb" aria-label={t("面包屑导航", "Breadcrumb")}>
        <Link href="/">{t("行情首页", "Status")}</Link>
        <span aria-hidden="true">/</span>
        <Link href="/platforms">{t("号台大厅", "Platforms")}</Link>
        <span aria-hidden="true">/</span>
        <span>{s.name}</span>
      </nav>

      <section className="pf-status-card sd-hero" data-tone={tone.card}>
        <div className="pf-status-head">
          <div className="sd-controls">
            <h1 className="pf-status-title">
              <StatusGlyph tone={tone.glyph} size={17} />
              <StationMark stationId={s.id} name={s.name} platform={s.platformTags[0]} iconUrl={s.iconUrl} size={30} />
              <span>{s.name}</span>
            </h1>
            <span className="sd-hero-status">{statusLabel(s.collectionStatus, locale)}</span>
            <strong className="sd-stock" data-open={claimable}><Icon name="ticket" size={15} />{stock}</strong>
          </div>
          <div className="sd-controls sd-actions">
            <PaybackButton station={s} quoteId={quote?.id} />
            {claimable ? (
              <Link className="pf-btn" href={`/claim?station=${encodeURIComponent(s.id)}`}>{t("自助领号", "Claim a seat")}</Link>
            ) : (
              <button className="pf-btn" type="button" disabled title={stock}>{t("自助领号", "Claim a seat")}</button>
            )}
          </div>
        </div>
        <div className="pf-status-body">
          <div>
            <p className="sd-hero-meta">
              {[...s.platformTags, ...s.serviceTypes.map(type => serviceLabel(type, locale)), s.settlementCycle ? settlementCycleLabel(s.settlementCycle, locale) : s.instantSettlement && t("随时结算", "Settle anytime")].filter(Boolean).join(" · ")}
            </p>
            {updatedAt && <span className="sd-hero-time">{t(`${updatedAt} 更新 · 北京时间`, `Updated ${updatedAt} · Beijing time`)}</span>}
          </div>
          <div className="sd-controls">
            <FollowButton stationId={s.id} name={s.name} />
            <button
              className="pf-btn pf-secondary"
              onClick={async () => {
                const url = pageUrl || window.location.href;
                try {
                  await navigator.clipboard.writeText(url);
                  setCopied(true);
                  showFeedback({ tone: "success", message: t("号台链接已复制到剪贴板。", "Platform link copied to clipboard.") });
                } catch {
                  setCopied(url);
                  showFeedback({ tone: "warning", message: t("无法自动复制，请手动复制下方链接。", "Could not copy automatically. Copy the link below manually.") });
                }
              }}
            >
              <Icon name="copy" size={14} />
              {copied === true ? t("已复制", "Copied") : t("复制链接", "Copy link")}
            </button>
          </div>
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
              <small>{t("北京时间", "Beijing time")}</small>
            </h2>
            {!quote && <p>{t("暂无公开报价。", "No published rates.")}</p>}
            <div className="sd-quotes">
              {s.quotes.map(q => {
                const selected = quote?.id === q.id;
                const tier = displayTier(q.label, locale);
                const unit = displayUnit(q.unitText, locale) || t("单位待确认", "Unit to be confirmed");
                const amount = Number(q.amount);
                const price = `¥${formatPrice(amount, locale)}`;
                const days = s.trends[q.id] ?? [];
                const today = days.at(-1);
                const current = hasPrice(today) && today.amount === amount;
                const change = changes.find(e => e.kind === "price" && e.label === q.label && e.unit === q.unitText && Number(e.after) === Number(q.amount));
                const changedAt = change && beijing(change.publishedAt, locale);
                return (
                  <div className="sd-quote" key={q.id} data-selected={selected}>
                    <button type="button" className="sd-tier" aria-pressed={selected}
                      aria-label={`${tier} · ${price} / ${unit}`} onClick={() => setQuoteId(q.id)}>
                      {tier}{selected && <Icon name="check" size={16} />}
                    </button>
                    <strong className="sd-price">
                      {current ? (
                        <button type="button" aria-haspopup="dialog" title={basisLabel}
                          aria-label={`${basisLabel} · ${tier} · ${price} / ${unit}`} onClick={() => showBasis(q.id, today)}>
                          {price}<Icon name="info" size={14} />
                        </button>
                      ) : price}
                      <small>/ {unit}</small>
                    </strong>
                    <PriceChange change={current ? dayChange(days, days.length - 1) : null} />
                    {q.note && <small>{displayContent(q.note, locale)}</small>}
                    {changedAt && <small>{t(`${changedAt} 调价`, `Rate changed ${changedAt}`)}</small>}
                  </div>
                );
              })}
            </div>
            {schedules.length > 0 && (
              <section className="pf-box pf-schedule-preview">
                <h3 className="pf-schedule-title"><Icon name="calendar" size={15} />{t("价格预告", "Upcoming rates")}</h3>
                <SchedulePreview items={schedules} locale={locale} />
              </section>
            )}
            {quote && (
              <>
                <TrendChart key={quote.id} points={points} unit={displayUnit(quote.unitText, locale)} />
                {!!historyDates.length && (
                  <section className="sd-history">
                    <h3>
                      {t("七日历史价格", "7-day price history")}
                      <small>{t("无保量 · ¥ / 刀", "No volume guarantee · ¥ / token")}</small>
                    </h3>
                    <div className="sd-history-scroll" role="region" aria-label={t("七日历史价格表，可横向滚动", "Seven-day price history table, scroll horizontally")} tabIndex={0}>
                      <table className="sd-history-table">
                        <thead>
                          <tr>
                            <th scope="col">{t("套餐", "Plan")}</th>
                            {historyDates.map((date, index) => (
                              <th key={date} scope="col">
                                <time dateTime={date}>{historyDateLabel(date)}</time>
                                {index === 0 && <span className="sd-history-today">{t("今日", "Today")}</span>}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {historyRows.map(({ quote: rowQuote, points: rowPoints }) => {
                            const label = displayTier(rowQuote.label, locale);
                            return (
                              <tr key={rowQuote.id}>
                                <th scope="row">{label}</th>
                                {historyDates.map(date => (
                                  <HistoryPriceCell
                                    key={date}
                                    quoteId={rowQuote.id}
                                    label={label}
                                    points={rowPoints}
                                    date={date}
                                    onOpen={showBasis}
                                  />
                                ))}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}
              </>
            )}
            <nav className="sd-controls sd-links" aria-label={t("价格查询", "Price information")}>
              <Link className="pf-textlink" href={`/updates?kind=price&station=${encodeURIComponent(s.id)}`}>
                <Icon name="pulse" size={15} />{t("查看调价动态", "View rate changes")}
              </Link>
              <Link className="pf-textlink" href={`/updates?view=history&station=${encodeURIComponent(s.id)}`}>
                <Icon name="history" size={15} />{t("历史价格", "Price history")}
              </Link>
            </nav>
          </section>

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
          <Calculator stations={stations} rate={s.rate ?? rate} stationId={s.id} quoteId={quote?.id} />
          {guides.length > 0 && (
            <section className="pf-box sd-panel">
              <h2>{t("平台图文教程", "Platform tutorials")}</h2>
              <div className="sd-controls sd-links" style={{ flexDirection: "column", alignItems: "flex-start" }}>
                {guides.map(guide => (
                  guide.mode === "link" && guide.externalUrl ? (
                    <a key={guide.id} className="pf-textlink" href={guide.externalUrl} target="_blank" rel="noopener noreferrer">
                      <Icon name="question" size={15} />{guide.title}
                    </a>
                  ) : (
                    <Link key={guide.id} className="pf-textlink" href={`/guides/${encodeURIComponent(guide.id)}`}>
                      <Icon name="question" size={15} />{guide.title}
                    </Link>
                  )
                ))}
                <Link className="pf-textlink" href="/tools/guides">
                  {t("全部教程", "All tutorials")} <Icon name="arrow" size={14} />
                </Link>
              </div>
            </section>
          )}
          <section className="pf-box sd-panel">
            <h2>{t("规则与结算说明", "Rules and settlement")}</h2>
            <p>{t("套餐：", "Plan: ")}{formatStationPackage(s, locale)}</p>
            {s.publicNote && <p>{t("备注：", "Note: ")}{displayContent(s.publicNote, locale)}</p>}
            <div className="sd-controls sd-rule-actions">
              <CopyInquiry key={locale} station={s} pageUrl={pageUrl} />
              {s.websiteUrl && (
                <a className="pf-btn pf-secondary" href={s.websiteUrl} target="_blank" rel="noopener noreferrer">
                  <Icon name="upRight" size={14} />{t("访问网址", "Visit website")}
                </a>
              )}
              {settings.contactUrl && (
                <a className="pf-btn pf-secondary" href={settings.contactUrl} target="_blank" rel="noopener noreferrer">
                  <Icon name="users" size={14} />{t("联系咨询", "Contact us")}
                </a>
              )}
            </div>
          </section>
          <section className="pf-box sd-panel">
            <h2>{t("领号信息", "Seat availability")}</h2>
            <strong className="sd-available" data-open={claimable}>{stock}</strong>
            {s.stock.message && <p>{displayContent(s.stock.message, locale)}</p>}
            {s.stock.updatedAt && <p>{t("库存更新于", "Stock updated")} {beijing(s.stock.updatedAt, locale)} · {t("北京时间", "Beijing time")}</p>}
            <div className="sd-controls sd-seat-actions">
              {bindingHref && bindingActionLabel && (
                <Link className="pf-btn pf-secondary" href={bindingHref}>{bindingActionLabel}</Link>
              )}
              <Link className="pf-btn pf-secondary" href="/me?tab=seats">
                <Icon name="user" size={14} />{t("我的账号", "My account")}
              </Link>
            </div>
          </section>
        </aside>
      </div>
      {quote && hasPrice(point) && (
        <PriceBasisDialog station={s} quote={quote} point={point} onClose={() => setBasis(null)} />
      )}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { announcement, beijing, canClaim, defaults, filterStations, price, service, serviceLabel, status, statusLabel, stockLabel, type Filters } from "@/lib/catalog";
import { catalogUrl, hasCatalogParams, primaryQuote, readCatalogPreferences, serializeCatalogPreferences, sortStations, type CatalogPreferences, type SortKey } from "@/lib/catalog-preferences";
import { displayContent, displayTier, displayUnit, TIER_CATEGORIES, tierCategoryLabel, type TierCategory } from "@/lib/i18n";
import { useI18n } from "@/components/i18n";
import { SiteIcon } from "@/components/icon-provider";
import type { MarketStation } from "@/lib/portal-types";
import { BOARD_KEY, boardFlashes, boardSnapshot, knownStock, parseBoardSnapshot, validRate, visitChanges, type BoardSnapshot, type RowFlash, type VisitChange } from "@/lib/visit-changes";
import type { PlatformGroup } from "@/lib/types";
import { formatStationPackage, getStationPackageInfo } from "@/lib/station-package";
import { useMarket, useMarketSchedules } from "./portal-frame";
import { Icon, InlineIcon, StatusGlyph, type StatusTone } from "./portal-icons";
import { PlatformIcon } from "./platform-icon";
import { StationMark } from "./station-mark";
import { FollowButton, useFollows } from "./follows";
import { TrendChart } from "./market-tools";
import { MarketPosterModal } from "./market-poster";
import { CatalogAside, Questions } from "./catalog-aside";
import { SchedulePreview } from "./schedule-preview";
import { SelectDropdown } from "./select-dropdown";

function beijingGreeting(locale: "zh-CN" | "en") {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", hourCycle: "h23" }).format(new Date()),
  );
  if (hour >= 5 && hour < 12) return locale === "en" ? "Good morning" : "早安";
  if (hour >= 12 && hour < 18) return locale === "en" ? "Good afternoon" : "午安";
  return locale === "en" ? "Good evening" : "晚上好";
}

function countLabel(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function localizedChoices<K extends string>(choices: Record<K, string>, label: (key: K) => string) {
  return Object.fromEntries((Object.keys(choices) as K[]).map(key => [key, label(key)]));
}

function collectionTone(value: MarketStation["collectionStatus"]): StatusTone {
  if (value === "collecting") return "operational";
  if (value === "full") return "degraded";
  if (value === "paused") return "paused";
  return "unknown";
}

function FilterSelect({ label, value, choices, format, onChange }: {
  label: string; value: string; choices: string[] | Record<string, string>; format?: (value: string) => string; onChange: (value: string) => void;
}) {
  const { locale, t } = useI18n();
  const display = format ?? ((name: string) => displayContent(name, locale));
  const rawOptions = Array.isArray(choices) ? Array.from(new Set(choices)).map(x => [x, x]) : Object.entries(choices);
  if (!rawOptions.length && !value) return null;
  const options = [
    { value: "", label: t(`全部${label}`, `All ${label.toLowerCase()}`) },
    ...(value && !rawOptions.some(([id]) => value === id)
      ? [{ value, label: `${display(value)}${t("（无匹配）", " (no match)")}` }]
      : []),
    ...rawOptions.map(([id, name]) => ({ value: id, label: display(name) })),
  ];
  return (
    <SelectDropdown
      ariaLabel={label}
      value={value}
      options={options}
      onChange={onChange}
      compact
    />
  );
}

function filtersEqual(a: Filters, b: Filters): boolean {
  return (
    a.view === b.view &&
    a.q === b.q &&
    a.tier === b.tier &&
    a.group === b.group &&
    a.platform === b.platform &&
    a.type === b.type &&
    a.status === b.status &&
    a.model === b.model &&
    a.account === b.account &&
    a.unit === b.unit
  );
}

function savePreferences(key: string, preferences: CatalogPreferences) {
  try {
    const data = serializeCatalogPreferences(preferences);
    if (data === null) localStorage.removeItem(key);
    else localStorage.setItem(key, data);
  } catch { /* The URL and controls still work when storage is unavailable. */ }
}

function filterCount(filters: Filters) {
  return Object.entries(filters).filter(([key, value]) => value && key !== "q" && key !== "view").length;
}

const dismissedKey = `${BOARD_KEY}.dismissed`;
const unknownStock: MarketStation["stock"] = { mode: "paused", available: 0, updatedAt: null, message: "" };

function useTemporaryFlashes(duration: number) {
  const [active, setActive] = useState(() => new Map<string, RowFlash>());
  const timers = useRef(new Set<number>());
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(id => window.clearTimeout(id));
  }, []);
  const show = useCallback((batch: Map<string, RowFlash>) => {
    if (!batch.size) return;
    setActive(old => new Map([...old, ...batch]));
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      setActive(old => {
        const next = new Map(old);
        // A manual refresh may have started another flash for the same station.
        for (const [id, flash] of batch) if (next.get(id) === flash) next.delete(id);
        return next;
      });
    }, duration);
    timers.current.add(timer);
  }, [duration]);
  return [active, show] as const;
}

function useBoard(stations: MarketStation[]) {
  const { locale } = useI18n();
  const [baseline, setBaseline] = useState<BoardSnapshot | null>(null);
  const previous = useRef<BoardSnapshot | null>(null);
  const snapshot = useMemo(() => boardSnapshot(stations), [stations]);
  const [flashes, flash] = useTemporaryFlashes(1500);
  const [restocks, markRestocks] = useTemporaryFlashes(5000);

  useEffect(() => {
    if (!stations.length || previous.current === snapshot) return;
    // Keep the visit baseline fixed while the poll-to-poll reference advances.
    if (!previous.current) {
      try {
        if (!sessionStorage.getItem(dismissedKey)) setBaseline(parseBoardSnapshot(localStorage.getItem(BOARD_KEY)));
      } catch { /* Storage may be blocked; live feedback still works. */ }
    } else {
      const updates = boardFlashes(previous.current, snapshot);
      flash(updates);
      markRestocks(new Map([...updates].filter(([, update]) => update.stock === "restock")));
    }
    previous.current = snapshot;
    try {
      localStorage.setItem(BOARD_KEY, JSON.stringify({ at: Date.now(), ...snapshot }));
    } catch { /* The board is usable even when storage is full. */ }
  }, [snapshot, stations.length, flash, markRestocks]);

  const changes = useMemo(() => visitChanges(baseline, snapshot, locale), [baseline, snapshot, locale]);
  function dismiss() {
    setBaseline(null);
    try { sessionStorage.setItem(dismissedKey, "1"); } catch { /* Hide until unmount. */ }
  }
  return { changes, dismiss, flashes, restocks };
}

function VisitPanel({ changes, dismiss }: { changes: VisitChange[]; dismiss: () => void }) {
  const { t } = useI18n();
  if (!changes.length) return null;
  const labels = {
    pause: t("暂停", "Paused"), resume: t("恢复", "Resumed"), restock: t("补货", "Restocked"),
    low: t("库存紧张", "Low stock"), zero: t("售罄", "Sold out"), priceZero: t("归零", "Rate now zero"),
    priceUp: t("涨价", "Rate up"), priceDown: t("降价", "Rate down"),
  };
  const groups = new Map<VisitChange["kind"], { count: number; tone: VisitChange["tone"] }>();
  for (const { kind, tone } of changes) groups.set(kind, { count: (groups.get(kind)?.count ?? 0) + 1, tone });
  return (
    <div className="pf-box pf-visit">
      <details>
        <summary>
          <Icon name="chevronDown" size={15} />
          <strong>{t("自上次访问以来的变化", "Changes since your last visit")} · {changes.length}</strong>
          <span className="pf-visit-pills">
            {[...groups].slice(0, 3).map(([kind, { count, tone }]) => (
              <span className="pf-visit-pill" data-tone={tone} key={kind}>{count} {labels[kind]}</span>
            ))}
          </span>
        </summary>
        <ul>
          {changes.map(({ stationId, kind, label, value, tone }) => (
            <li key={`${stationId}:${kind}:${label}`}>
              <Link href={`/stations/${encodeURIComponent(stationId)}`} prefetch={false}>
                <span className="pf-visit-pill" data-tone={tone}>{labels[kind]}</span>
                <span className="pf-inline-station">
                  <StationMark stationId={stationId} name={label} size={18} />
                  <strong>{label}</strong>
                </span>
                <span>{value}</span><Icon name="right" size={14} />
              </Link>
            </li>
          ))}
        </ul>
      </details>
      <button className="pf-textlink pf-visit-close" type="button" onClick={dismiss}>
        <Icon name="close" size={13} />{t("关闭", "Close")}
      </button>
    </div>
  );
}

function SyncWarnings({ missingStock }: { missingStock: number }) {
  const { t } = useI18n();
  const { market: { stations }, failed, pending, refresh } = useMarket();
  const [stale, setStale] = useState(false);
  useEffect(() => {
    // A publication timestamp can stay unchanged for days. Watch for three missed polls instead.
    setStale(false);
    const timer = window.setTimeout(() => setStale(true), 90_000);
    return () => window.clearTimeout(timer);
  }, [stations]);
  const missingRates = stations?.filter(s => !s.quotes?.length || !s.quotes.every(validRate)).length;
  const warnings = [];
  if (failed) warnings.push(t("行情刷新失败，当前报价与库存可能已过期。", "Refresh failed. Rates and availability may be outdated."));
  else if (stale) warnings.push(t("超过 90 秒未同步行情，当前数据可能已过期。", "No market update for 90 seconds. Data may be outdated."));
  if (!stations?.length) warnings.push(t("暂无行情数据。", "No market data available."));
  else if (missingRates) warnings.push(t(`${missingRates} 个号台的报价不完整。`, `Incomplete rates for ${countLabel(missingRates, "platform")}.`));
  if (missingStock) warnings.push(t(`${missingStock} 个号台库存未知，未计入可领统计。`, `Unknown stock for ${countLabel(missingStock, "platform")}, excluded from availability totals.`));
  if (!warnings.length) return null;
  return (
    <div className="pf-sync-warnings" role="status">
      <StatusGlyph tone="degraded" size={16} />
      <div>{warnings.map(text => <p key={text}>{text}</p>)}</div>
      <button type="button" className="pf-inline-retry" disabled={pending} onClick={() => void refresh()}>{t("立即重试", "Retry now")}</button>
    </div>
  );
}

type LiveProps = { flash?: RowFlash; restocked: boolean };
const flashClass = (tone?: RowFlash["row"]) => tone ? ` pf-flash-${tone}` : "";

function StockBadge({ station, flash, restocked, desktop, claimed }: LiveProps & { station: MarketStation; desktop?: boolean; claimed?: boolean }) {
  const { locale, t } = useI18n();
  const open = canClaim(station.stock);
  const label = knownStock(station.stock) ? stockLabel(station.stock, locale) : t("库存未知", "Unknown");
  const highlight = flashClass(flash?.stock);
  if (claimed) {
    return (
      <>
        <Link
          className={`pf-stock-claimed${desktop ? "" : " pf-mcard-stock"}${highlight}`}
          href="/me?tab=seats"
          data-open="false"
        >
          {t("已领取 · 查看账号", "Claimed · View account")}
        </Link>
        {knownStock(station.stock) && (
          <small className="pf-stock-total">
            {t(`平台库存 ${station.stock.available} 个`, `${station.stock.available} in platform stock`)}
          </small>
        )}
      </>
    );
  }
  return (
    <>
      {desktop && open ? (
        <Link className={`pf-stock-open${highlight}`} href={`/claim?station=${encodeURIComponent(station.id)}`}>{label}</Link>
      ) : (
        <span className={`${desktop ? "" : "pf-mcard-stock"}${highlight}`} data-open={open}>{label}</span>
      )}
      {open && restocked && <small className="pf-restocked">{t("刚刚补货", "Just restocked")}</small>}
    </>
  );
}

const StationRow = memo(function StationRow({ station: s, filters, comparing, checked, disabled, expanded, copied, onExpand, toggle, copy, flash, restocked, claimed }: LiveProps & {
  station: MarketStation; filters: Filters; comparing: boolean;
  checked: boolean; disabled: boolean; expanded: boolean; copied: boolean; onExpand: () => void; toggle: () => void; copy: () => void;
  claimed?: boolean;
}) {
  const { calculate } = useMarket();
  const { locale, t } = useI18n();
  const primary = primaryQuote(s, filters);
  const path = `/stations/${encodeURIComponent(s.id)}`;
  const platform = s.platformTags[0];
  const updatedAt = s.publicUpdatedAt && beijing(s.publicUpdatedAt, locale);
  const tone = collectionTone(s.collectionStatus);
  const pkg = formatStationPackage(s, locale);
  const showDrawer = expanded;

  return (
    <article className={`pf-row ${checked ? "pf-selected" : ""}${flashClass(flash?.row)}`} data-expanded={showDrawer ? "true" : "false"}>
      <div className="pf-station">
        {comparing ? (
          <label className="pf-check">
            <input type="checkbox" disabled={disabled} checked={checked} onChange={toggle} aria-label={t(`对比${s.name}`, `Compare ${s.name}`)} />
          </label>
        ) : (
          <FollowButton stationId={s.id} name={s.name} compact />
        )}
        <div className="pf-station-main">
          <div className="pf-station-top">
            <StatusGlyph tone={tone} size={20} />
            <Link href={path} className="pf-station-link">
              <StationMark stationId={s.id} name={s.name} platform={platform} iconUrl={s.iconUrl} size={36} />
              <strong>{s.name}</strong>
            </Link>
            {s.isPinned && <em className="pf-pinned">{t("推荐", "Featured")}</em>}
            <button
              type="button"
              className="pf-expand-toggle"
              aria-expanded={expanded}
              aria-label={t(`展开${s.name}详情`, `Toggle ${s.name} details`)}
              onClick={onExpand}
            >
              <span>{s.models.length > 0 ? t(`${s.models.length} 个模型`, countLabel(s.models.length, "model")) : t("详情", "Details")}</span>
              <Icon name="chevronDown" size={13} />
            </button>
          </div>
        </div>
      </div>

      <div className="pf-prices">
        {s.quotes.map(q => {
          const tier = displayTier(q.label || "统一价", locale);
          const unit = displayUnit(q.unitText, locale);
          const amount = price(q.amount, locale);
          return (
            <button
              type="button"
              key={q.id}
              className={flashClass(flash?.rates.get(q.label || "统一价"))}
              title={t("点击按此报价试算收益", "Click to estimate earnings at this rate")}
              aria-label={t(`${s.name} ${tier} ${q.amount} 元每${unit}，收益试算`, `${s.name}, ${tier}, ${amount} CNY per ${unit}, Earnings calculator`)}
              onClick={() => calculate(s.id, q.id)}
            >
              <span>{tier}{q.priceIncreased && <em className="pf-up" title={t("价格上涨", "Price increased")}> ↑</em>}</span>
              <b><i>¥</i>{amount}<small>/{unit}</small></b>
              {q.note && <small className="pf-price-note">{displayContent(q.note, locale)}</small>}
            </button>
          );
        })}
      </div>

      {primary && (
        <Link href={path} className="pf-trend" title={`${displayTier(primary.label || "统一价", locale)} · ${t("查看七日走势", "View 7-day trend")}`}>
          <TrendChart compact points={s.trends[primary.id] ?? []} unit={displayUnit(primary.unitText, locale)} />
        </Link>
      )}

      <div className="pf-stock">
        <StockBadge station={s} flash={flash} restocked={restocked} desktop claimed={claimed} />
      </div>

      <div className="pf-row-actions">
        <button
          type="button"
          className="pf-iconbtn"
          data-copied={copied ? "true" : "false"}
          aria-label={copied ? t(`已复制${s.name}信息`, `Copied details for ${s.name}`) : t(`复制${s.name}信息`, `Copy details for ${s.name}`)}
          title={copied ? t("已复制", "Copied") : t("复制信息", "Copy details")}
          onClick={copy}
        >
          <Icon name={copied ? "check" : "copy"} size={15} />
        </button>
        <Link className="pf-iconbtn" aria-label={t(`查看${s.name}详情`, `View details for ${s.name}`)} href={path}>
          <Icon name="right" size={15} />
        </Link>
      </div>

      <div className="pf-metadata-wrap" data-open={showDrawer ? "true" : "false"} aria-hidden={!showDrawer} inert={!showDrawer}>
        <div className="pf-metadata-clip">
          <div className="pf-metadata">
            <div className="pf-meta-grid">
              {s.serviceTypes.length > 0 && <span><em>{t("业务", "Services")}</em>{s.serviceTypes.map(type => serviceLabel(type, locale)).join(" / ")}</span>}
              {s.modelTags.length > 0 && <span><em>{t("模型", "Models")}</em>{s.modelTags.join(t("、", ", "))}</span>}
              {pkg && <span><em>{t("要求", "Plan")}</em>{pkg}</span>}
              {s.publicNote && <span><em>{t("备注", "Note")}</em>{displayContent(s.publicNote, locale)}</span>}
            </div>
            {expanded && s.models.length > 0 && (
              <div className="pf-model-chips">
                {s.models.slice(0, 8).map(model => (
                  <span key={model.name} className="pf-model-chip">
                    {model.name}
                    {model.formats.length > 0 && <small>{model.formats.join(" · ")}</small>}
                  </span>
                ))}
                {s.models.length > 8 && (
                  <Link href={path} className="pf-textlink pf-model-more">
                    {t(`全部 ${s.models.length} 个模型`, `All ${s.models.length} models`)} <InlineIcon name="arrow" />
                  </Link>
                )}
              </div>
            )}
            <div className="pf-meta-foot">
              {s.websiteUrl && (
                <a href={s.websiteUrl} target="_blank" rel="noopener noreferrer">
                  {t("访问网址", "Visit website")} <Icon name="upRight" size={13} />
                </a>
              )}
              <Link href={path}>{t("查看完整详情与走势", "Full details & trend")} <InlineIcon name="arrow" /></Link>
              {s.publicUpdatedAt && <time dateTime={s.publicUpdatedAt}>{t(`${updatedAt} 更新`, `Updated ${updatedAt}`)}</time>}
            </div>
          </div>
        </div>
      </div>
    </article>
  );
});

const MobileStationCard = memo(function MobileStationCard({ station: s, filters, comparing, checked, disabled, onPreview, toggle, flash, restocked, claimed }: LiveProps & {
  station: MarketStation; filters: Filters; comparing: boolean; checked: boolean; disabled: boolean;
  onPreview: () => void; toggle: () => void; claimed?: boolean;
}) {
  const { locale, t } = useI18n();
  const primary = primaryQuote(s, filters);
  const platform = s.platformTags[0];
  const tone = collectionTone(s.collectionStatus);
  const tierNames = s.quotes.slice(0, 2).map(q => displayTier(q.label || "统一价", locale)).join(" · ");

  return (
    <article className={`pf-mcard ${checked ? "pf-selected" : ""}${flashClass(flash?.row)}`}>
      <button
        type="button"
        role={comparing ? "checkbox" : undefined}
        aria-checked={comparing ? checked : undefined}
        className="pf-mcard-body"
        disabled={comparing && disabled}
        aria-label={comparing ? t(`选择对比${s.name}`, `Select ${s.name} to compare`) : t(`查看${s.name}简介`, `Preview ${s.name} brief`)}
        onClick={comparing ? toggle : onPreview}
      >
        <div className="pf-mcard-top">
          <div className="pf-mcard-id">
            {comparing ? (
              <span className="pf-mcard-check" data-checked={checked ? "true" : "false"} aria-hidden="true">
                {checked && <Icon name="check" size={12} />}
              </span>
            ) : (
              <StationMark stationId={s.id} name={s.name} platform={platform} iconUrl={s.iconUrl} size={44} />
            )}
            <div className="pf-mcard-titlewrap">
              <div className="pf-mcard-name">
                <strong>{s.name}</strong>
                {s.isPinned && <em className="pf-pinned">{t("推荐", "Featured")}</em>}
              </div>
              <small className="pf-mcard-sub">
                <StatusGlyph tone={tone} size={17} />
              </small>
            </div>
          </div>
          {primary && (
            <div className={`pf-mcard-price${flashClass(flash?.rates.get(primary.label || "统一价"))}`}>
              <b>
                <i>¥</i>
                {price(primary.amount, locale)}
                <small>/{displayUnit(primary.unitText, locale)}</small>
              </b>
              {primary.priceIncreased && <em className="pf-up" aria-label={t("价格上涨", "Price up")}>↑</em>}
            </div>
          )}
        </div>
        <div className="pf-mcard-tags">
          <StockBadge station={s} flash={flash} restocked={restocked} claimed={claimed} />
          {tierNames && (
            <span className="pf-mcard-meta">
              {tierNames}
              {s.quotes.length > 2 ? ` +${s.quotes.length - 2}` : ""}
            </span>
          )}
          {s.models.length > 0 && (
            <span className="pf-mcard-meta">
              {t(`${s.models.length} 模型`, countLabel(s.models.length, "model"))}
            </span>
          )}
        </div>
      </button>
      {!comparing && (
        <div className="pf-mcard-foot">
          <FollowButton stationId={s.id} name={s.name} compact />
          <button type="button" className="pf-mcard-cue" onClick={onPreview}>
            <span>{t("卡片简介", "Quick brief")}</span>
            <Icon name="right" size={13} />
          </button>
        </div>
      )}
    </article>
  );
});

function StationPreviewBrief({ station: s, filters, copied, onClose, onCopy, onCalculate, flash, restocked, claimed }: LiveProps & {
  station: MarketStation; filters: Filters; copied: boolean; claimed?: boolean;
  onClose: () => void; onCopy: () => void; onCalculate: (stationId: string, quoteId: string) => void;
}) {
  const { locale, t } = useI18n();
  const path = `/stations/${encodeURIComponent(s.id)}`;
  const platform = s.platformTags[0];
  const tone = collectionTone(s.collectionStatus);
  const primary = primaryQuote(s, filters);
  const pkgInfo = getStationPackageInfo(s, locale);
  const updatedAt = s.publicUpdatedAt && beijing(s.publicUpdatedAt, locale);

  return (
    <div className="pf-preview-sheet">
      <div className="pf-preview-head">
        <div className="pf-preview-id">
          <StationMark stationId={s.id} name={s.name} platform={platform} iconUrl={s.iconUrl} size={50} />
          <div className="pf-preview-title">
            <div>
              <h2 id="pf-preview-title">{s.name}</h2>
              {s.isPinned && <em className="pf-pinned">{t("推荐", "Featured")}</em>}
            </div>
            <p className="pf-preview-status">
              <StatusGlyph tone={tone} size={18} />
              {[
                s.instantSettlement ? t("随时结算", "Settle anytime") : "",
                s.serviceTypes.length > 0 ? s.serviceTypes.map(type => serviceLabel(type, locale)).join(" / ") : "",
              ].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>
        <div className="pf-preview-head-actions">
          <FollowButton stationId={s.id} name={s.name} compact />
          <button type="button" className="pf-iconbtn" onClick={onClose} aria-label={t("关闭简介", "Close brief")}>
            <Icon name="close" size={16} />
          </button>
        </div>
      </div>

      <div className="pf-preview-section">
        <div className="pf-preview-label">
          <span>{t("公开结算单价", "Published rates")}</span>
          <small>{t("点击报价试算收益", "Tap a rate to estimate")}</small>
        </div>
        <div className="pf-preview-quotes">
          {s.quotes.map(q => {
            const tier = displayTier(q.label || "统一价", locale);
            const unit = displayUnit(q.unitText, locale);
            return (
              <button
                key={q.id}
                type="button"
                className={`pf-preview-quote${flashClass(flash?.rates.get(q.label || "统一价"))}`}
                onClick={() => { onClose(); onCalculate(s.id, q.id); }}
              >
                <span>{tier}{q.priceIncreased && <em className="pf-up"> ↑</em>}</span>
                <b><i>¥</i>{price(q.amount, locale)}<small>/{unit}</small></b>
                {q.note && <small className="pf-preview-qnote">{displayContent(q.note, locale)}</small>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="pf-preview-snap">
        {primary && (
          <div className="pf-preview-snapcard">
            <span className="pf-preview-snaplabel">{t("近 7 日走势", "7-day trend")}</span>
            <TrendChart compact points={s.trends[primary.id] ?? []} unit={displayUnit(primary.unitText, locale)} />
          </div>
        )}
        <div className="pf-preview-snapcard">
          <span className="pf-preview-snaplabel">{t("领号状态", "Seat status")}</span>
          <StockBadge station={s} flash={flash} restocked={restocked} claimed={claimed} />
          {updatedAt && <time className="pf-preview-time" dateTime={s.publicUpdatedAt || undefined}>{t(`${updatedAt} 更新`, `Updated ${updatedAt}`)}</time>}
        </div>
      </div>

      <div className="pf-preview-facts">
        {(pkgInfo.description || pkgInfo.tags.length > 0) && (
          <div className="pf-preview-fact">
            <em>{t("号型与要求", "Plan & requirements")}</em>
            <div>
              {pkgInfo.description && <span>{pkgInfo.description}</span>}
              {pkgInfo.tags.map(tag => <span key={tag} className="pf-preview-tag">{tag}</span>)}
            </div>
          </div>
        )}
        {s.models.length > 0 && (
          <div className="pf-preview-fact">
            <em>{t(`支持模型（${s.models.length}）`, `Models (${s.models.length})`)}</em>
            <div className="pf-preview-chips">
              {s.models.slice(0, 5).map(model => (
                <span key={model.name} className="pf-preview-tag">{model.name}</span>
              ))}
              {s.models.length > 5 && <span className="pf-preview-more">+{s.models.length - 5}</span>}
            </div>
          </div>
        )}
        {s.publicNote && (
          <div className="pf-preview-fact">
            <em>{t("公开备注", "Note")}</em>
            <div><span>{displayContent(s.publicNote, locale)}</span></div>
          </div>
        )}
      </div>

      <div className="pf-preview-actions">
        <div className="pf-preview-subactions">
          <button type="button" className="pf-btn pf-secondary" onClick={onCopy}>
            <Icon name={copied ? "check" : "copy"} size={14} />
            <span>{copied ? t("已复制", "Copied") : t("复制简介", "Copy brief")}</span>
          </button>
          {canClaim(s.stock) && (
            <Link href={`/claim?station=${encodeURIComponent(s.id)}`} className="pf-btn pf-secondary" onClick={onClose}>
              <Icon name="ticket" size={14} />
              <span>{t("自助领号", "Claim seat")}</span>
            </Link>
          )}
          {s.websiteUrl && (
            <a href={s.websiteUrl} target="_blank" rel="noopener noreferrer" className="pf-btn pf-secondary">
              <span>{t("官网", "Site")}</span>
              <Icon name="upRight" size={13} />
            </a>
          )}
        </div>
        <Link href={path} className="pf-btn pf-preview-cta" onClick={onClose}>
          <span>{t("查看完整详情与走势", "Open full details & trend")}</span>
          <Icon name="arrow" size={15} />
        </Link>
      </div>
    </div>
  );
}

function CompareTable({ stations, flashes, restocks, claimed }: { stations: MarketStation[]; flashes: Map<string, RowFlash>; restocks: Map<string, RowFlash>; claimed: ReadonlySet<string> }) {
  const { locale, t } = useI18n();
  const columns = [
    [t("结算价", "Rates"), (s: MarketStation) => s.quotes.map(q => <div key={q.id} className={flashClass(flashes.get(s.id)?.rates.get(q.label || "统一价"))}>{displayTier(q.label || "统一价", locale)} ¥{price(q.amount, locale)}/{displayUnit(q.unitText, locale)}</div>)],
    [t("领号", "Seats"), (s: MarketStation) => <StockBadge station={s} flash={flashes.get(s.id)} restocked={restocks.has(s.id)} claimed={claimed.has(s.id)} />],
    [t("收量", "Intake"), (s: MarketStation) => statusLabel(s.collectionStatus, locale)],
    [t("类型", "Services"), (s: MarketStation) => s.serviceTypes.map(type => serviceLabel(type, locale)).join(t("、", ", "))],
    [t("模型", "Models"), (s: MarketStation) => s.models.map(model => model.name).join(t("、", ", "))],
    [t("要求", "Requirements"), (s: MarketStation) => formatStationPackage(s, locale)],
    [t("备注", "Notes"), (s: MarketStation) => [s.instantSettlement && t("随时结算", "Settle anytime"), s.publicNote && displayContent(s.publicNote, locale)].filter(Boolean).join(" · ") || "—"],
  ] as const;
  return (
    <div className="pf-tablewrap" tabIndex={0} aria-label={t("号台对比表，窄屏可左右滑动", "Platform comparison. Scroll horizontally on narrow screens.")}>
      <table>
        <thead>
          <tr>
            <th>{t("号台", "Platform")}</th>
            {stations.map(s => (
              <th key={s.id}>
                <Link href={`/stations/${s.id}`} className="pf-inline-station">
                  <StationMark stationId={s.id} name={s.name} platform={s.platformTags[0]} iconUrl={s.iconUrl} size={20} />
                  <span>{s.name}</span>
                  <InlineIcon name="upRight" />
                </Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {columns.map(([title, render]) => (
            <tr key={title}>
              <th scope="row">{title}</th>
              {stations.map(s => <td key={s.id}>{render(s)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Catalog({ directory = false, claimedStationIds }: { directory?: boolean; claimedStationIds?: readonly string[] }) {
  const { market: source, refresh, pending, failed, calculate } = useMarket();
  const claimed = useMemo(() => new Set(claimedStationIds ?? []), [claimedStationIds]);
  const schedules = useMarketSchedules();
  const { locale, t } = useI18n();
  // Normalize incomplete responses before passing data to filters, sorting or the poster.
  const market = useMemo(() => ({
    ...source,
    stations: (source.stations ?? []).map(s => ({
      ...s, stock: knownStock(s.stock) ? s.stock : unknownStock, quotes: (s.quotes ?? []).filter(validRate),
    })),
  }), [source]);
  const { stations, settings, rate } = market;
  const missingStock = stations.filter(s => s.stock === unknownStock).length;
  const { changes, dismiss, flashes, restocks } = useBoard(stations);
  const { ids } = useFollows();
  const params = useSearchParams();
  const storageKey = directory ? "pf.catalog.directory.v1" : "pf.catalog.home.v1";
  const initial = useRef(true);
  const [{ filters, sortBy }, setPreferences] = useState(() => readCatalogPreferences(new URLSearchParams(params.toString())));
  const matchCount = filterCount(filters);
  const [more, setMore] = useState(matchCount > 0);
  useEffect(() => {
    const path = window.location.pathname;
    const sync = () => {
      if (window.location.pathname !== path) return;
      const query = new URLSearchParams(window.location.search);
      // Restore only on entry. An empty history entry or a reset must stay empty.
      const restore = initial.current && !hasCatalogParams(query);
      initial.current = false;
      let saved = null;
      if (restore) {
        try { saved = localStorage.getItem(storageKey); } catch { /* Use the URL only. */ }
      }
      const next = readCatalogPreferences(query, saved);
      if (saved && serializeCatalogPreferences(next)) {
        window.history.replaceState(null, "", catalogUrl(window.location.href, next));
        if (filterCount(next.filters)) setMore(true);
      }
      setPreferences(current => current.sortBy === next.sortBy && filtersEqual(current.filters, next.filters) ? current : next);
      if (!restore) savePreferences(storageKey, next);
    };
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [params, storageKey]);
  const [comparing, setComparing] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [posterOpen, setPosterOpen] = useState(false);
  const [greeting, setGreeting] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [fallback, setFallback] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const previewDialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (directory && window.matchMedia("(min-width: 740px)").matches) {
      setMore(true);
    }
  }, [directory]);

  const previewStation = useMemo(
    () => (previewId ? stations.find(s => s.id === previewId) ?? null : null),
    [previewId, stations],
  );

  function openPreview(id: string) {
    setPreviewId(id);
    if (previewDialog.current && !previewDialog.current.open) {
      previewDialog.current.showModal();
    }
  }

  function closePreview() {
    previewDialog.current?.close();
    setPreviewId(null);
  }

  useEffect(() => {
    setGreeting(beijingGreeting(locale));
  }, [locale]);
  const chosen = stations.filter(s => selected.includes(s.id));
  const filtered = useMemo(() => filterStations(stations, filters, ids), [stations, filters, ids]);
  const visible = useMemo(() => sortStations(filtered, sortBy, filters), [filtered, sortBy, filters]);
  const available = stations.filter(s => canClaim(s.stock));
  const totalSeats = available.reduce((sum, s) => sum + s.stock.available, 0);
  const collecting = stations.filter(s => s.collectionStatus === "collecting");
  const followed = stations.filter(s => ids.includes(s.id));
  const tiers = stations.flatMap(s => s.quotes);
  const platformOrder: PlatformGroup[] = ["Gemini", "Claude", "ChatGPT", "OpenAI", "GCP300"];
  const platformChoices = platformOrder
    .filter(platform => stations.some(station => station.platformTags.includes(platform)))
    .map(platform => ({
      platform,
      count: stations.filter(station => station.platformTags.includes(platform)).length,
    }));
  const lastUpdate = [settings.updatedAt, ...stations.flatMap(s => [s.publicUpdatedAt, s.stock.updatedAt])].filter(Boolean).sort().at(-1);
  const updatedAt = lastUpdate && beijing(lastUpdate, locale);
  const bulletin = settings.announcement && displayContent(settings.announcement, locale);
  const searchLabel = t("搜号台名称、别名、模型…", "Search name, alias, model…");
  const models = useMemo(() => stations.flatMap(s => [...s.modelTags, ...s.models.map(m => m.name)]), [stations]);
  const active = Object.values(filters).some(Boolean);
  const allExpanded = visible.length > 0 && visible.every(s => expandedIds.includes(s.id));

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!copiedId) return;
    const timer = window.setTimeout(() => setCopiedId(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedId]);

  // Press "/" anywhere outside inputs to focus search immediately.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      searchInput.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function update(changes: Partial<Filters>, nextSort: SortKey = sortBy) {
    const next = { filters: { ...filters, ...changes }, sortBy: nextSort };
    if (sortBy === nextSort && filtersEqual(filters, next.filters)) return;
    setPreferences(next);
    window.history.replaceState(null, "", catalogUrl(window.location.href, next));
    savePreferences(storageKey, next);
  }

  function reset() {
    update(defaults, "default");
  }

  function toggleExpand(id: string) {
    setExpandedIds(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  }

  function toggleExpandAll() {
    if (allExpanded) setExpandedIds([]);
    else setExpandedIds(visible.map(s => s.id));
  }

  async function copy(rows: MarketStation[], singleId?: string) {
    const latest = await refresh();
    if (!latest) return;
    const wanted = new Set(rows.map(s => s.id));
    const current = latest.stations.filter(s => wanted.has(s.id));
    if (current.length !== wanted.size) return setToast(t("号台已下线，请重新选择后复制", "A platform is no longer listed. Select again before copying."));
    const text = announcement(current, latest.settings, window.location.origin, locale);
    try {
      await navigator.clipboard.writeText(text);
      if (singleId) setCopiedId(singleId);
      setToast(t(`已复制 ${current.length} 个号台的信息`, `Copied details for ${countLabel(current.length, "platform")}`));
    } catch {
      setFallback(text);
      dialog.current?.showModal();
    }
  }

  // Active filter chips for instant visual clarity & 1-click removal
  const activeChips: { key: keyof Filters; label: string }[] = [];
  if (filters.q) activeChips.push({ key: "q", label: `${t("搜索", "Query")}: ${filters.q}` });
  if (filters.tier) activeChips.push({ key: "tier", label: `${t("套餐", "Plan")}: ${displayTier(filters.tier, locale)}` });
  if (filters.group) activeChips.push({ key: "group", label: t("档位分类：", "Tier group: ") + tierCategoryLabel(filters.group as TierCategory, locale) });
  if (filters.type) activeChips.push({ key: "type", label: `${t("业务", "Service")}: ${serviceLabel(filters.type as keyof typeof service, locale)}` });
  if (filters.status) activeChips.push({ key: "status", label: `${t("状态", "Intake")}: ${statusLabel(filters.status as keyof typeof status, locale)}` });
  if (filters.model) activeChips.push({ key: "model", label: `${t("模型", "Model")}: ${displayContent(filters.model, locale)}` });
  if (filters.account) activeChips.push({ key: "account", label: `${t("号型", "Account")}: ${displayContent(filters.account, locale)}` });
  if (filters.unit) activeChips.push({ key: "unit", label: `${t("单位", "Unit")}: ${displayUnit(filters.unit, locale)}` });

  // Compute authentic status.openai.com Heads-Up hero banner state purely from live data.
  const heroTone: "operational" | "warning" | "neutral" = failed
    ? "warning"
    : !stations.length
      ? "neutral"
      : collecting.length > 0
        ? "operational"
        : "warning";

  const heroGlyph: StatusTone = failed
    ? "degraded"
    : !stations.length
      ? "unknown"
      : collecting.length > 0
        ? "operational"
        : "degraded";

  const heroTitle = directory
    ? t("号台大厅", "Platform directory")
    : failed
      ? t("行情同步暂不可用", "Unable to refresh latest rates")
      : !stations.length
        ? t("号台目录整理中", "Platform directory coming soon")
        : collecting.length === stations.length
          ? t("全部号台正常收量", "All platforms operational")
          : collecting.length > 0
            ? t(`${collecting.length} / ${stations.length} 个号台正常收量`, `${collecting.length} of ${stations.length} platforms accepting usage`)
            : t("当前暂无收量中的号台", "No platforms currently accepting usage");

  const heroSummary = directory
    ? t("按模型、号型和套餐筛选公开号台，支持勾选 2–3 个号台横向对比。", "Filter published platforms by model, account type, or plan, and compare 2–3 side by side.")
    : !stations.length
      ? t("管理员发布号台后，这里会实时展示结算报价、七日走势和可领账号。", "Published rates, 7-day price bars, and available seats will appear here.")
      : t(
        `当前公开 ${stations.length} 个号台、${tiers.length} 档报价；${available.length} 个号台开放领号（可领 ${totalSeats} 席）。`,
        `${countLabel(stations.length, "published platform")} · ${countLabel(tiers.length, "rate tier")} · ${totalSeats.toLocaleString(locale)} claimable ${totalSeats === 1 ? "seat" : "seats"} across ${countLabel(available.length, "platform")}.`,
      );

  const tabs = [
    ["", t("全部", "All"), stations.length, "tab-all"],
    ["open", t("有号可领", "Available"), available.length, "tab-open"],
    ["followed", t("已关注", "Following"), followed.length, "tab-followed"],
  ] as const;

  const sortOptions = [
    { value: "default", label: t("默认排序", "Default order") },
    { value: "seats", label: t("余量优先", "Most seats") },
    { value: "rate", label: t("单价高→低", "Highest rate") },
    { value: "updated", label: t("最近更新", "Recently updated") },
  ];

  const collectingRatio = stations.length > 0 ? Math.round((collecting.length / stations.length) * 100) : 0;

  return (
    <div className="pf-catalog" lang={locale}>
      {/* KOUGEI Stepped Architectural Hero Centerpiece */}
      <div className="pf-hero-stage">
        <div className="pf-hero-ledge" aria-hidden="true" />
        <section className="pf-status-card pf-hero-status pf-liquid-surface" data-tone={heroTone} data-tour="hero" aria-label={t("系统行情概览", "Platform status overview")}>
          <div className="pf-status-head pf-hero-head">
            <div className="pf-hero-lead">
              <span className="pf-hero-badge">
                <span className={`pf-dot ${failed ? "pf-stale" : ""}`} aria-hidden="true" />
                <span>
                  {directory
                    ? t("DIRECTORY · 公开号台全景目录", "PUBLISHED PLATFORM DIRECTORY")
                    : greeting
                      ? `${greeting} · ${t("LIVE MARKET · 实时行情中枢", "LIVE MARKET TELEMETRY")}`
                      : t("LIVE MARKET · 实时行情中枢", "LIVE MARKET TELEMETRY")}
                </span>
              </span>
              <h1 className="pf-status-title pf-hero-title">
                <StatusGlyph tone={heroGlyph} size={20} />
                <span>{heroTitle}</span>
              </h1>
              <span className="pf-hero-rule" aria-hidden="true" />
              <p className="pf-hero-summary">
                {heroSummary}
              </p>
            </div>
            <div className="pf-hero-right">
              <div className="pf-heading-actions">
                <button
                  className="pf-btn pf-secondary pf-refresh-btn"
                  disabled={pending}
                  data-spinning={pending ? "true" : "false"}
                  onClick={async () => { if (await refresh()) setToast(t("已获取最新行情", "Rates updated")); }}
                  aria-label={t("刷新行情", "Refresh rates")}
                >
                  <Icon name="refresh" size={14} />
                  <span>{pending ? t("刷新中", "Refreshing") : t("刷新行情", "Refresh")}</span>
                </button>
                <button
                  type="button"
                  className="pf-btn pf-secondary"
                  disabled={!stations.length}
                  onClick={() => setPosterOpen(true)}
                >
                  <Icon name="poster" size={14} />
                  <span>{t("生成海报", "Poster")}</span>
                </button>
                <Link href="/claim" className="pf-btn" data-tour="claim-entry">
                  <Icon name="ticket" size={14} />
                  <span>{t("自助领号", "Claim a seat")}</span>
                  <Icon name="arrow" size={13} />
                </Link>
              </div>
              <span className="pf-hero-time">
                <Icon name="clock" size={13} />
                {lastUpdate ? t(`${updatedAt} 更新 · 北京时间`, `Updated ${updatedAt} · Beijing time`) : t("等待首次发布 · 北京时间", "Awaiting first publish · Beijing time")}
              </span>
            </div>
          </div>
          {stations.length > 0 && !directory && (
            <div className="pf-hero-metrics" aria-label={t("实时关键指标", "Live platform metrics")}>
              <div className="pf-metric">
                <div className="pf-metric-head">
                  <span><em className="pf-metric-kicker">ACCEPTING</em> {t("收量中号台", "Accepting usage")}</span>
                  <em className="pf-metric-ratio">{collectingRatio}%</em>
                </div>
                <strong>{collecting.length} <small>/ {stations.length}</small></strong>
                <div className="pf-metric-track" aria-hidden="true">
                  <span style={{ width: `${collectingRatio}%` }} />
                </div>
              </div>
              {totalSeats > 0 ? (
                <Link href="/claim" className="pf-metric pf-metric-btn" title={t("前往自助领号", "Go to claim a seat")}>
                  <div className="pf-metric-head">
                    <span><em className="pf-metric-kicker">SEATS</em> {t("当前可领账号", "Claimable seats")}</span>
                    <Icon name="arrow" size={13} />
                  </div>
                  <strong data-accent="true">{totalSeats.toLocaleString(locale)} <small>{t(`席 · ${available.length} 台开放`, `across ${available.length}`)}</small></strong>
                </Link>
              ) : (
                <div className="pf-metric">
                  <div className="pf-metric-head">
                    <span><em className="pf-metric-kicker">SEATS</em> {t("当前可领账号", "Claimable seats")}</span>
                  </div>
                  <strong data-accent="false">0 <small>{missingStock ? t("席 · 部分未知", "confirmed") : t("席 · 暂满", "available")}</small></strong>
                </div>
              )}
              <button type="button" className="pf-metric pf-metric-btn" onClick={() => calculate()} title={t("打开收益试算器", "Open earnings calculator")}>
                <div className="pf-metric-head">
                  <span><em className="pf-metric-kicker">FX RATE</em> {t("参考结算汇率", "Ref. exchange rate")}</span>
                  <Icon name="calculator" size={13} />
                </div>
                <strong>¥{rate} <small>/ USDT</small></strong>
              </button>
            </div>
          )}
        </section>
      </div>

      {platformChoices.length > 0 && (
        <section className="pf-group-bar" aria-label={t("号台分组", "Platform groups")}>
          <div className="pf-group-scroll" role="group" aria-label={t("按分组筛选号台", "Filter platforms by group")}>
            <span className="pf-group-label">
              <em>SORT :</em> {t("平台分组", "GROUPS")}
            </span>
            <button
              type="button"
              className="pf-group-pill"
              data-platform="ALL"
              aria-pressed={!filters.platform}
              onClick={() => update({ platform: "" })}
            >
              <span>{t("全部", "ALL")}</span>
              <span className="pf-group-count">{stations.length}</span>
            </button>
            {platformChoices.map(({ platform, count }) => (
              <button
                key={platform}
                type="button"
                className="pf-group-pill"
                data-platform={platform}
                aria-pressed={filters.platform === platform}
                onClick={() => update({ platform: filters.platform === platform ? "" : platform })}
              >
                <span className="pf-group-icon" data-platform={platform} aria-hidden="true">
                  <PlatformIcon platform={platform} size={15} />
                </span>
                <span>{platform}</span>
                <span className="pf-group-count">{count}</span>
              </button>
            ))}
          </div>
          {filters.platform && (
            <div className="pf-group-bar-meta">
              <button type="button" className="pf-textlink" onClick={() => setPosterOpen(true)}>
                <Icon name="poster" size={14} />
                {t(`生成 ${filters.platform} 海报`, `${filters.platform} poster`)}
              </button>
            </div>
          )}
        </section>
      )}

      <SyncWarnings missingStock={missingStock} />
      <VisitPanel changes={changes} dismiss={dismiss} />

      {bulletin && (
        <details className="pf-bulletin">
          <summary>
            <SiteIcon iconKey="info" size={15} className="pf-icon">
              <span className="pf-bulletin-bar" aria-hidden="true" />
            </SiteIcon>
            <strong>{t("平台公告", "Site notice")}</strong>
            <span className="pf-bulletin-preview">{bulletin.split("\n")[0]}</span>
            <Icon name="chevronDown" size={15} />
          </summary>
          <p>{bulletin}</p>
        </details>
      )}

      {schedules.length > 0 && (
        <section className="pf-box pf-schedule-preview">
          <h2 className="pf-schedule-title"><Icon name="calendar" size={15} />{t("价格预告", "Upcoming rates")}</h2>
          <SchedulePreview items={schedules} locale={locale} />
        </section>
      )}

      <div className={`pf-dashboard ${directory ? "pf-wide" : ""}`}>
        <div className="pf-column">
          <section className="pf-box pf-book" aria-labelledby="quote-title">
            <div className="pf-book-head">
              <div>
                <span className="pf-section-kicker">RATE BOOK</span>
                <h2 id="quote-title">{t("号台行情与状态", "Platform status & rates")}</h2>
                <span>{t(`${stations.length} 个号台 · ${tiers.length} 档报价`, `${countLabel(stations.length, "platform")} · ${countLabel(tiers.length, "rate")}`)}</span>
              </div>
              <div className="pf-book-head-actions">
                {!directory && visible.length > 0 && (
                  <button type="button" className="pf-textlink pf-expand-all-btn" onClick={toggleExpandAll}>
                    {allExpanded ? t("全部收起", "Collapse all") : t("全部展开", "Expand all")}
                  </button>
                )}
                {stations.length > 0 && (
                  <button type="button" className="pf-textlink" onClick={() => setPosterOpen(true)}>
                    <Icon name="poster" size={15} />
                    {t("生成海报", "Poster")}
                  </button>
                )}
                <button className="pf-textlink" onClick={() => { setSelected([]); setComparing(!comparing); }} disabled={stations.length < 2}>
                  <Icon name="compare" size={15} />
                  {comparing ? t("取消对比", "Cancel") : t("号台对比", "Compare")}
                </button>
              </div>
            </div>

            <div className="pf-toolbar" data-tour="catalog-controls">
              <div className="pf-tabs" role="group" aria-label={t("显示范围", "Show platforms")}>
                {tabs.map(([value, text, count, iconKey]) => (
                  <button key={value} aria-pressed={filters.view === value} onClick={() => update({ view: value })}>
                    <SiteIcon iconKey={iconKey} size={14} className="pf-tab-icon" />
                    {text} <span>{count}</span>
                  </button>
                ))}
              </div>
              <div className="pf-searchwrap">
                <label className="pf-search">
                  <Icon name="search" size={15} />
                  <input
                    ref={searchInput}
                    type="search"
                    value={filters.q}
                    onChange={e => update({ q: e.target.value })}
                    placeholder={searchLabel}
                    aria-label={searchLabel}
                  />
                  {filters.q ? (
                    <button
                      type="button"
                      className="pf-search-clear"
                      aria-label={t("清空搜索", "Clear search")}
                      onClick={() => { update({ q: "" }); searchInput.current?.focus(); }}
                    >
                      <Icon name="close" size={13} />
                    </button>
                  ) : (
                    <kbd className="pf-kbd" aria-hidden="true">/</kbd>
                  )}
                </label>
                <div className="pf-sort-wrap">
                  <SelectDropdown
                    ariaLabel={t("排序方式", "Sort order")}
                    value={sortBy}
                    options={sortOptions}
                    onChange={next => update({}, next as SortKey)}
                    compact
                  />
                </div>
                <button className="pf-filterbtn" aria-expanded={more} aria-label={t("更多筛选", "More filters")} onClick={() => setMore(!more)}>
                  <Icon name="filter" size={14} />
                  {matchCount ? t(`筛选 (${matchCount})`, `Filters (${matchCount})`) : t("筛选", "Filters")}
                </button>
              </div>
            </div>

            <div className="pf-filters-wrap" data-open={more ? "true" : "false"} aria-hidden={!more} inert={!more}>
              <div className="pf-filters-clip">
                <div className="pf-filters">
                  <FilterSelect label={t("套餐", "Plans")} choices={tiers.map(q => q.label || "统一价")} format={label => displayTier(label, locale)} value={filters.tier} onChange={tier => update({ tier })} />
                  <FilterSelect label={t("档位分类", "Tier groups")} choices={TIER_CATEGORIES} format={value => tierCategoryLabel(value as TierCategory, locale)} value={filters.group} onChange={group => update({ group })} />
                  <FilterSelect label={t("业务", "Services")} choices={localizedChoices(service, type => serviceLabel(type, locale))} value={filters.type} onChange={type => update({ type })} />
                  <FilterSelect label={t("收量状态", "Intake statuses")} choices={localizedChoices(status, state => statusLabel(state, locale))} value={filters.status} onChange={state => update({ status: state })} />
                  <FilterSelect label={t("模型", "Models")} choices={models} value={filters.model} onChange={model => update({ model })} />
                  <FilterSelect label={t("号型", "Account types")} choices={stations.flatMap(s => s.accountTags)} value={filters.account} onChange={account => update({ account })} />
                  <FilterSelect label={t("单位", "Units")} choices={tiers.map(q => q.unitText)} format={unit => displayUnit(unit, locale)} value={filters.unit} onChange={unit => update({ unit })} />
                  <button className="pf-textlink" disabled={!active && sortBy === "default"} onClick={reset}>
                    {t("清空筛选", "Clear filters")}
                  </button>
                </div>
              </div>
            </div>

            {(activeChips.length > 0 || sortBy !== "default") && (
              <div className="pf-active-chips" aria-label={t("当前已选条件", "Active filters")}>
                {activeChips.map(chip => (
                  <button key={chip.key} type="button" className="pf-chip" onClick={() => update({ [chip.key]: "" })}>
                    <span>{chip.label}</span>
                    <Icon name="close" size={12} />
                  </button>
                ))}
                {sortBy !== "default" && (
                  <button type="button" className="pf-chip" onClick={() => update({}, "default")}>
                    <span>{t("排序", "Sort")}: {sortOptions.find(o => o.value === sortBy)?.label}</span>
                    <Icon name="close" size={12} />
                  </button>
                )}
                <button type="button" className="pf-chip-reset" onClick={reset}>
                  {t("重置全部", "Reset all")}
                </button>
              </div>
            )}

            {comparing && (
              <div className="pf-comparebar">
                <span>{t(`选择 2–3 个号台 · 已选 ${chosen.length}`, `Select 2–3 platforms · ${chosen.length} selected`)}</span>
                <button className="pf-textlink" disabled={!chosen.length || pending} onClick={() => void copy(chosen)}>{t("复制所选", "Copy selection")}</button>
                <button className="pf-btn" disabled={chosen.length < 2} onClick={() => dialog.current?.showModal()}>{t("查看对比", "View comparison")}</button>
              </div>
            )}

            {visible.length > 0 ? (
              <>
                <div className="pf-mobile-cards" aria-label={t("号台简介列表", "Platform summary cards")}>
                  {visible.map(s => (
                    <MobileStationCard
                      key={s.id}
                      station={s}
                      flash={flashes.get(s.id)}
                      restocked={restocks.has(s.id)}
                      filters={filters}
                      comparing={comparing}
                      checked={comparing && selected.includes(s.id)}
                      disabled={chosen.length >= 3 && !selected.includes(s.id)}
                      onPreview={() => openPreview(s.id)}
                      toggle={() => setSelected(selected.includes(s.id) ? selected.filter(id => id !== s.id) : [...selected, s.id])}
                      claimed={claimed.has(s.id)}
                    />
                  ))}
                </div>
                <div className="pf-desktop-rows">
                  <div className="pf-row pf-row-head" aria-hidden="true">
                    <span>{t("号台与状态", "Platform & status")}</span>
                    <span>{t("结算单价（元）", "Unit rate (CNY)")}</span>
                    <span>{t("近 7 日走势", "7-day activity")}</span>
                    <span>{t("领号状态", "Seats")}</span>
                    <span>{t("操作", "Actions")}</span>
                  </div>
                  {visible.map(s => (
                    <StationRow
                      key={s.id}
                      station={s}
                      flash={flashes.get(s.id)}
                      restocked={restocks.has(s.id)}
                      filters={filters}
                      comparing={comparing}
                      checked={comparing && selected.includes(s.id)}
                      disabled={chosen.length >= 3 && !selected.includes(s.id)}
                      expanded={expandedIds.includes(s.id)}
                      copied={copiedId === s.id}
                      claimed={claimed.has(s.id)}
                      onExpand={() => toggleExpand(s.id)}
                      toggle={() => setSelected(selected.includes(s.id) ? selected.filter(id => id !== s.id) : [...selected, s.id])}
                      copy={() => void copy([s], s.id)}
                    />
                  ))}
                </div>
              </>
            ) : (
              <div className="pf-empty">
                <span><Icon name={filters.view === "followed" ? "star" : active ? "search" : "home"} size={24} /></span>
                <h3>{!stations.length ? t("号台信息整理中", "Platform listings are coming soon") : filters.view === "followed" && !followed.length ? t("还没有关注的号台", "You’re not following any platforms yet") : t("没有符合条件的号台", "No matching platforms")}</h3>
                <p>{!stations.length ? t("报价发布后，这里会显示可领数量和七日价格走势。", "Once rates are published, you’ll see available seats and 7-day price trends here.") : filters.view === "followed" && !followed.length ? t("点击号台名称旁的星标，把常看的报价放到这里。", "Click the star next to a platform’s name to see its rates here.") : t("试试其他关键词，或清除筛选条件。", "Try a different search or clear your filters.")}</p>
                {active ? (
                  <button className="pf-btn pf-secondary" onClick={reset}>{t("重置全部条件", "Reset all filters")}</button>
                ) : (
                  <Link className="pf-textlink" href="/partner">{t("了解合作方式", "Learn about partnerships")} <Icon name="arrow" size={15} /></Link>
                )}
              </div>
            )}

            <div className="pf-book-footer">
              <span aria-live="polite">
                {active ? t(`已匹配 ${visible.length} 个号台`, `${countLabel(visible.length, "platform")} found`) : t("每 30 秒自动刷新", "Auto-refreshes every 30s")} · {t("点击报价试算 · 按 / 快速搜索", "Click rate to estimate · Press / to search")}
              </span>
              {visible.length > 0 && <button className="pf-textlink" onClick={() => void copy(visible)} disabled={pending}>{t("复制列表", "Copy list")}</button>}
              <Link href={directory ? "/updates?kind=price" : "/platforms"} className="pf-textlink">
                {directory ? t("调价记录", "Rate history") : t("号台大厅", "All platforms")} <Icon name="arrow" size={14} />
              </Link>
            </div>
          </section>

          <div className="pf-history-cta">
            <Link href="/updates" className="pf-btn pf-secondary">
              <Icon name="calendar" size={15} />
              {t("查看历史动态与调价记录", "View history")}
            </Link>
          </div>

          <Questions />
        </div>
        <CatalogAside />
      </div>

      {toast && <div role="status" className="pf-toast">{toast}</div>}
      <dialog
        ref={previewDialog}
        className="pf-dialog pf-preview-dialog"
        onClose={() => setPreviewId(null)}
        onClick={e => { if (e.target === e.currentTarget) closePreview(); }}
        aria-labelledby="pf-preview-title"
      >
        {previewStation && (
          <StationPreviewBrief
            station={previewStation}
            flash={flashes.get(previewStation.id)}
            restocked={restocks.has(previewStation.id)}
            claimed={claimed.has(previewStation.id)}
            filters={filters}
            copied={copiedId === previewStation.id}
            onClose={closePreview}
            onCopy={() => void copy([previewStation], previewStation.id)}
            onCalculate={calculate}
          />
        )}
      </dialog>
      {posterOpen && (
        <MarketPosterModal
          open={posterOpen}
          onClose={() => setPosterOpen(false)}
          market={market}
          initialGroup={filters.platform}
        />
      )}
      <dialog ref={dialog} className="pf-dialog" onClose={() => setFallback("")} aria-labelledby="pf-dialog-title">
        <div className="pf-compare-panel">
          <button className="pf-iconbtn pf-close" onClick={() => dialog.current?.close()} aria-label={t("关闭", "Close")}>
            <Icon name="close" size={16} />
          </button>
          <h2 id="pf-dialog-title">{fallback ? t("手动复制信息", "Copy details manually") : t("号台对比", "Platform comparison")}</h2>
          {fallback ? (
            <textarea aria-label={t("复制内容", "Text to copy")} rows={12} value={fallback} onFocus={e => e.currentTarget.select()} readOnly />
          ) : (
            <CompareTable stations={chosen} flashes={flashes} restocks={restocks} claimed={claimed} />
          )}
        </div>
      </dialog>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { announcement, beijing, canClaim, defaults, filterStations, price, service, serviceLabel, status, statusLabel, stockLabel, type Filters } from "@/lib/catalog";
import { catalogUrl, hasCatalogParams, primaryQuote, readCatalogPreferences, serializeCatalogPreferences, sortStations, type CatalogPreferences, type SortKey } from "@/lib/catalog-preferences";
import { displayContent, displayTier, displayUnit, TIER_CATEGORIES, tierCategoryLabel, type TierCategory } from "@/lib/i18n";
import { useI18n } from "@/components/i18n";
import { SiteIcon } from "@/components/icon-provider";
import { showFeedback } from "@/components/feedback-popup";
import type { MarketStation } from "@/lib/portal-types";
import { BOARD_KEY, boardFlashes, boardSnapshot, knownStock, parseBoardSnapshot, validRate, visitChanges, type BoardSnapshot, type RowFlash, type VisitChange } from "@/lib/visit-changes";
import { formatStationPackage, getStationPackageInfo } from "@/lib/station-package";
import { mergePlatformGroupOrder } from "@/lib/platform-groups-core";
import { GLOBAL_SEARCH_EVENT, useMarket, useMarketSchedules } from "./portal-frame";
import { Icon, InlineIcon, StatusGlyph, type StatusTone } from "./portal-icons";
import { PlatformIcon } from "./platform-icon";
import { StationMark } from "./station-mark";
import { FollowButton, useFollows } from "./follows";
import { TrendChart } from "./market-tools";
import { MarketPosterModal, beijingDateParts } from "./market-poster";
import { CatalogAside, Questions } from "./catalog-aside";
import { MemberSummary, type MemberSummaryData } from "./member-summary";
import { SchedulePreview } from "./schedule-preview";
import { SelectDropdown } from "./select-dropdown";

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
  return Object.entries(filters).filter(([key, value]) => value && key !== "q" && key !== "view" && key !== "platform").length;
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

function DonutRing({ ratio }: { ratio: number }) {
  const r = 19.5;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, ratio));
  const offset = c - (clamped / 100) * c;
  return (
    <svg className="pf-donut" width="50" height="50" viewBox="0 0 50 50" aria-hidden="true">
      <circle cx="25" cy="25" r={r} fill="none" stroke="var(--sp-operational-soft)" strokeWidth="5.2" />
      <circle
        cx="25"
        cy="25"
        r={r}
        fill="none"
        stroke="var(--sp-operational)"
        strokeWidth="5.2"
        strokeLinecap="round"
        strokeDasharray={c.toFixed(2)}
        strokeDashoffset={offset.toFixed(2)}
        transform="rotate(-90 25 25)"
      />
    </svg>
  );
}

function FxSparkline() {
  return (
    <svg className="pf-fx-spark" width="68" height="28" viewBox="0 0 68 28" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="pf-fx-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--sp-operational)" stopOpacity="0.22" />
          <stop offset="100%" stopColor="var(--sp-operational)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path
        d="M2 18 C 14 17.5, 20 14, 32 14.5 C 44 15, 52 10.5, 66 9.5 L 66 27 L 2 27 Z"
        fill="url(#pf-fx-grad)"
      />
      <path
        d="M2 18 C 14 17.5, 20 14, 32 14.5 C 44 15, 52 10.5, 66 9.5"
        stroke="var(--sp-operational)"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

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
  const primary = primaryQuote(s, filters) ?? s.quotes[0];
  const secondaryQuotes = useMemo(
    () => (primary ? s.quotes.filter(q => q.id !== primary.id) : []),
    [s.quotes, primary],
  );
  const tierQuote = secondaryQuotes[0];
  const extraTiers = secondaryQuotes.length > 1 ? secondaryQuotes.length - 1 : 0;

  const path = `/stations/${encodeURIComponent(s.id)}`;
  const platform = s.platformTags[0];
  const updatedAt = s.publicUpdatedAt && beijing(s.publicUpdatedAt, locale);
  const tone = collectionTone(s.collectionStatus);
  const pkg = formatStationPackage(s, locale);
  const open = canClaim(s.stock);
  const showDrawer = expanded;

  const serviceChip = s.serviceTypes.length > 0
    ? s.serviceTypes.map(type => serviceLabel(type, locale)).join(" / ")
    : platform || "";
  const modelList = s.modelTags.length > 0
    ? s.modelTags.map(tag => displayContent(tag, locale))
    : s.models.map(m => displayContent(m.name, locale));
  const accountList = s.accountTags.map(tag => displayContent(tag, locale));

  return (
    <article className={`pf-row ${checked ? "pf-selected" : ""}${flashClass(flash?.row)}`} data-expanded={showDrawer ? "true" : "false"}>
      {/* 1. 号台名称 */}
      <div className="pf-station">
        {comparing && (
          <label className="pf-check">
            <input type="checkbox" disabled={disabled} checked={checked} onChange={toggle} aria-label={t(`对比${s.name}`, `Compare ${s.name}`)} />
          </label>
        )}
        <StationMark stationId={s.id} name={s.name} platform={platform} iconUrl={s.iconUrl} size={32} />
        <div className="pf-station-main">
          <div className="pf-station-top">
            <Link href={path} className="pf-station-link">
              <strong>{s.name}</strong>
            </Link>
            {s.isPinned && <em className="pf-pinned">{t("推荐", "Featured")}</em>}
            {!comparing && (
              <span className="pf-station-follow">
                <FollowButton stationId={s.id} name={s.name} compact />
              </span>
            )}
          </div>
        </div>
      </div>

      {/* 2. 基础单价 */}
      <div className="pf-col-base">
        {primary ? (
          <button
            type="button"
            className={`pf-quote-btn${flashClass(flash?.rates.get(primary.label || "统一价"))}`}
            title={t("点击按此报价试算收益", "Click to estimate earnings at this rate")}
            aria-label={t(`${s.name} ${displayTier(primary.label || "统一价", locale)} ${primary.amount} 元每${displayUnit(primary.unitText, locale)}，收益试算`, `${s.name}, ${price(primary.amount, locale)} CNY, Earnings calculator`)}
            onClick={() => calculate(s.id, primary.id)}
          >
            <span className="pf-quote-num">
              <b>¥{price(primary.amount, locale)}</b>
              <small>/ {displayUnit(primary.unitText, locale)}</small>
              {primary.priceIncreased && <em className="pf-up" title={t("价格上涨", "Price increased")}> ↑</em>}
            </span>
          </button>
        ) : (
          <span className="pf-quote-empty">—</span>
        )}
      </div>

      {/* 3. 保量单价 / 档位报价 */}
      <div className="pf-col-tier">
        {tierQuote ? (
          <button
            type="button"
            className={`pf-quote-btn${flashClass(flash?.rates.get(tierQuote.label || "统一价"))}`}
            title={t("点击按此档位试算收益", "Click to estimate earnings at this tier")}
            onClick={() => calculate(s.id, tierQuote.id)}
          >
            <span className="pf-tier-kicker">
              {displayTier(tierQuote.label || "档位价", locale)}
              {extraTiers > 0 && <i> +{extraTiers}</i>}
            </span>
            <span className="pf-quote-num">
              <b>¥{price(tierQuote.amount, locale)}</b>
              <small>/ {displayUnit(tierQuote.unitText, locale)}</small>
              {tierQuote.priceIncreased && <em className="pf-up"> ↑</em>}
            </span>
          </button>
        ) : primary ? (
          <button
            type="button"
            className="pf-quote-btn"
            onClick={() => calculate(s.id, primary.id)}
          >
            <span className="pf-tier-kicker">
              {displayTier(primary.label || (s.instantSettlement ? "实时保量" : "统一单价"), locale)}
            </span>
            <span className="pf-quote-num">
              <b>¥{price(primary.amount, locale)}</b>
              <small>/ {displayUnit(primary.unitText, locale)}</small>
            </span>
          </button>
        ) : (
          <span className="pf-quote-empty">—</span>
        )}
      </div>

      {/* 4. 7天价格走势 */}
      <div className="pf-col-trend">
        {primary ? (
          <Link href={path} className="pf-trend" title={`${displayTier(primary.label || "统一价", locale)} · ${t("查看七日走势", "View 7-day trend")}`}>
            <TrendChart compact points={s.trends[primary.id] ?? []} unit={displayUnit(primary.unitText, locale)} />
          </Link>
        ) : (
          <span className="pf-quote-empty">—</span>
        )}
      </div>

      {/* 5. 支持模型 / 标签 */}
      <div className="pf-col-tags">
        {serviceChip && <span className="pf-tag-pill pf-tag-indigo">{serviceChip}</span>}
        {modelList.length > 0 && (
          <div className="pf-tag-group">
            {modelList.map(model => (
              <button key={model} type="button" className="pf-tag-pill pf-tag-btn" onClick={onExpand} title={t("展开号台详细说明", "Toggle platform details")}>
                {model}
              </button>
            ))}
          </div>
        )}
        {(accountList.length > 0 || s.instantSettlement) && (
          <div className="pf-tag-group">
            {accountList.map(tag => (
              <span key={tag} className="pf-tag-pill pf-tag-emerald">{tag}</span>
            ))}
            {s.instantSettlement && (
              <span className="pf-tag-pill pf-tag-emerald">{t("随时结算", "Settle anytime")}</span>
            )}
          </div>
        )}
      </div>

      {/* 6. 状态 */}
      <div className="pf-col-status">
        <span className="pf-intake-pill" data-tone={tone}>
          <span className="pf-intake-dot" aria-hidden="true" />
          <span>{s.collectionStatus === "collecting" ? t("正常收量", "Operational") : statusLabel(s.collectionStatus, locale)}</span>
        </span>
        <div className="pf-row-actions">
          <button
            type="button"
            className="pf-iconbtn"
            aria-expanded={expanded}
            aria-label={t(`展开${s.name}详情`, `Toggle ${s.name} details`)}
            title={t("展开详情", "Toggle details")}
            onClick={onExpand}
          >
            <Icon name="chevronDown" size={14} />
          </button>
          <button
            type="button"
            className="pf-iconbtn"
            data-copied={copied ? "true" : "false"}
            aria-label={copied ? t(`已复制${s.name}信息`, `Copied details for ${s.name}`) : t(`复制${s.name}信息`, `Copy details for ${s.name}`)}
            title={copied ? t("已复制", "Copied") : t("复制信息", "Copy details")}
            onClick={copy}
          >
            <Icon name={copied ? "check" : "copy"} size={14} />
          </button>
          <Link className="pf-iconbtn" aria-label={t(`查看${s.name}详情`, `View details for ${s.name}`)} href={path}>
            <Icon name="right" size={14} />
          </Link>
        </div>
      </div>

      {/* 7. 可领名额 */}
      <div className="pf-col-seats">
        {claimed ? (
          <Link href="/me?tab=seats" className="pf-seat-sublink" data-claimed="true">
            {t("已领取 · 查看账号", "Claimed · Account")}
          </Link>
        ) : open ? (
          <Link href={`/claim?station=${encodeURIComponent(s.id)}`} className={`pf-seat-sublink${flashClass(flash?.stock)}`} data-open="true">
            {stockLabel(s.stock, locale)}
          </Link>
        ) : (
          <span className="pf-seat-subtext">{knownStock(s.stock) ? stockLabel(s.stock, locale) : "—"}</span>
        )}
        {open && restocked && <small className="pf-restocked">{t("刚刚补货", "Restocked")}</small>}
      </div>

      {/* Expandable Full Details & Multi-Quote Drawer */}
      <div className="pf-metadata-wrap" data-open={showDrawer ? "true" : "false"} aria-hidden={!showDrawer} inert={!showDrawer}>
        <div className="pf-metadata-clip">
          <div className="pf-metadata">
            {s.quotes.length > 2 && (
              <div className="pf-drawer-quotes">
                {s.quotes.map(q => (
                  <button key={q.id} type="button" className="pf-drawer-quote" onClick={() => calculate(s.id, q.id)}>
                    <span>{displayTier(q.label || "统一价", locale)}</span>
                    <strong>¥{price(q.amount, locale)}<small>/{displayUnit(q.unitText, locale)}</small></strong>
                  </button>
                ))}
              </div>
            )}
            <div className="pf-meta-grid">
              {s.serviceTypes.length > 0 && <span><em>{t("业务", "Services")}</em>{s.serviceTypes.map(type => serviceLabel(type, locale)).join(" / ")}</span>}
              {s.modelTags.length > 0 && <span><em>{t("模型", "Models")}</em>{s.modelTags.join(t("、", ", "))}</span>}
              {pkg && <span><em>{t("要求", "Plan")}</em>{pkg}</span>}
              {knownStock(s.stock) && <span><em>{t("库存", "Seats")}</em>{stockLabel(s.stock, locale)}</span>}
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
  const primary = primaryQuote(s, filters) ?? s.quotes[0];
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
              <StationMark stationId={s.id} name={s.name} platform={platform} iconUrl={s.iconUrl} size={42} />
            )}
            <div className="pf-mcard-titlewrap">
              <div className="pf-mcard-name">
                <strong>{s.name}</strong>
                {s.isPinned && <em className="pf-pinned">{t("推荐", "Featured")}</em>}
              </div>
              <small className="pf-mcard-sub">
                <span className="pf-intake-pill pf-intake-pill-sm" data-tone={tone}>
                  <span className="pf-intake-dot" aria-hidden="true" />
                  {statusLabel(s.collectionStatus, locale)}
                </span>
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
  const primary = primaryQuote(s, filters) ?? s.quotes[0];
  const pkgInfo = getStationPackageInfo(s, locale);
  const updatedAt = s.publicUpdatedAt && beijing(s.publicUpdatedAt, locale);

  return (
    <div className="pf-preview-sheet">
      <div className="pf-preview-head">
        <div className="pf-preview-id">
          <StationMark stationId={s.id} name={s.name} platform={platform} iconUrl={s.iconUrl} size={48} />
          <div className="pf-preview-title">
            <div>
              <h2 id="pf-preview-title">{s.name}</h2>
              {s.isPinned && <em className="pf-pinned">{t("推荐", "Featured")}</em>}
            </div>
            <p className="pf-preview-status">
              <StatusGlyph tone={tone} size={16} />
              {[
                statusLabel(s.collectionStatus, locale),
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

export default function Catalog({ directory = false, claimedStationIds, memberSummary = null }: {
  directory?: boolean;
  claimedStationIds?: readonly string[];
  memberSummary?: MemberSummaryData | null;
}) {
  const { market: source, refresh, pending, failed, calculate } = useMarket();
  const claimed = useMemo(() => new Set(claimedStationIds ?? []), [claimedStationIds]);
  const schedules = useMarketSchedules();
  const { locale, t } = useI18n();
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
  const [more, setMore] = useState(() => directory || matchCount > 0 || Boolean(filters.q));

  useEffect(() => {
    const path = window.location.pathname;
    const sync = () => {
      if (window.location.pathname !== path) return;
      const query = new URLSearchParams(window.location.search);
      const restore = initial.current && !hasCatalogParams(query);
      initial.current = false;
      let saved = null;
      if (restore) {
        try { saved = localStorage.getItem(storageKey); } catch { /* Use the URL only. */ }
      }
      const next = readCatalogPreferences(query, saved);
      if (saved && serializeCatalogPreferences(next)) {
        window.history.replaceState(null, "", catalogUrl(window.location.href, next));
        if (filterCount(next.filters) || next.filters.q) setMore(true);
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
  const [todayDot, setTodayDot] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [fallback, setFallback] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const previewDialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTodayDot(beijingDateParts().dotDate);
  }, []);

  useEffect(() => {
    if (directory && window.matchMedia("(min-width: 740px)").matches) {
      setMore(true);
    }
  }, [directory]);

  const update = useCallback((changes: Partial<Filters>, nextSort?: SortKey) => {
    setPreferences(current => {
      const resolvedSort = nextSort ?? current.sortBy;
      const next = { filters: { ...current.filters, ...changes }, sortBy: resolvedSort };
      if (current.sortBy === resolvedSort && filtersEqual(current.filters, next.filters)) return current;
      window.history.replaceState(null, "", catalogUrl(window.location.href, next));
      savePreferences(storageKey, next);
      return next;
    });
  }, [storageKey]);

  // Listen to live searches typed into the top header search input.
  useEffect(() => {
    const onGlobalSearch = (event: Event) => {
      const q = String((event as CustomEvent<string>).detail ?? "");
      update({ q });
    };
    window.addEventListener(GLOBAL_SEARCH_EVENT, onGlobalSearch);
    return () => window.removeEventListener(GLOBAL_SEARCH_EVENT, onGlobalSearch);
  }, [update]);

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

  const chosen = stations.filter(s => selected.includes(s.id));
  const filtered = useMemo(() => filterStations(stations, filters, ids), [stations, filters, ids]);
  const visible = useMemo(() => sortStations(filtered, sortBy, filters), [filtered, sortBy, filters]);
  const available = stations.filter(s => canClaim(s.stock));
  const totalSeats = available.reduce((sum, s) => sum + s.stock.available, 0);
  const collecting = stations.filter(s => s.collectionStatus === "collecting");
  const followed = stations.filter(s => ids.includes(s.id));
  const tiers = stations.flatMap(s => s.quotes);
  const platformOrder = mergePlatformGroupOrder(
    market.platformGroups,
    stations.flatMap(station => station.platformTags),
  );
  const platformChoices = platformOrder
    .filter(platform => stations.some(station => station.platformTags.includes(platform)))
    .map(platform => ({
      platform,
      count: stations.filter(station => station.platformTags.includes(platform)).length,
    }));
  const lastUpdate = [settings.updatedAt, ...stations.flatMap(s => [s.publicUpdatedAt, s.stock.updatedAt])].filter(Boolean).sort().at(-1);
  const updatedAt = lastUpdate && beijing(lastUpdate, locale);
  const bulletins = settings.announcement
    ? displayContent(settings.announcement, locale).split("\n").map(line => line.trim()).filter(Boolean)
    : [];
  const searchLabel = t("搜号台名称、别名、模型…", "Search name, alias, model…");
  const models = useMemo(() => stations.flatMap(s => [...s.modelTags, ...s.models.map(m => m.name)]), [stations]);
  const active = Object.values(filters).some(Boolean);
  const allExpanded = visible.length > 0 && visible.every(s => expandedIds.includes(s.id));

  useEffect(() => {
    if (!toast) return;
    showFeedback({
      tone: /失败|无法|未能|上限|最多|错误/.test(toast) ? "warning" : "success",
      message: toast,
    });
    setToast("");
  }, [toast]);

  useEffect(() => {
    if (!copiedId) return;
    const timer = window.setTimeout(() => setCopiedId(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedId]);

  // Press "/" anywhere outside inputs to open & focus search immediately.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      setMore(true);
      window.setTimeout(() => searchInput.current?.focus(), 20);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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

  const activeChips: { key: keyof Filters; label: string }[] = [];
  if (filters.q) activeChips.push({ key: "q", label: `${t("搜索", "Query")}: ${filters.q}` });
  if (filters.platform) activeChips.push({ key: "platform", label: `${t("分组", "Group")}: ${filters.platform}` });
  if (filters.tier) activeChips.push({ key: "tier", label: `${t("套餐", "Plan")}: ${displayTier(filters.tier, locale)}` });
  if (filters.group) activeChips.push({ key: "group", label: t("档位分类：", "Tier group: ") + tierCategoryLabel(filters.group as TierCategory, locale) });
  if (filters.type) activeChips.push({ key: "type", label: `${t("业务", "Service")}: ${serviceLabel(filters.type as keyof typeof service, locale)}` });
  if (filters.status) activeChips.push({ key: "status", label: `${t("状态", "Intake")}: ${statusLabel(filters.status as keyof typeof status, locale)}` });
  if (filters.model) activeChips.push({ key: "model", label: `${t("模型", "Model")}: ${displayContent(filters.model, locale)}` });
  if (filters.account) activeChips.push({ key: "account", label: `${t("号型", "Account")}: ${displayContent(filters.account, locale)}` });
  if (filters.unit) activeChips.push({ key: "unit", label: `${t("单位", "Unit")}: ${displayUnit(filters.unit, locale)}` });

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

  const heroDotDate = useMemo(() => {
    if (!lastUpdate) return todayDot;
    const parsed = Date.parse(lastUpdate);
    return Number.isFinite(parsed) ? beijingDateParts(new Date(parsed)).dotDate : todayDot;
  }, [lastUpdate, todayDot]);

  const heroSub = directory
    ? t("按模型、号型和套餐筛选公开号台，支持勾选 2–3 个号台横向对比", "Filter published platforms by model, account type, or plan, and compare 2–3 side by side")
    : `${heroDotDate ? `${heroDotDate} ` : ""}${t("实时监测 · 自动刷新中", "Live monitoring · Auto-refreshing")}`;

  const sortOptions = [
    { value: "default", label: t("默认排序", "Default order") },
    { value: "seats", label: t("余量优先", "Most seats") },
    { value: "rate", label: t("单价高→低", "Highest rate") },
    { value: "updated", label: t("最近更新", "Recently updated") },
  ];

  const collectingRatio = stations.length > 0 ? Math.round((collecting.length / stations.length) * 100) : 0;

  return (
    <div className="pf-catalog" lang={locale}>
      {/* Open-Canvas Hero Header */}
      <header className="pf-hero-header" data-tour="hero" aria-label={t("系统行情概览", "Platform status overview")}>
        <div className="pf-hero-lead">
          <span className="pf-hero-pill" data-tone={failed ? "warning" : "operational"}>
            <span className={`pf-dot ${failed ? "pf-stale" : ""}`} aria-hidden="true" />
            <span>
              {directory
                ? t("DIRECTORY · 公开号台全景目录", "PUBLISHED PLATFORM DIRECTORY")
                : t("LIVE MARKET · 实时行情中枢", "LIVE MARKET TELEMETRY")}
            </span>
          </span>
          <h1 className="pf-hero-title">{heroTitle}</h1>
          <p className="pf-hero-sub">
            <span>{heroSub}</span>
          </p>
        </div>

        <div className="pf-heading-actions">
          <button
            type="button"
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
            <Icon name="plus" size={15} />
            <span>{t("自助领号", "Claim a seat")}</span>
          </Link>
        </div>
      </header>

      {/* Main Asymmetric 2-Column Bento Dashboard */}
      <div className={`pf-dashboard ${directory ? "pf-wide" : ""}`}>
        <div className="pf-column">
          {/* 3-Card KPI Metric Strip (Top-aligned with Right Sidebar Calculator) */}
          {!directory && (
            <section className="pf-kpi-grid" aria-label={t("实时关键指标", "Live platform metrics")}>
              <div className="pf-kpi-card">
                <div className="pf-kpi-top">
                  <span className="pf-kpi-title">
                    {t(`收量中号台 ${collectingRatio}% (${collecting.length}/${stations.length})`, `Accepting usage ${collectingRatio}% (${collecting.length}/${stations.length})`)}
                  </span>
                  <span className="pf-kpi-halo" aria-hidden="true"><span /></span>
                </div>
                <div className="pf-kpi-body">
                  <div>
                    <div className="pf-kpi-num">
                      <strong>{collecting.length}</strong>
                      <span className="pf-kpi-denom">/ {stations.length}</span>
                    </div>
                    <p className="pf-kpi-caption">
                      {stations.length > 0 && collecting.length === stations.length
                        ? t("所有收量号台正常运行", "All platforms running normally")
                        : stations.length > 0
                          ? t(`${collecting.length} 个号台正在正常收量`, `${collecting.length} platforms accepting usage`)
                          : t("等待管理员发布公开号台", "Awaiting published platforms")}
                    </p>
                  </div>
                  <DonutRing ratio={collectingRatio} />
                </div>
              </div>

              <Link href="/claim" className="pf-kpi-card pf-kpi-interactive" title={t("前往自助领号", "Go to claim a seat")}>
                <div className="pf-kpi-top">
                  <span className="pf-kpi-title">
                    {t(`当前可领账号 ${totalSeats} 席`, `Claimable seats: ${totalSeats}`)}
                  </span>
                  {totalSeats > 0 ? (
                    <em className="pf-kpi-badge" data-tone="emerald">
                      {t(`${available.length} 台开放`, `${available.length} open`)}
                    </em>
                  ) : (
                    <em className="pf-kpi-badge" data-tone="amber">
                      {t("实时轮候", "Live queue")}
                    </em>
                  )}
                </div>
                <div className="pf-kpi-body">
                  <div>
                    <div className="pf-kpi-num">
                      <strong>{totalSeats.toLocaleString(locale)}</strong>
                      <span className="pf-kpi-unit">{t("席", "seats")}</span>
                    </div>
                    <p className="pf-kpi-caption">
                      {totalSeats > 0
                        ? t("号池余量充足 · 点击立即领号", "Seats open · Click to claim")
                        : missingStock
                          ? t("库存同步中 · 实时放号", "Syncing stock · Live release")
                          : t("排队等待中 · 实时放号", "In queue · Live seat release")}
                    </p>
                  </div>
                </div>
              </Link>

              <button
                type="button"
                className="pf-kpi-card pf-kpi-interactive"
                onClick={() => calculate()}
                title={t("打开多档位收益试算器", "Open earnings calculator")}
              >
                <div className="pf-kpi-top">
                  <span className="pf-kpi-title">
                    {t(`默认参考汇率 ¥${rate} / USDT`, `Default rate ¥${rate} / USDT`)}
                  </span>
                </div>
                <div className="pf-kpi-body">
                  <div>
                    <div className="pf-kpi-num">
                      <strong>¥{rate}</strong>
                      <span className="pf-kpi-unit">/ USDT</span>
                    </div>
                    <p className="pf-kpi-caption">
                      {t("号台可单独配置 · ", "Per-platform rates · ")}
                      <em className="pf-kpi-positive">{t("点击精准试算", "Tap to estimate")}</em>
                    </p>
                  </div>
                  <FxSparkline />
                </div>
              </button>
            </section>
          )}

          <SyncWarnings missingStock={missingStock} />
          <VisitPanel changes={changes} dismiss={dismiss} />

          {bulletins.length > 0 && (
            <details className="pf-bulletin">
              <summary>
                <SiteIcon iconKey="info" size={15} className="pf-icon">
                  <span className="pf-bulletin-bar" aria-hidden="true" />
                </SiteIcon>
                <strong>{t("平台公告", "Site notice")}</strong>
                <span className="pf-bulletin-preview">{bulletins[0]}</span>
                <Icon name="chevronDown" size={15} />
              </summary>
              <div className="pf-bulletin-list">
                {bulletins.map((line, index) => <p key={index}>{line}</p>)}
              </div>
            </details>
          )}

          {schedules.length > 0 && (
            <section className="pf-box pf-schedule-preview">
              <h2 className="pf-schedule-title"><Icon name="calendar" size={15} />{t("价格预告", "Upcoming rates")}</h2>
              <SchedulePreview items={schedules} locale={locale} />
            </section>
          )}

          {/* Main Rate Book Card */}
          <section className="pf-box pf-book" aria-labelledby="quote-title">
            <div className="pf-book-head">
              <div className="pf-book-titlegroup">
                <h2 id="quote-title">{t("号台行情与状态", "Platform status & rates")}</h2>
                <p className="pf-book-sub">{t("实时价格与保量趋势", "Live settlement prices & volume-tier trends")}</p>
              </div>

              <div className="pf-book-controls" data-tour="catalog-controls">
                <div className="pf-pill-tabs" role="group" aria-label={t("快捷筛选", "Quick filters")}>
                  <button
                    type="button"
                    aria-pressed={!filters.platform && !filters.view}
                    onClick={() => update({ platform: "", view: "" })}
                  >
                    <SiteIcon iconKey="tab-all" size={13} className="pf-icon">
                      <Icon name="grid" size={13} />
                    </SiteIcon>
                    <span>{t("全部", "All")}</span>
                  </button>
                  {platformChoices.map(({ platform }) => (
                    <button
                      key={platform}
                      type="button"
                      aria-pressed={filters.platform === platform && !filters.view}
                      onClick={() => update({ platform: filters.platform === platform ? "" : platform, view: "" })}
                    >
                      <span className="pf-pill-platform-icon" data-platform={platform} aria-hidden="true">
                        <PlatformIcon platform={platform} size={13} />
                      </span>
                      <span>{platform}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    aria-pressed={filters.view === "open"}
                    onClick={() => update({ view: filters.view === "open" ? "" : "open" })}
                  >
                    <SiteIcon iconKey="tab-open" size={13} className="pf-icon">
                      <Icon name="ticket" size={13} />
                    </SiteIcon>
                    <span>{t("有号可领", "Available")}</span>
                  </button>
                  {(followed.length > 0 || filters.view === "followed") && (
                    <button
                      type="button"
                      aria-pressed={filters.view === "followed"}
                      onClick={() => update({ view: filters.view === "followed" ? "" : "followed" })}
                    >
                      <SiteIcon iconKey="tab-followed" size={13} className="pf-icon">
                        <Icon name="star" size={13} />
                      </SiteIcon>
                      <span>{t("已关注", "Following")}</span>
                    </button>
                  )}
                </div>

                {(directory || more || matchCount > 0) && (
                  <button
                    type="button"
                    className="pf-filter-toggle"
                    aria-expanded={more}
                    aria-label={t("展开搜索与高级筛选", "Toggle search and advanced filters")}
                    onClick={() => setMore(v => !v)}
                  >
                    <Icon name="filter" size={13} />
                    <span>{matchCount ? t(`筛选 (${matchCount})`, `Filter (${matchCount})`) : t("筛选", "Filter")}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Collapsible Search, Sort & 7-Dimension Filter Drawer */}
            <div className="pf-filters-wrap" data-open={more ? "true" : "false"} aria-hidden={!more} inert={!more}>
              <div className="pf-filters-clip">
                <div className="pf-toolbar-drawer">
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
                          <Icon name="close" size={12} />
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
                  </div>
                  <div className="pf-filters">
                    <FilterSelect label={t("套餐", "Plans")} choices={tiers.map(q => q.label || "统一价")} format={label => displayTier(label, locale)} value={filters.tier} onChange={tier => update({ tier })} />
                    <FilterSelect label={t("档位分类", "Tier groups")} choices={TIER_CATEGORIES} format={value => tierCategoryLabel(value as TierCategory, locale)} value={filters.group} onChange={group => update({ group })} />
                    <FilterSelect label={t("业务", "Services")} choices={localizedChoices(service, type => serviceLabel(type, locale))} value={filters.type} onChange={type => update({ type })} />
                    <FilterSelect label={t("收量状态", "Intake statuses")} choices={localizedChoices(status, state => statusLabel(state, locale))} value={filters.status} onChange={state => update({ status: state })} />
                    <FilterSelect label={t("模型", "Models")} choices={models} value={filters.model} onChange={model => update({ model })} />
                    <FilterSelect label={t("号型", "Account types")} choices={stations.flatMap(s => s.accountTags)} value={filters.account} onChange={account => update({ account })} />
                    <FilterSelect label={t("单位", "Units")} choices={tiers.map(q => q.unitText)} format={unit => displayUnit(unit, locale)} value={filters.unit} onChange={unit => update({ unit })} />
                    <button type="button" className="pf-textlink" disabled={!active && sortBy === "default"} onClick={reset}>
                      {t("清空筛选", "Clear filters")}
                    </button>
                  </div>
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
                <button type="button" className="pf-textlink" disabled={!chosen.length || pending} onClick={() => void copy(chosen)}>{t("复制所选", "Copy selection")}</button>
                <button type="button" className="pf-btn" disabled={chosen.length < 2} onClick={() => dialog.current?.showModal()}>{t("查看对比", "View comparison")}</button>
              </div>
            )}

            {visible.length > 0 ? (
              <div className="pf-table-frame">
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
                    <span>{t("号台名称", "Platform")}</span>
                    <span>{t("基础单价", "Base rate")}</span>
                    <span>{t("保量单价", "Volume rate")}</span>
                    <span>{t("7天价格走势", "7-day trend")}</span>
                    <span>{t("支持模型 / 标签", "Models / tags")}</span>
                    <span>{t("状态", "Status")}</span>
                    <span>{t("可领名额", "Available")}</span>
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
              </div>
            ) : (
              <div className="pf-empty">
                <span><Icon name={filters.view === "followed" ? "star" : active ? "search" : "home"} size={24} /></span>
                <h3>{!stations.length ? t("号台信息整理中", "Platform listings are coming soon") : filters.view === "followed" && !followed.length ? t("还没有关注的号台", "You’re not following any platforms yet") : t("没有符合条件的号台", "No matching platforms")}</h3>
                <p>{!stations.length ? t("报价发布后，这里会显示可领数量和七日价格走势。", "Once rates are published, you’ll see available seats and 7-day price trends here.") : filters.view === "followed" && !followed.length ? t("点击号台名称旁的星标，把常看的报价放到这里。", "Click the star next to a platform’s name to see its rates here.") : t("试试其他关键词，或清除筛选条件。", "Try a different search or clear your filters.")}</p>
                {active ? (
                  <button type="button" className="pf-btn pf-secondary" onClick={reset}>{t("重置全部条件", "Reset all filters")}</button>
                ) : (
                  <Link className="pf-textlink" href="/partner">{t("了解合作方式", "Learn about partnerships")} <Icon name="arrow" size={15} /></Link>
                )}
              </div>
            )}

            <div className="pf-book-footer">
              <span aria-live="polite">
                {active
                  ? t(`已匹配 ${visible.length} 个号台`, `${countLabel(visible.length, "platform")} found`)
                  : t(`数据每 30 秒自动刷新 · ${collecting.length} 个号台正在运行`, `Auto-refreshes every 30s · ${collecting.length} platforms running`)}
              </span>
              <div className="pf-book-footer-actions">
                <button type="button" className="pf-textlink" onClick={() => setMore(v => !v)}>
                  {more ? t("收起筛选", "Hide filters") : t("高级筛选", "Filters")}
                </button>
                {visible.length > 0 && (
                  <button type="button" className="pf-textlink pf-expand-all-btn" onClick={toggleExpandAll}>
                    {allExpanded ? t("全部收起", "Collapse all") : t("全部展开", "Expand all")}
                  </button>
                )}
                <button type="button" className="pf-textlink" onClick={() => { setSelected([]); setComparing(!comparing); }} disabled={stations.length < 2}>
                  {comparing ? t("取消对比", "Cancel") : t("号台对比", "Compare")}
                </button>
                {visible.length > 0 && (
                  <button type="button" className="pf-textlink" onClick={() => void copy(visible)} disabled={pending}>
                    {t("复制列表", "Copy list")}
                  </button>
                )}
                <Link href={directory ? "/updates?kind=price" : "/platforms"} className="pf-textlink">
                  {directory ? t("调价记录", "Rate history") : t("号台大厅", "All platforms")} <Icon name="arrow" size={13} />
                </Link>
              </div>
            </div>
          </section>

          {directory && <Questions />}
        </div>

        <CatalogAside
          header={!directory ? (
            <MemberSummary
              signedIn={Boolean(memberSummary)}
              summary={memberSummary}
              claimedSeats={memberSummary?.claimedSeats ?? 0}
              claimableSeats={totalSeats}
              onCalculate={calculate}
            />
          ) : null}
        />
      </div>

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

"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FollowButton, useFollows } from "@/components/follows";
import { useI18n } from "@/components/i18n";
import { useMarket } from "@/components/portal-frame";
import { Icon } from "@/components/portal-icons";
import { SelectDropdown } from "@/components/select-dropdown";
import type { Locale } from "@/lib/i18n";
import type { MarketEvent } from "@/lib/portal-types";
import { BillingNote, KindBadge, PriceChange } from "./event";
import { emptyFilters, filterEvents, filterSuffix, readFilters, type Filters } from "./filters";
import styles from "./updates.module.css";

function dateFormats(locale: Locale) {
  return {
    dayNum: new Intl.DateTimeFormat(locale, { timeZone: "Asia/Shanghai", day: "2-digit" }),
    monthDay: new Intl.DateTimeFormat(locale, { timeZone: "Asia/Shanghai", month: locale === "en" ? "short" : "2-digit", day: "2-digit" }),
    weekday: new Intl.DateTimeFormat(locale, { timeZone: "Asia/Shanghai", weekday: "short" }),
    clock: new Intl.DateTimeFormat(locale, { timeZone: "Asia/Shanghai", hourCycle: "h23", hour: "2-digit", minute: "2-digit" }),
  };
}
const formats = { "zh-CN": dateFormats("zh-CN"), en: dateFormats("en") };

function UpdateRow({ event, suffix }: { event: MarketEvent; suffix: string }) {
  const { locale } = useI18n();
  const { monthDay, weekday, clock } = formats[locale];
  const published = new Date(event.publishedAt);
  const body = Array.from(event.body.trim());
  return (
    <li className={styles.row}>
      <time dateTime={event.publishedAt} className={styles.timestamp}>
        <strong>{monthDay.format(published)}</strong>
        <span>{weekday.format(published)} · {clock.format(published)}</span>
      </time>
      <span className={styles.accentBar} data-kind={event.kind} aria-hidden="true" />
      <div className={styles.bodyCol}>
        <div className={styles.meta}>
          <KindBadge kind={event.kind} locale={locale} />
          <div className={styles.station}>
            <Link href={`/stations/${encodeURIComponent(event.stationId)}`}>{event.stationName}</Link>
            <FollowButton stationId={event.stationId} name={event.stationName} compact />
          </div>
          <time dateTime={event.publishedAt} className={styles.inlineClock}>{clock.format(published)}</time>
        </div>
        <Link className={styles.articleLink} href={`/updates/${encodeURIComponent(event.id)}${suffix}`}>
          <div>
            <h2>{event.title}</h2>
            {event.kind === "price" && event.before && event.after ? (
              <PriceChange event={event} locale={locale} />
            ) : (
              <p>{body.length > 112 ? `${body.slice(0, 112).join("")}…` : event.body}</p>
            )}
          </div>
          <Icon name="right" size={15} />
        </Link>
      </div>
    </li>
  );
}

export function UpdatesFeed() {
  const { locale, t } = useI18n();
  const kinds = [["", t("全部", "All")], ["notice", t("公告", "Notices")], ["price", t("调价", "Rate changes")]] as const;
  const { market: { events, stations }, refresh, pending, failed } = useMarket();
  const { ids } = useFollows();
  const filters = readFilters(useSearchParams());
  const suffix = filterSuffix(filters);
  const { visible, counts } = filterEvents(events, filters, ids, locale);
  const search = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState(false);
  const [refreshed, setRefreshed] = useState(false);
  const reading = filters.followed && !ready;
  const noFollows = filters.followed && !stations.some(s => ids.includes(s.id));
  useEffect(() => { setReady(true); }, []);
  useEffect(() => {
    const current = new URLSearchParams(window.location.search).get("q") ?? "";
    if (search.current && current === filters.q && search.current.value !== current) search.current.value = current;
  }, [filters.q]);

  function update(changes: Partial<Filters>) {
    const current = readFilters(new URLSearchParams(window.location.search));
    const next = filterSuffix({ ...current, ...changes });
    if (next !== window.location.search) window.history.replaceState(null, "", window.location.pathname + next);
  }

  function clear() {
    update(emptyFilters);
    if (search.current) {
      search.current.value = "";
      search.current.focus();
    }
  }

  return (
    <div className={styles.page}>
      <nav className={styles.breadcrumb} aria-label={t("面包屑导航", "Breadcrumb")}>
        <Link href="/">{t("行情首页", "Status")}</Link>
        <span aria-hidden="true">/</span>
        <span>{t("行情动态", "History")}</span>
      </nav>
      <header className={styles.heading}>
        <div>
          <h1>{t("行情动态与历史记录", "Market history")}</h1>
          <p>{t("号台公告仅展示近 24 小时的内容，所有时间均为北京时间。", "Platform notices cover the last 24 hours. All timestamps are Beijing time.")}</p>
        </div>
        <button
          type="button"
          className="pf-btn pf-secondary"
          disabled={pending}
          onClick={async () => setRefreshed(!!(await refresh()))}
        >
          <Icon name="refresh" size={14} />{pending ? t("刷新中…", "Refreshing…") : t("刷新动态", "Refresh")}
        </button>
      </header>
      {failed && (
        <p className={styles.warning} role="alert">
          {t("刷新失败，已保留上次的动态。请检查网络后重新刷新。", "Refresh failed. Previous updates are still visible. Check your connection and try again.")}
        </p>
      )}
      <section className={styles.surface} aria-label={t("动态列表", "Updates")} aria-busy={pending || reading}>
        <div className={styles.toolbar}>
          <div className={styles.kinds} role="group" aria-label={t("动态类型", "Update type")}>
            {kinds.map(([kind, label]) => (
              <button type="button" key={kind} aria-pressed={filters.kind === kind} onClick={() => update({ kind })}>
                {label} <span>{reading ? "…" : counts[kind]}</span>
              </button>
            ))}
          </div>
          <SelectDropdown
            className={styles.selectWrap}
            value={filters.station}
            ariaLabel={t("按号台筛选", "Filter by platform")}
            options={[
              { value: "", label: t("全部号台", "All platforms") },
              ...(filters.station && !stations.some(s => s.id === filters.station)
                ? [{ value: filters.station, label: t("号台不可用", "Platform unavailable") }]
                : []),
              ...stations.map(s => ({ value: s.id, label: s.name })),
            ]}
            onChange={station => update({ station })}
          />
          <div className={styles.search}>
            <Icon name="search" size={15} />
            <input
              type="search"
              aria-label={t("搜索动态", "Search updates")}
              title={t("搜索号台、标题或内容", "Search platforms, titles or content")}
              placeholder={t("搜索标题或内容", "Search titles or content")}
              defaultValue={filters.q}
              ref={search}
              onCompositionEnd={e => update({ q: e.currentTarget.value })}
              onChange={e => { if (!(e.nativeEvent as InputEvent).isComposing) update({ q: e.target.value }); }}
            />
          </div>
          <button type="button" className={styles.followed} aria-pressed={filters.followed} onClick={() => update({ followed: !filters.followed })}>
            <Icon name="star" size={14} />{t("只看已关注", "Following")}
          </button>
          <button type="button" className={`pf-textlink ${styles.clear}`} disabled={!suffix} onClick={clear}>{t("清空筛选", "Clear")}</button>
        </div>
        <div className={styles.summary}>
          <span role="status">
            {reading ? t("正在读取本机关注…", "Loading followed platforms…") : (
              <>
                {refreshed && !pending && !failed && t("已刷新 · ", "Refreshed · ")}
                {t(`共 ${visible.length} 条动态`, `${visible.length} ${visible.length === 1 ? "update" : "updates"}`)}
              </>
            )}
          </span>
          <BillingNote locale={locale} />
        </div>
        {!reading && (visible.length ? (
          <ol className={styles.timeline}>
            {visible.map(event => <UpdateRow key={event.id} event={event} suffix={suffix} />)}
          </ol>
        ) : (
          <div className={styles.empty}>
            <Icon name={noFollows ? "star" : "pulse"} size={26} />
            <h2>
              {noFollows ? t("还没有关注号台", "You’re not following any platforms yet")
                : suffix && events.length ? t("没有符合条件的动态", "No matching updates") : t("暂无行情动态", "No market updates reported")}
            </h2>
            <p>
              {noFollows ? t("在号台旁点亮星标，就能在这里查看它的公告和调价。", "Select the star next to a platform to see its notices and price changes here.")
                : suffix && events.length ? t("试试其他关键词，或清空筛选查看全部动态。", "Try different keywords or clear the filters to see all updates.")
                  : t("有新的公告或调价时，会显示在这里。", "New notices and price changes will appear here.")}
            </p>
            <div>
              {suffix && <button type="button" className="pf-btn pf-secondary" onClick={clear}>{t("查看全部动态", "View all updates")}</button>}
              <Link className="pf-btn" href="/platforms">{t("号台大厅", "Platforms")} <Icon name="arrow" size={14} /></Link>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}

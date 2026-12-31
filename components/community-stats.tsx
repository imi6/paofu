"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { price } from "@/lib/catalog";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { displayContent, displayTier, localizeEvent } from "@/lib/i18n";
import { useI18n } from "@/components/i18n";
import type { CommunityStats as Stats } from "@/lib/partner-stats";
import { useOptionalMarket } from "./portal-frame";
import { Icon } from "./portal-icons";
import styles from "./community-stats.module.css";

export function CommunityStats({ compact = false }: { compact?: boolean }) {
  const { locale, t } = useI18n();
  const marketCtx = useOptionalMarket();
  const [stats, setStats] = useState<Stats | null>(marketCtx?.initialStats ?? null);

  useEffect(() => {
    let request: AbortController | undefined;
    async function refresh() {
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      try {
        const response = await fetch("/api/public/stats", { cache: "no-store", signal });
        if (!response.ok) return;
        const data: Stats = await response.json();
        const counts = [data.members, data.seatsClaimed, data.seatsTotal, data.seatsFree, data.stationsCollecting, data.stationsPublished];
        const amounts = [data.volumeTotalUsd, data.settlementTotalUsd];
        if (!signal.aborted && counts.every(Number.isSafeInteger) &&
            amounts.every(value => typeof value === "string" && /^\d{1,12}\.\d{4}$/.test(value)) &&
            Number.isFinite(Date.parse(data.updatedAt))) {
          setStats(data);
        }
      } catch {
        // Keep placeholders or last snapshot until next refresh.
      }
    }

    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 60_000);
    return () => {
      window.clearInterval(timer);
      request?.abort();
    };
  }, []);

  const format = (value?: number) => value?.toLocaleString(locale) ?? "—";
  const visitors = marketCtx?.market.todayVisitorCount;
  const allEvents = (marketCtx?.market.events ?? []).map(e => localizeEvent(e, locale));
  const priceEvents = allEvents.filter(e => e.kind === "price" && e.before && e.after).slice(0, 3);
  const noticeEvents = allEvents.filter(e => !(e.kind === "price" && e.before && e.after)).slice(0, 3);
  const announcements = (marketCtx?.market.announcements?.length
    ? marketCtx.market.announcements.map(item => item.title)
    : (marketCtx?.market.settings.announcement
      ? displayContent(marketCtx.market.settings.announcement, locale).split("\n").map(line => line.trim()).filter(Boolean)
      : []));
  const channelUrl = marketCtx?.market.settings.channelUrl;

  const volume = stats ? formatKnifeUsd(stats.volumeTotalUsd) : "—";
  const settlement = stats ? formatKnifeUsd(stats.settlementTotalUsd) : "—";
  const settlementDisplay = settlement === "—" ? settlement : `${settlement.replace(/^\$/, "")} U`;
  const tiles = [
    [t("活跃号主", "Members"), format(stats?.members), null],
    [t("在册席位", "Seats"), format(stats?.seatsTotal), null],
    [t("今日访客", "Visitors"), visitors !== undefined ? visitors.toLocaleString(locale) : format(stats?.stationsCollecting), null],
    [t("累计跑量", "Total volume"), volume, null],
    [t("结算U总额", "Settled U total"), settlementDisplay, "/withdrawals"],
  ] as const;

  return (
    <>
    <section className={styles.card} data-compact={compact}>
      <div className={styles.head}>
        <div className={styles.titleRow}>
          <Icon name="users" size={17} />
          <h2 className={styles.title}>{t("社区数据", "Community data")}</h2>
        </div>
        <p className={styles.subtitle}>{t("平台活跃度与公告", "Platform activity & notices")}</p>
      </div>

      <dl className={styles.grid}>
        {tiles.map(([label, value, href]) => (
          <div key={label} className={styles.tile}>
            <dt>{label}</dt>
            <dd>
              {href ? (
                <Link className={styles.tileLink} href={href} title={t("查看已批准提现记录", "View approved withdrawal records")}>
                  {value}
                </Link>
              ) : value}
            </dd>
          </div>
        ))}
      </dl>

      {(noticeEvents.length > 0 || announcements.length > 0) && (
        <ul className={styles.bullets} aria-label={t("近期公告", "Recent announcements")}>
          {noticeEvents.map(e => (
            <li key={e.id}>
              <Link href={`/updates/${encodeURIComponent(e.id)}`}>
                <span className={styles.dot} data-kind={e.kind} aria-hidden="true" />
                <span className={styles.bulletText}>{e.title}</span>
              </Link>
            </li>
          ))}
          {!noticeEvents.length && announcements.map((line, index) => (
            <li key={index}>
              <Link href="/updates">
                <span className={styles.dot} data-kind="notice" aria-hidden="true" />
                <span className={styles.bulletText}>{line}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <div className={styles.links}>
        {channelUrl ? (
          <a className={styles.linkCommunity} href={channelUrl} target="_blank" rel="noopener noreferrer">
            <Icon name="users" size={14} />
            {t("加入官方社群", "Join community")}
          </a>
        ) : (
          <Link className={styles.linkCommunity} href="/partner">
            <Icon name="users" size={14} />
            {t("加入官方社群", "Join community")}
          </Link>
        )}
        <Link className={styles.linkDocs} href="/partner">
          <Icon name="upRight" size={14} />
          {t("号主开发文档", "Developer docs")}
        </Link>
      </div>
    </section>
    {priceEvents.length > 0 && (
      <section className={styles.card} data-compact={compact} aria-label={t("调价动态", "Rate changes")}>
        <div className={styles.moduleHead}>
          <div className={styles.titleRow}>
            <Icon name="pulse" size={17} />
            <h2 className={styles.title}>{t("调价动态", "Rate changes")}</h2>
          </div>
          <Link className={styles.moreLink} href="/updates?kind=price">{t("查看全部", "View all")}</Link>
        </div>
        <ul className={styles.bullets}>
          {priceEvents.map(e => (
            <li key={e.id}>
              <Link href={`/updates/${encodeURIComponent(e.id)}`}>
                <span className={styles.dot} data-kind={e.kind} aria-hidden="true" />
                <span className={styles.bulletText}>
                  {`${e.stationName} · ${displayTier(e.label || "统一价", locale)} ¥${price(e.before!, locale)} → ¥${price(e.after!, locale)}`}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    )}
    </>
  );
}

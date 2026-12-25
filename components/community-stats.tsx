"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { price } from "@/lib/catalog";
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
        if (!signal.aborted && counts.every(Number.isSafeInteger) && Number.isFinite(Date.parse(data.updatedAt))) {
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
  const events = (marketCtx?.market.events ?? []).slice(0, 3).map(e => localizeEvent(e, locale));
  const announcement = marketCtx?.market.settings.announcement
    ? displayContent(marketCtx.market.settings.announcement, locale).split("\n")[0]
    : "";
  const channelUrl = marketCtx?.market.settings.channelUrl;

  const tiles = [
    [t("活跃号主", "Members"), format(stats?.members)],
    [t("在册席位", "Seats"), format(stats?.seatsTotal)],
    [t("今日访客", "Visitors"), visitors !== undefined ? visitors.toLocaleString(locale) : format(stats?.stationsCollecting)],
  ] as const;

  return (
    <section className={styles.card} data-compact={compact}>
      <div className={styles.head}>
        <div className={styles.titleRow}>
          <Icon name="users" size={17} />
          <h2 className={styles.title}>{t("社区数据", "Community data")}</h2>
        </div>
        <p className={styles.subtitle}>{t("平台活跃度与公告", "Platform activity & notices")}</p>
      </div>

      <dl className={styles.grid}>
        {tiles.map(([label, value]) => (
          <div key={label} className={styles.tile}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      {(events.length > 0 || announcement) && (
        <ul className={styles.bullets} aria-label={t("近期公告与动态", "Recent announcements")}>
          {events.map(e => (
            <li key={e.id}>
              <Link href={`/updates/${encodeURIComponent(e.id)}`}>
                <span className={styles.dot} data-kind={e.kind} aria-hidden="true" />
                <span className={styles.bulletText}>
                  {e.kind === "price" && e.before && e.after
                    ? `${e.stationName} · ${displayTier(e.label || "统一价", locale)} ¥${price(e.before, locale)} → ¥${price(e.after, locale)}`
                    : e.title}
                </span>
              </Link>
            </li>
          ))}
          {!events.length && announcement && (
            <li>
              <Link href="/updates">
                <span className={styles.dot} data-kind="notice" aria-hidden="true" />
                <span className={styles.bulletText}>{announcement}</span>
              </Link>
            </li>
          )}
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
  );
}

"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n";
import type { CommunityStats as Stats } from "@/lib/partner-stats";
import styles from "./community-stats.module.css";

export function CommunityStats({ compact = false }: { compact?: boolean }) {
  const { locale, t } = useI18n();
  const [stats, setStats] = useState<Stats | null>(null);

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
        // Keep the placeholders or the last successful snapshot until the next refresh.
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
  const metrics = [
    [t("社区成员", "Community members"), format(stats?.members)],
    [t("在册席位", "Registered seats"), stats ? `${format(stats.seatsClaimed)} / ${format(stats.seatsTotal)}` : "—", t("已领 / 总数", "Claimed / total")],
    [t("开放号台", "Open platforms"), stats ? `${format(stats.stationsCollecting)} / ${format(stats.stationsPublished)}` : "—", t("收量中 / 公开数", "Accepting usage / public")],
    [t("可领席位", "Available seats"), format(stats?.seatsFree)],
  ] as const;

  return (
    <section className={styles["pf-community-card"]} data-compact={compact}>
      <h2 className={styles["pf-community-title"]}>{t("社区数据", "Community stats")}</h2>
      <dl className={styles["pf-community-list"]}>
        {metrics.map(([label, value, detail]) => (
          <div key={label}>
            <dt>{label}{detail && <small>{detail}</small>}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <small className={styles["pf-community-updated"]}>
        {t("统计更新于 ", "Updated at ")}
        {stats ? (
          <time dateTime={stats.updatedAt}>
            {new Date(stats.updatedAt).toLocaleTimeString(locale, {
              timeZone: "Asia/Shanghai", hourCycle: "h23", hour: "2-digit", minute: "2-digit",
            })}
          </time>
        ) : "—"}
        {t("（北京时间）", " (Beijing time)")}
      </small>
    </section>
  );
}

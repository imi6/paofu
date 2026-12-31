import Link from "next/link";
import { notFound } from "next/navigation";
import { EventPosterButton } from "@/components/event-poster-button";
import { FollowButton } from "@/components/follows";
import { Icon, StatusGlyph } from "@/components/portal-icons";
import { StationMark } from "@/components/station-mark";
import { PortalShell } from "@/components/portal-shell";
import { getMarket } from "@/lib/market";
import { currentMember } from "@/lib/members";
import { getDatabase } from "@/lib/db";
import { localizeEvent } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { getPriceEvent } from "@/lib/price-history";
import { BillingNote, KindBadge, PriceChange } from "../event";
import { filterSuffix, readFilters } from "../filters";
import styles from "../updates.module.css";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("动态详情", "Update details") };
}

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function UpdatePage({ params, searchParams }: Props) {
  const [{ id }, search, { locale, t }, { events, stations }, member] = await Promise.all([
    params, searchParams, getI18n(), getMarket(), currentMember(),
  ]);
  const original = events.find(item => item.id === id) ?? await getPriceEvent(getDatabase(), id);
  const station = stations.find(item => item.id === original?.stationId);
  if (!original || !station) notFound();
  const event = localizeEvent(original, locale);

  const filters = readFilters({
    get(key) {
      const value = search[key];
      return (Array.isArray(value) ? value[0] : value) ?? null;
    },
  });
  const published = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Shanghai", year: "numeric", month: locale === "en" ? "short" : "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(event.publishedAt));

  const tone = event.kind === "notice" ? "warning" : "operational";

  return (
    <PortalShell member={member}>
      <div className={`${styles.page} ${styles.reader}`}>
        <nav className={styles.breadcrumb} aria-label={t("面包屑导航", "Breadcrumb")}>
          <Link href="/">{t("行情首页", "Status")}</Link>
          <span aria-hidden="true">/</span>
          <Link href={filters.view === "history" ? `/updates/history${filterSuffix({ ...filters, view: undefined })}` : `/updates/changes${filterSuffix({ ...filters, view: undefined })}`}>{t("价格记录", "Price history")}</Link>
          <span aria-hidden="true">/</span>
          <span>{event.stationName}</span>
        </nav>

        <article className="pf-status-card" data-tone={tone}>
          <div className="pf-status-head">
            <h1 className={`pf-status-title ${styles.detailTitle}`}>
              <StatusGlyph tone={event.kind === "notice" ? "degraded" : "operational"} size={17} />
              <span>{event.title}</span>
            </h1>
            <Link className="pf-btn pf-secondary" href={filters.view === "history" ? `/updates/history${filterSuffix({ ...filters, view: undefined })}` : `/updates/changes${filterSuffix({ ...filters, view: undefined })}`}>
              {t("返回列表", "All history")}
            </Link>
          </div>
          <div className={styles.detailStrip}>
            <KindBadge kind={event.kind} locale={locale} />
            <span aria-hidden="true">·</span>
            <Link className={styles.stationLink} href={`/stations/${encodeURIComponent(event.stationId)}`} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <StationMark stationId={station.id} name={event.stationName} platform={station.platformTags[0]} iconUrl={station.iconUrl} size={20} />
              <span>{event.stationName}</span>
            </Link>
            <span aria-hidden="true">·</span>
            <time dateTime={event.publishedAt}>{published} {t("北京时间", "Beijing time")}</time>
            <div className={styles.stripFollow}>
              <FollowButton stationId={event.stationId} name={event.stationName} />
            </div>
          </div>
          <div className={styles.detail}>
            <PriceChange event={event} locale={locale} detail />
            <p className={styles.body}>{event.body}</p>
            <BillingNote locale={locale} />
            <nav className={styles.actions} aria-label={t("更多行情", "More market updates")}>
              {event.kind === "price" && <EventPosterButton event={event} station={{ id: station.id, name: station.name, iconUrl: station.iconUrl, platformTags: station.platformTags }} />}
              <Link className="pf-textlink" href={`/updates?station=${encodeURIComponent(event.stationId)}`}>
                {t("该号台的全部动态", "All updates from this platform")} <Icon name="arrow" size={14} />
              </Link>
              <Link className="pf-textlink" href={`/stations/${encodeURIComponent(event.stationId)}`}>
                {t("查看号台详情", "View platform")} <Icon name="right" size={14} />
              </Link>
            </nav>
          </div>
        </article>
      </div>
    </PortalShell>
  );
}

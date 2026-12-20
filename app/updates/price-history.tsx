"use client";

import Link from "next/link";
import { useState } from "react";
import { useI18n } from "@/components/i18n";
import { Icon } from "@/components/portal-icons";
import { StationMark } from "@/components/station-mark";
import { displayTier, displayUnit } from "@/lib/i18n";
import type { MarketStation, PricePoint } from "@/lib/portal-types";
import { dayChange, formatPrice } from "@/lib/price-display";
import type { StationQuote } from "@/lib/types";
import { PriceBasisDialog } from "./price-basis-dialog";
import styles from "./price-history.module.css";

const englishDate = new Intl.DateTimeFormat("en", { timeZone: "Asia/Shanghai", month: "short", day: "numeric" });

function PriceCell({ label, points, index, onOpen }: {
  label: string;
  points: PricePoint[];
  index: number;
  onOpen: (point: PricePoint) => void;
}) {
  const { locale, t } = useI18n();
  const point = points[index];
  if (point?.amount == null) {
    return <td className={styles.missing} aria-label={t("当日无报价", "No quote for this day")}>—</td>;
  }

  const price = `¥${formatPrice(point.amount, locale)}`;
  const change = dayChange(points, index);
  const delta = change ? `¥${formatPrice(Math.abs(change), locale)}` : "";
  const up = change !== null && change > 0;
  const direction = up ? t("上涨", "up") : t("下跌", "down");
  const action = t("查看单价依据", "View price basis");

  return (
    <td>
      <button
        type="button"
        className={styles.price}
        aria-haspopup="dialog"
        aria-label={`${label} · ${point.date} · ${price}${delta ? ` · ${direction} ${delta}` : ""} · ${action}`}
        title={action}
        onClick={() => onOpen(point)}
      >
        <span>{price}</span>
        {delta && (
          <span className={styles.delta} data-direction={up ? "up" : "down"}>
            <Icon name="arrow" size={12} />{delta}
          </span>
        )}
      </button>
    </td>
  );
}

function StationHistory({ station }: { station: MarketStation }) {
  const { locale, t } = useI18n();
  const [selection, setSelection] = useState<{ quote: StationQuote; point: PricePoint } | null>(null);
  const platform = station.platformTags[0];
  const rows = station.quotes.map(quote => ({ quote, points: station.trends[quote.id] ?? [] }));
  const days = rows.find(row => row.points.length)?.points ?? [];
  // Reverse the display columns only. dayChange needs each original chronological index.
  const columns = days.map(({ date }, index) => ({
    date, index, label: locale === "en" ? englishDate.format(new Date(date)) : date.slice(5).replace("-", "/"),
  })).reverse();
  const today = columns[0];
  const first = columns.at(-1);
  const tableLabel = t(`${station.name} 近七日单价`, `${station.name} rates for the last seven days`);

  return (
    <article className={styles.card}>
      <header className={styles.header}>
        <h3>
          <Link href={`/stations/${encodeURIComponent(station.id)}`}>
            <StationMark stationId={station.id} name={station.name} platform={platform} iconUrl={station.iconUrl} size={24} />
            <span>{station.name}</span><Icon name="right" size={15} />
          </Link>
        </h3>
        {first && today && (
          <span className={styles.range}>
            <time dateTime={first.date}>{first.label}</time> – <time dateTime={today.date}>{today.label}</time>
            {" · "}{t("当日最后生效价", "Last rate in effect each day")}
          </span>
        )}
      </header>
      {today && (
        <div className={styles.scroll} role="region" aria-label={tableLabel} tabIndex={0}>
          <table className={styles.table} aria-label={tableLabel}>
            <thead>
              <tr>
                <th scope="col">{t("平台 / 档位", "Platform / Tier")}</th>
                {columns.map(({ date, label }) => (
                  <th key={date} scope="col">
                    <time dateTime={date}>{label}</time>
                    {date === today.date && <span className={styles.today}>{t("今日", "Today")}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ quote, points }) => {
                const tier = displayTier(quote.label, locale);
                const unit = displayUnit(quote.unitText, locale);
                const tierLabel = unit ? `${tier} · ${unit}` : tier;
                return (
                  <tr key={quote.id}>
                    <th scope="row">
                      <div className={styles.station}>
                        <StationMark stationId={station.id} name={station.name} platform={platform} iconUrl={station.iconUrl} size={26} />
                        <span>{station.name}<small>{tierLabel}</small></span>
                      </div>
                    </th>
                    {columns.map(({ date, index }) => (
                      <PriceCell
                        key={date}
                        label={`${station.name} · ${tierLabel}`}
                        points={points}
                        index={index}
                        onOpen={point => setSelection({ quote, point })}
                      />
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className={styles.note}>
        <Icon name="info" size={15} />
        {today ? t("箭头表示较前一日的涨跌金额，横线表示当日无报价。点击金额查看单价依据。",
          "Arrows show changes from the previous day. A dash means no quote. Select a rate for details.")
          : t("暂无历史报价。", "No historical rates available.")}
      </p>
      {selection && (
        <PriceBasisDialog station={station} quote={selection.quote} point={selection.point} onClose={() => setSelection(null)} />
      )}
    </article>
  );
}

export function PriceHistory({ stations }: { stations: MarketStation[] }) {
  return (
    <div className={styles.history}>
      {stations.map(station => <StationHistory key={station.id} station={station} />)}
    </div>
  );
}

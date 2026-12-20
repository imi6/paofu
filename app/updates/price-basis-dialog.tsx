"use client";

import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n";
import { Icon } from "@/components/portal-icons";
import { StationMark } from "@/components/station-mark";
import { displayTier, displayUnit } from "@/lib/i18n";
import type { MarketStation, PriceBasis, PricePoint } from "@/lib/portal-types";
import { formatPrice } from "@/lib/price-display";
import styles from "./price-basis-dialog.module.css";

type Props = {
  station: MarketStation;
  quote: MarketStation["quotes"][number];
  point: PricePoint;
  onClose: () => void;
};

type Result = PriceBasis | "expired" | "error";
const clockOptions = {
  timeZone: "Asia/Shanghai", hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit",
} as const;

function validAmount(value?: string) {
  return typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value));
}

async function loadBasis(query: string, date: string, signal: AbortSignal): Promise<Result> {
  const response = await fetch(`/api/public/price-basis?${query}`, { cache: "no-store", signal });
  if (response.status === 404 || response.status === 410) return "expired";
  if (!response.ok) return "error";

  const { basis }: { basis: PriceBasis } = await response.json();
  if (!basis || !Number.isFinite(basis.amount) || !Number.isFinite(Date.parse(basis.effectiveAt)) ||
      !Array.isArray(basis.events) || typeof basis.truncated !== "boolean") return "error";
  if (basis.date !== date) return "expired";

  const start = Date.parse(`${date}T00:00:00+08:00`);
  const end = start + 86_400_000;
  if (Date.parse(basis.effectiveAt) >= end || !basis.events.every(event => {
    const at = Date.parse(event.publishedAt);
    return event.kind === "price" && event.id && at >= start && at < end &&
      validAmount(event.before) && validAmount(event.after);
  })) return "error";
  // The API orders by time and sequence ID, newest first (including ties).
  return { ...basis, events: [...basis.events].reverse() };
}

function BasisDetails({ query, point, retry, close }: {
  query: string; point: PricePoint; retry: () => void; close: () => void;
}) {
  const { locale, t } = useI18n();
  const [result, setResult] = useState<Result | "loading">("loading");
  useEffect(() => {
    const controller = new AbortController();
    const finish = (value: Result) => { if (!controller.signal.aborted) setResult(value); };
    loadBasis(query, point.date, controller.signal).then(finish, () => finish("error"));
    return () => controller.abort();
  }, [query, point.date]);

  if (result === "loading") return <div className={styles.state} role="status">
    {t("正在加载单价依据…", "Loading price details…")}
  </div>;
  if (result === "expired" || result === "error") return <div className={styles.state}>
    <div role="alert" className={result === "expired" ? styles.warning : styles.error}>
      {result === "expired"
        ? t("所选报价已过期或不再公开，请刷新行情后重新选择。", "This quote has expired or is no longer public. Refresh the market and select a rate again.")
        : t("未能加载单价依据，请重试。", "Could not load price details. Please try again.")}
    </div>
    <button type="button" className="pf-btn pf-secondary" onClick={retry}>
      <Icon name="refresh" size={14} />{t("重试", "Retry")}
    </button>
  </div>;

  const { amount, effectiveAt, date, events, truncated } = result;
  const clock = new Intl.DateTimeFormat(locale, clockOptions);
  const effective = new Date(effectiveAt);
  const carried = effective.getTime() < Date.parse(`${date}T00:00:00+08:00`);
  return <>
    {amount !== point.amount && <div className={styles.warning} role="status">
      {t("所选单价已更新，以下为最新记录。", "The selected rate has changed. The latest record is shown below.")}
    </div>}
    <div role="status">
      <dl className={styles.summary}>
        <div><dt>{t("当日最终价", "Final daily rate")}</dt><dd className={styles.amount}>¥{formatPrice(amount, locale)}</dd></div>
        <div>
          <dt>{t("生效时间", "Effective from")}</dt>
          <dd><time dateTime={effectiveAt}>{effective.toLocaleString(locale, {
            ...clockOptions, year: "numeric", month: "2-digit", day: "2-digit",
          })}</time></dd>
        </div>
      </dl>
    </div>
    {truncated && <div className={styles.warning}>{t("仅展示部分当日调价记录。", "Only some of the day’s rate changes are shown.")}</div>}
    {!events.length && !truncated && <div className={styles.empty}>
      <Icon name="info" />
      {carried
        ? t("当日无调价记录，沿用此前生效的单价。", "No rate changes that day. The previous rate carried over.")
        : t("当日无调价记录，本次报价于当日首次生效。", "No rate changes that day. This quote first took effect on that date.")}
    </div>}
    {events.length > 0 && <table className={styles.history}>
      <caption>{t("当日调价记录", "Rate changes that day")}</caption>
      <thead><tr>
        <th scope="col">{t("时间", "Time")}</th>
        <th scope="col">{t("原价", "Before")}</th>
        <th scope="col">{t("新价", "After")}</th>
        <th scope="col">{t("详情", "Details")}</th>
      </tr></thead>
      <tbody>{events.map(event => {
        const time = clock.format(new Date(event.publishedAt));
        return <tr key={event.id}>
          <td><time dateTime={event.publishedAt}>{time}</time></td>
          <td>¥{formatPrice(Number(event.before), locale)}</td>
          <td><strong>¥{formatPrice(Number(event.after), locale)}</strong></td>
          <td>
            <Link href={`/updates/${encodeURIComponent(event.id)}`} prefetch={false} onNavigate={close}
              aria-label={t(`查看 ${time} 的调价详情`, `View rate change at ${time}`)}>
              <Icon name="right" />
            </Link>
          </td>
        </tr>;
      })}</tbody>
    </table>}
  </>;
}

export function PriceBasisDialog({ station, quote, point, onClose }: Props) {
  const { locale, t } = useI18n();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [attempt, setAttempt] = useState(0);
  const query = new URLSearchParams({ station: station.id, quote: quote.id, date: point.date }).toString();
  const close = () => dialog.current?.close();

  useLayoutEffect(() => {
    const el = dialog.current!;
    const trigger = document.activeElement;
    el.showModal();
    return () => {
      if (el.open) el.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  return <dialog ref={dialog} className={`pf-dialog ${styles.dialog}`} aria-labelledby={id} aria-describedby={`${id}-day`}
    onClose={event => { if (!event.currentTarget.open) onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className={styles.heading}>
      <div>
        <h2 id={id}>{t("单价依据", "Price basis")}</h2>
        <div id={`${id}-day`} className={styles.day}>
          <Icon name="calendar" size={14} /><time dateTime={point.date}>{point.date}</time> · {t("北京时间", "Beijing time")}
        </div>
      </div>
      <button ref={closeButton} type="button" className="pf-iconbtn" aria-label={t("关闭", "Close")} onClick={close}>
        <Icon name="close" size={18} />
      </button>
    </div>
    <div className={styles.body}>
      <dl className={styles.meta}>
        <div>
          <dt>{t("号台", "Platform")}</dt>
          <dd style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <StationMark stationId={station.id} name={station.name} platform={station.platformTags[0]} iconUrl={station.iconUrl} size={18} />
            <span>{station.name}</span>
          </dd>
        </div>
        <div><dt>{t("档位", "Tier")}</dt><dd>{displayTier(quote.label, locale)}</dd></div>
        <div><dt>{t("单位", "Unit")}</dt><dd>{displayUnit(quote.unitText, locale) || t("待确认", "Unconfirmed")}</dd></div>
      </dl>
      {point.amount === null
        ? <div className={styles.state} role="status">{t("当日没有公开报价。", "No public rate for this date.")}</div>
        : <BasisDetails key={`${query}:${point.amount}:${attempt}`} query={query} point={point} close={close}
          retry={() => { closeButton.current?.focus(); setAttempt(n => n + 1); }} />}
    </div>
  </dialog>;
}

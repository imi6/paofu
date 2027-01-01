"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useI18n } from "./i18n";
import { useMarket } from "./portal-frame";
import { Icon } from "./portal-icons";
import { StationMark } from "./station-mark";
import { price } from "@/lib/catalog";
import { displayTier, displayUnit } from "@/lib/i18n";
import { mergePlatformGroupOrder } from "@/lib/platform-groups-core";
import { knownStock, validRate } from "@/lib/visit-changes";
import styles from "./market-ranking.module.css";

const usdUnit = /^(?:刀|USD|美元|美金|\$)$/i;
const pointUnit = /积分|points?/i;

function unitKey(raw: string) {
  const text = raw.trim();
  if (usdUnit.test(text)) return "USD";
  if (pointUnit.test(text)) return "POINT";
  return text;
}

const dateFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit" });

export function MarketRanking() {
  const { locale, t } = useI18n();
  const { market } = useMarket();
  const { stations, events, platformGroups } = market;
  const [group, setGroup] = useState("");
  const [unit, setUnit] = useState("USD");

  const groups = useMemo(() => {
    const order = mergePlatformGroupOrder(platformGroups, stations.flatMap(station => station.platformTags));
    return order.filter(name => stations.some(station => station.platformTags.includes(name)));
  }, [platformGroups, stations]);

  const scoped = useMemo(
    () => (group ? stations.filter(station => station.platformTags.includes(group)) : stations),
    [stations, group],
  );
  const scopedIds = useMemo(() => new Set(scoped.map(station => station.id)), [scoped]);

  const unitTabs = useMemo(() => {
    const keys = new Set<string>();
    for (const station of stations) for (const quote of station.quotes ?? []) {
      if (validRate(quote)) keys.add(unitKey(quote.unitText));
    }
    const ordered = ["USD", "POINT", ...Array.from(keys).filter(key => key !== "USD" && key !== "POINT")];
    return ordered.filter(key => keys.has(key) || key === "USD" || key === "POINT");
  }, [stations]);
  const activeUnit = unitTabs.includes(unit) ? unit : unitTabs[0] ?? "USD";

  const unitLabel = (key: string) => key === "USD"
    ? t("元 / USD", "CNY / USD")
    : key === "POINT"
      ? t("元 / 积分", "CNY / point")
      : t(`元 / ${displayUnit(key, locale) || key}`, `CNY / ${displayUnit(key, locale) || key}`);

  const unitName = activeUnit === "USD" ? "USD" : activeUnit === "POINT" ? t("积分", "point") : displayUnit(activeUnit, locale) || activeUnit;

  const rateRanking = useMemo(() => {
    const rows = scoped.flatMap(station => (station.quotes ?? [])
      .filter(validRate)
      .filter(quote => unitKey(quote.unitText) === activeUnit)
      .map(quote => ({ station, quote })));
    return rows.sort((a, b) => Number(b.quote.amount) - Number(a.quote.amount)).slice(0, 6);
  }, [scoped, activeUnit]);

  const stockRanking = useMemo(() => scoped
    .filter(station => knownStock(station.stock) && station.stock.available > 0)
    .sort((a, b) => b.stock.available - a.stock.available)
    .slice(0, 5), [scoped]);

  const recentEvents = useMemo(() => events
    .filter(event => event.kind === "price" && !!event.before && !!event.after && scopedIds.has(event.stationId))
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .slice(0, 5), [events, scopedIds]);

  const direction = (before: string, after: string) => {
    const a = Number(before), b = Number(after);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return undefined;
    return b > a ? "up" : "down";
  };

  return (
    <section className={styles.section} aria-labelledby="market-ranking-title">
      <header className={styles.head}>
        <div className={styles.titleGroup}>
          <span className={styles.kicker}><Icon name="pulse" size={14} />{t("行情排行", "Market ranking")}</span>
          <h2 id="market-ranking-title">{t("实时单价 · 库存 · 调价速览", "Live rates · stock · recent changes")}</h2>
        </div>
        <div className={styles.tabs} role="group" aria-label={t("计价单位", "Billing unit")}>
          {unitTabs.map(key => (
            <button key={key} type="button" aria-pressed={activeUnit === key} onClick={() => setUnit(key)}>
              {unitLabel(key)}
            </button>
          ))}
        </div>
      </header>

      <div className={styles.groups} role="group" aria-label={t("按分组筛选", "Filter by group")}>
        <button type="button" aria-pressed={!group} onClick={() => setGroup("")}>{t("全部", "All")}</button>
        {groups.map(name => (
          <button key={name} type="button" aria-pressed={group === name} onClick={() => setGroup(name)}>{name}</button>
        ))}
      </div>

      <div className={styles.grid}>
        <section className={styles.card} aria-label={t("同单位单价排行", "Unit price ranking")}>
          <div className={styles.cardHead}>
            <h3>{t("同单位单价排行", "Unit price ranking")} · {unitLabel(activeUnit)}</h3>
          </div>
          {rateRanking.length ? (
            <ol className={styles.list}>
              {rateRanking.map(({ station, quote }, index) => (
                <li key={`${station.id}:${quote.id}`}>
                  <Link href={`/stations/${encodeURIComponent(station.id)}`} className={styles.rankRow}>
                    <span className={styles.rank} data-top={index < 3}>{index + 1}</span>
                    <StationMark stationId={station.id} name={station.name} platform={station.platformTags[0]} iconUrl={station.iconUrl} size={24} />
                    <span className={styles.rankName}>
                      <strong>{station.name}</strong>
                      <small>{displayTier(quote.label?.trim() || "统一价", locale)}</small>
                    </span>
                    <span className={styles.rankValue}>¥{price(quote.amount, locale)}<small> / {unitName}</small></span>
                  </Link>
                </li>
              ))}
            </ol>
          ) : <p className={styles.empty}>{t("该分组暂无此单位报价", "No quotes in this unit for this group")}</p>}
        </section>

        <section className={styles.card} aria-label={t("可领库存排行", "Claimable stock ranking")}>
          <div className={styles.cardHead}>
            <h3>{t("可领库存排行", "Claimable stock ranking")}</h3>
            <Link href="/claim" className={styles.cardLink}>{t("去领号", "Claim")} <Icon name="arrow" size={12} /></Link>
          </div>
          {stockRanking.length ? (
            <ol className={styles.list}>
              {stockRanking.map((station, index) => (
                <li key={station.id}>
                  <Link href={`/stations/${encodeURIComponent(station.id)}`} className={styles.rankRow}>
                    <span className={styles.rank} data-top={index < 3}>{index + 1}</span>
                    <StationMark stationId={station.id} name={station.name} platform={station.platformTags[0]} iconUrl={station.iconUrl} size={24} />
                    <span className={styles.rankName}><strong>{station.name}</strong></span>
                    <span className={styles.rankValue}>{station.stock.available.toLocaleString(locale)}<small> {t("个", "")}</small></span>
                  </Link>
                </li>
              ))}
            </ol>
          ) : <p className={styles.empty}>{t("该分组暂无可领库存", "No claimable stock in this group")}</p>}
        </section>

        <section className={styles.card} aria-label={t("近期上新与调价", "Recent price changes")}>
          <div className={styles.cardHead}>
            <h3>{t("近期上新与调价", "Recent price changes")}</h3>
            <Link href="/updates?kind=price" className={styles.cardLink}>{t("全部", "All")} <Icon name="arrow" size={12} /></Link>
          </div>
          {recentEvents.length ? (
            <ol className={styles.eventList}>
              {recentEvents.map(event => (
                <li key={event.id}>
                  <Link href={`/updates/${encodeURIComponent(event.id)}`} className={styles.eventRow} data-direction={direction(event.before!, event.after!)}>
                    <span className={styles.eventName}>
                      <strong>{event.stationName}</strong>
                      <small>{displayTier(event.label || "统一价", locale)} · {dateFormat.format(new Date(event.publishedAt))}</small>
                    </span>
                    <span className={styles.eventPrice}>
                      <span>¥{price(event.before!, locale)}</span>
                      <Icon name="arrow" size={12} />
                      <strong>¥{price(event.after!, locale)}</strong>
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          ) : <p className={styles.empty}>{t("该分组暂无调价记录", "No price changes in this group")}</p>}
        </section>
      </div>
    </section>
  );
}

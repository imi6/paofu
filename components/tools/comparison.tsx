"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n";
import { useMarket } from "@/components/portal-frame";
import { StationMark } from "@/components/station-mark";
import { price, statusLabel, stockLabel } from "@/lib/catalog";
import { displayTier, displayUnit } from "@/lib/i18n";
import { groupStationQuotes } from "@/lib/quote-groups";
import type { PublicStation } from "@/lib/types";
import { knownStock, validRate } from "@/lib/visit-changes";
import { money, revenue, unitPrice } from "./calculation";
import styles from "./toolbox.module.css";

const maxAge = 90_000;

export function useQuotes() {
  // /stations publishes the collection status; only the market snapshot carries inventory.
  const { market, refresh, failed } = useMarket();
  const [stations, setStations] = useState<PublicStation[] | null>(null);
  const [state, setState] = useState<"loading" | "fresh" | "failed" | "stale">("loading");
  const [updated, setUpdated] = useState(0);

  useEffect(() => {
    let closed = false;
    let request: AbortController | undefined;
    let expiry = 0;
    let last = 0;
    async function sync() {
      if (request) return;
      const controller = new AbortController();
      request = controller;
      const timeout = window.setTimeout(() => controller.abort(), 12_000);
      try {
        const [response, inventory] = await Promise.all([
          fetch("/api/public/stations", { cache: "no-store", signal: controller.signal }), refresh(),
        ]);
        if (!response.ok) throw new Error();
        const data: { stations: PublicStation[] } = await response.json();
        if (!Array.isArray(data?.stations) || !data.stations.every(s => s?.id && s.name && Array.isArray(s.quotes))) throw new Error();
        if (closed) return;
        setStations(data.stations);
        if (!inventory) throw new Error();
        last = Date.now();
        setUpdated(last);
        setState("fresh");
        window.clearTimeout(expiry);
        expiry = window.setTimeout(() => setState("stale"), maxAge);
      } catch {
        if (!closed) setState("failed");
      } finally {
        window.clearTimeout(timeout);
        request = undefined;
      }
    }
    function resume() {
      if (document.hidden || Date.now() - last < maxAge) return;
      if (last) setState("stale");
      void sync();
    }
    void sync();
    const interval = window.setInterval(sync, 60_000);
    document.addEventListener("visibilitychange", resume);
    return () => {
      closed = true;
      request?.abort();
      window.clearInterval(interval);
      window.clearTimeout(expiry);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [refresh]);

  const rows = useMemo(() => {
    const stocks = new Map(market.stations.map(s => [s.id, s.stock]));
    return (stations ?? market.stations).flatMap(station => (station.quotes ?? []).filter(validRate).map(quote => ({
      station, quote, stock: stocks.get(station.id), tier: displayTier(quote.label?.trim()),
    })));
  }, [stations, market.stations]);
  const platforms = useMemo(() => {
    const seen = new Map<string, { id: string; name: string }>();
    for (const row of rows) if (!seen.has(row.station.id)) seen.set(row.station.id, { id: row.station.id, name: row.station.name });
    return Array.from(seen.values());
  }, [rows]);
  return { rows, platforms, updated, state: failed ? "failed" as const : state };
}

interface ComparisonProps {
  data: ReturnType<typeof useQuotes>;
  stationId: string;
  usage: Parameters<typeof revenue>[0];
  onApply: (amount: string) => void;
}

export function Comparison({ data, stationId, usage, onApply }: ComparisonProps) {
  const { locale, t } = useI18n();
  const { rows, platforms, state, updated } = data;
  const stationName = platforms.find(item => item.id === stationId)?.name ?? "";
  const groups = useMemo(() => groupStationQuotes(rows, stationId), [rows, stationId]);
  const notices = {
    loading: t("正在同步报价与库存…", "Loading rates and availability…"),
    stale: t("数据已过期，刷新后才能代入报价。", "Data is stale. Wait for a refresh to apply a rate."),
    failed: t("行情同步失败，已暂停代入报价。将在一分钟内重试。", "Sync failed. Applying rates is paused until the next update within a minute."),
    fresh: t("每分钟刷新，同一号台内按计价单位分组并按单价降序排名。", "Updated every minute. Quotes are grouped by billing unit and ranked highest first within this platform."),
  };
  return <section className={styles.card}>
    <div className={styles.row}>
      <h2>{t("实时报价与库存比对", "Live rates and availability")}</h2>
      {stationName && <span className={styles.badge}>{stationName}</span>}
    </div>
    <p role="status" className={state === "stale" || state === "failed" ? styles.warning : undefined}>{notices[state]}</p>
    {!groups.length && state !== "loading" && <p>{t("该号台暂无报价，仍可手动输入单价。", "No rates for this platform. You can still enter a unit price manually.")}</p>}
    {groups.map(({ unit, offers }) => {
      const usd = unit === "USD";
      const translated = displayUnit(unit, locale);
      const label = usd ? t("美元 (USD)", "USD") : translated === unit ? unit : `${translated} (${unit})`;
      const items = offers.map(({ station, quote, stock }, index) => {
        const rate = usd ? unitPrice(String(quote.amount)) : null;
        const path = `/stations/${encodeURIComponent(station.id)}`;
        return <li key={`${station.id}:${quote.id}`}>
          <span className={styles.rank}>#{index + 1}</span>
          <div className={styles.station} style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <StationMark stationId={station.id} name={station.name} platform={station.platformTags[0]} iconUrl={station.iconUrl} size={28} />
            <div style={{ display: "grid", gap: 2, minWidth: 0 }}>
              <strong>{station.name}</strong>
              <small>{statusLabel(station.collectionStatus, locale)} · {knownStock(stock) ? stockLabel(stock, locale) : t("库存未知", "Stock unknown")}</small>
            </div>
          </div>
          <div>
            <small>{t("档位价", "Tier rate")}</small>
            <strong>¥{price(quote.amount, locale)} / {translated}</strong>
          </div>
          <div>
            <small>{t("预计收入", "Est. revenue")}</small>
            <strong>{rate ? money(revenue(usage, rate), locale) : usd ? t("超出范围", "Out of range") : t("非 USD 报价", "Not per USD")}</strong>
          </div>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} disabled={state !== "fresh" || !rate}
              onClick={() => { if (state === "fresh" && rate && Date.now() - updated < maxAge) onApply(String(quote.amount)); }}>
              {t("代入测算", "Use rate")}
            </button>
            <Link href={path} aria-label={t(`查看${station.name}详情`, `View ${station.name} details`)}>{t("详情", "Details")} ↗</Link>
          </div>
        </li>;
      });
      return <section key={unit} className={styles.offerGroup}>
        <h3>{t(`计价单位：${label} · 组内排名`, `Billing unit: ${label} · Group ranking`)}</h3>
        <ol className={styles.offers}>{items}</ol>
      </section>;
    })}
  </section>;
}

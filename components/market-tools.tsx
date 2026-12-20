"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n";
import { displayTier, displayUnit } from "@/lib/i18n";
import { estimate } from "@/lib/money";
import type { MarketStation, PricePoint } from "@/lib/portal-types";
import { Icon } from "./portal-icons";
import { SelectDropdown } from "./select-dropdown";
import styles from "./market-tools.module.css";

type CalculatorProps = {
  stations: MarketStation[];
  rate: string;
  stationId?: string;
  quoteId?: string;
};

const usagePresets = ["50", "100", "200", "500", "1000"] as const;

export function Calculator({ stations, rate, stationId, quoteId }: CalculatorProps) {
  const { locale, t } = useI18n();
  const title = t("收益试算", "Earnings calculator");
  const [choice, setChoice] = useState({ stationId, quoteId });
  const [usage, setUsage] = useState("100");
  const [customRate, setCustomRate] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => setChoice({ stationId, quoteId }), [stationId, quoteId]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const available = stations.filter(s => s.quotes.length > 0);
  const station = available.find(s => choice.stationId
    ? s.id === choice.stationId
    : s.quotes.some(q => q.id === choice.quoteId)) ?? available[0];
  const quote = station?.quotes.find(q => q.id === choice.quoteId) ?? station?.quotes[0];
  const exchange = customRate ?? rate;
  const result = quote && estimate(quote.amount, usage, exchange);

  async function copySummary() {
    if (!station || !quote || !result) return;
    const tier = displayTier(quote.label || "统一价", locale);
    const unit = displayUnit(quote.unitText, locale);
    const text = t(
      `${station.name} · ${tier} · ${usage} ${unit} × ¥${quote.amount}/${unit} = ¥${result.cny}（约 ${result.usdt} USDT，参考汇率 ${exchange}）`,
      `${station.name} · ${tier} · ${usage} ${unit} × ¥${quote.amount}/${unit} = ¥${result.cny} (~${result.usdt} USDT @ ${exchange})`,
    );
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch { /* ignore clipboard refusal */ }
  }

  return (
    <section className={styles.panel} aria-label={title}>
      <h2 className={styles.heading}>{title}</h2>
      {!quote ? (
        <p className={styles.empty}>{t("暂无可试算的套餐报价", "No plan prices are available for this calculation.")}</p>
      ) : (
        <>
          <div className={styles.fields}>
            <label>
              {t("号台", "Platform")}
              <SelectDropdown
                ariaLabel={t("号台", "Platform")}
                value={station.id}
                options={available.map(s => ({ value: s.id, label: s.name }))}
                onChange={nextId => setChoice({ stationId: nextId, quoteId: undefined })}
              />
            </label>
            <label>
              {t("套餐与单价", "Plan and unit price")}
              <SelectDropdown
                ariaLabel={t("套餐与单价", "Plan and unit price")}
                value={quote.id}
                options={station.quotes.map(q => ({
                  value: q.id,
                  label: `${displayTier(q.label || "统一价", locale)} · ¥${q.amount}/${displayUnit(q.unitText, locale)}`,
                }))}
                onChange={nextQuoteId => setChoice({ stationId: station.id, quoteId: nextQuoteId })}
              />
            </label>
            <label>
              {t(`用量（${quote.unitText}）`, `Usage (${displayUnit(quote.unitText, locale)})`)}
              <input inputMode="decimal" maxLength={32} value={usage} onChange={e => setUsage(e.target.value)} />
            </label>
            <label>
              {t("汇率（元 / USDT）", "Exchange rate (CNY / USDT)")}
              <input inputMode="decimal" maxLength={32} value={exchange} onChange={e => setCustomRate(e.target.value)} />
            </label>
          </div>
          <div className={styles.presets} role="group" aria-label={t("常用用量快捷填充", "Quick usage presets")}>
            <span className={styles.presetsLabel}>{t("快捷用量", "Quick fill")}</span>
            {usagePresets.map(preset => (
              <button
                key={preset}
                type="button"
                className={styles.presetBtn}
                aria-pressed={usage.trim() === preset}
                onClick={() => setUsage(preset)}
              >
                {preset}
              </button>
            ))}
          </div>
          <div className={styles.rateNote}>
            <span>{t(`参考汇率 ${rate}，修改仅用于本次试算。`, `Reference rate: ${rate}. Changes apply only to this calculation.`)}</span>
            {customRate !== null && <button type="button" onClick={() => setCustomRate(null)}>{t("恢复默认", "Reset to default")}</button>}
          </div>
          <div className={styles.result} role="status" aria-atomic="true">
            {result ? (
              <>
                <div>{t("预估收益（CNY）", "Estimated earnings (CNY)")}<strong>¥{result.cny}</strong></div>
                <div>{t("约合（USDT）", "Approx. value (USDT)")}<strong>{result.usdt}</strong></div>
                <div className={styles.resultFoot}>
                  <span>{t(`按 ¥${quote.amount}/${displayUnit(quote.unitText, locale)} 试算`, `Based on ¥${quote.amount}/${displayUnit(quote.unitText, locale)}`)}</span>
                  <button type="button" className={styles.copyResult} data-copied={copied ? "true" : "false"} onClick={() => void copySummary()}>
                    <Icon name={copied ? "check" : "copy"} size={13} />
                    {copied ? t("已复制", "Copied") : t("复制试算", "Copy estimate")}
                  </button>
                </div>
              </>
            ) : (
              <p className={styles.error}>
                {!estimate(quote.amount, "1", "1")
                  ? t("当前套餐单价无效，请切换套餐。", "This plan’s unit price is invalid. Select another plan.")
                  : t("用量不能为负数，汇率须大于 0。整数最多 12 位，小数最多 6 位。", "Usage cannot be negative. The exchange rate must be greater than 0. Enter up to 12 digits before the decimal point and 6 after it.")}
              </p>
            )}
          </div>
          <p className={styles.note}>
            {t("单价 × 用量为人民币收益，再除以汇率折算 USDT。仅供估算，实际金额以号台结算为准。", "Multiply the unit price by usage to get earnings in CNY, then divide by the exchange rate to convert to USDT. This is an estimate. The platform determines the final payout.")}
          </p>
        </>
      )}
    </section>
  );
}

type TrendProps = { points: PricePoint[]; unit: string; compact?: boolean };
const priceOptions = { minimumFractionDigits: 2, maximumFractionDigits: 4 };
const prices = { "zh-CN": new Intl.NumberFormat("zh-CN", priceOptions), en: new Intl.NumberFormat("en", priceOptions) };
const englishDate = new Intl.DateTimeFormat("en", { timeZone: "Asia/Shanghai", month: "short", day: "numeric", year: "numeric" });

function barTone(days: PricePoint[], index: number): "empty" | "up" | "down" | "flat" {
  const current = days[index]?.amount;
  if (current === null || !Number.isFinite(current)) return "empty";
  for (let i = index - 1; i >= 0; i -= 1) {
    const prev = days[i]?.amount;
    if (prev !== null && Number.isFinite(prev)) {
      if (current > prev) return "up";
      if (current < prev) return "down";
      return "flat";
    }
  }
  return "flat";
}

export function TrendChart({ points, unit, compact = false }: TrendProps) {
  const { locale, t } = useI18n();
  const title = t("七日走势", "7-day activity");
  const [selected, setSelected] = useState<string>();
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const days = points.slice(-7);
  const known = days.filter((p): p is PricePoint & { amount: number } => p.amount !== null && Number.isFinite(p.amount));
  const latest = known.at(-1);
  if (!latest) {
    return compact ? <span className={styles.miniEmpty}>{t("暂无数据", "No data")}</span> : (
      <section className={styles.panel}>
        <h3 className={styles.heading}>{title}</h3>
        <p className={styles.empty}>{t("近七日暂无公开报价", "No public quotes in the last 7 days")}</p>
      </section>
    );
  }

  const values = known.map(p => p.amount);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const firstKnown = known[0];
  const delta = latest.amount - firstKnown.amount;
  const state = known.length === 1
    ? t("新报价", "New quote")
    : low === high
      ? t("报价持平", "Stable")
      : delta > 0
        ? `+¥${prices[locale].format(delta)}`
        : `-¥${prices[locale].format(Math.abs(delta))}`;
  const stateTone = delta > 0 ? "up" : delta < 0 ? "down" : "flat";
  const active = days.find(p => p.date === selected) ?? latest;
  const displayDate = (date: string) => locale === "en" ? englishDate.format(new Date(date)) : date;
  const unitLabel = unit && displayUnit(unit, locale);
  const describe = (p: PricePoint) => p.amount === null || !Number.isFinite(p.amount)
    ? t("暂无报价", "No quote")
    : `¥${prices[locale].format(p.amount)}${unitLabel ? ` / ${unitLabel}` : ""}`;

  const barRatio = (amount: number | null) => {
    if (amount === null || !Number.isFinite(amount)) return 0.3;
    if (low === high) return 0.78;
    return 0.42 + ((amount - low) / (high - low)) * 0.58;
  };

  /* status.openai.com signature vertical pill bars with instant hover popover */
  if (compact) {
    const summary = [title, state, ...known.map(p => `${displayDate(p.date)} ${describe(p)}`)].filter(Boolean).join(t("，", "; "));
    const hoveredDay = hoveredIdx !== null ? days[hoveredIdx] : null;
    return (
      <span
        role="img"
        aria-label={summary}
        className={styles.mini}
        onMouseLeave={() => setHoveredIdx(null)}
      >
        {hoveredDay && (
          <span className={styles.miniTooltip} aria-hidden="true">
            <small>{hoveredDay.date.slice(5).replace("-", "/")}</small>
            <strong>{describe(hoveredDay)}</strong>
          </span>
        )}
        <span className={styles.miniBars} aria-hidden="true">
          {days.map((p, i) => {
            const tone = barTone(days, i);
            const height = `${Math.round(barRatio(p.amount) * 100)}%`;
            return (
              <span
                key={p.date}
                className={styles.pillHit}
                onMouseEnter={() => setHoveredIdx(i)}
              >
                <span
                  className={styles.pill}
                  data-tone={tone}
                  data-hovered={hoveredIdx === i ? "true" : "false"}
                  style={{ height }}
                />
              </span>
            );
          })}
        </span>
        <span className={styles.miniCaption} data-tone={stateTone}>{state}</span>
      </span>
    );
  }

  return (
    <section className={styles.panel} aria-label={title}>
      <div className={styles.chartHead}>
        <h3 className={styles.heading}>{title}</h3>
        <span className={styles.statusPill} data-tone={stateTone}>
          {t(`近 7 日 ${state}`, `7d ${state}`)}
        </span>
      </div>
      <output className={styles.readout}>
        <time dateTime={active.date}>{displayDate(active.date)}</time>
        <strong>{describe(active)}</strong>
      </output>
      <div className={styles.barTrack}>
        {days.map((p, i) => {
          const tone = barTone(days, i);
          const pressed = active.date === p.date;
          const height = `${Math.round(barRatio(p.amount) * 100)}%`;
          return (
            <button
              key={p.date}
              type="button"
              className={styles.barCol}
              aria-label={`${displayDate(p.date)} ${describe(p)}`}
              aria-pressed={pressed}
              onFocus={() => setSelected(p.date)}
              onClick={() => setSelected(p.date)}
              onMouseEnter={() => setSelected(p.date)}
              onKeyDown={e => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                const target = e.key === "ArrowLeft" ? e.currentTarget.previousElementSibling : e.currentTarget.nextElementSibling;
                if (target instanceof HTMLButtonElement) target.focus();
              }}
            >
              <span className={styles.barStage} aria-hidden="true">
                <span className={styles.pillLarge} data-tone={tone} style={{ height }} />
              </span>
              <span className={styles.barDate}>{p.date.slice(5).replace("-", "/")}</span>
            </button>
          );
        })}
      </div>
      <div className={styles.legend}>
        <span><i className={styles.dotFlat} />{t("稳定 / 报价日", "Quoted / stable")}</span>
        <span><i className={styles.dotUp} />{t("上调", "Increased")}</span>
        <span><i className={styles.dotDown} />{t("下调", "Decreased")}</span>
        <span><i className={styles.dotEmpty} />{t("无报价", "No quote")}</span>
      </div>
      <p className={styles.note}>
        {t("北京时间 · 悬停、点按日期或用左右方向键查看每日报价。", "Beijing time · Hover, click, or use left/right arrow keys to inspect each day.")}
      </p>
    </section>
  );
}

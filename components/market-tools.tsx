"use client";

import { useEffect, useId, useState } from "react";
import { useI18n } from "@/components/i18n";
import { displayTier, displayUnit } from "@/lib/i18n";
import { estimate } from "@/lib/money";
import { formatPrice } from "@/lib/price-display";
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

const usagePresets = ["100", "500", "1000", "5000", "10000"] as const;

export function Calculator({ stations, rate, stationId, quoteId }: CalculatorProps) {
  const { locale, t } = useI18n();
  const title = t("收益试算", "Earnings calculator");
  const [choice, setChoice] = useState({ stationId, quoteId });
  const [usage, setUsage] = useState("1000");
  const [customRate, setCustomRate] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => setChoice({ stationId, quoteId }), [stationId, quoteId]);
  useEffect(() => { setCustomRate(null); }, [stationId]);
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
  const stationRate = station?.rate ?? rate;
  const exchange = customRate ?? stationRate;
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
                onChange={nextId => { setChoice({ stationId: nextId, quoteId: undefined }); setCustomRate(null); }}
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
            <span>{t(`号台参考汇率 ${stationRate}，修改仅用于本次试算。`, `Platform reference rate: ${stationRate}. Changes apply only to this calculation.`)}</span>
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
const englishDate = new Intl.DateTimeFormat("en", { timeZone: "Asia/Shanghai", month: "short", day: "numeric", year: "numeric" });

// Anchor the week to the last Beijing calendar date, not the browser's clock.
// A missing day gets a slot but never inherits a neighbouring price.
function chartWeek(points: PricePoint[]): PricePoint[] {
  const end = Date.parse(points.at(-1)?.date ?? "");
  if (!Number.isFinite(end)) return [];
  const byDate = new Map(points.map(p => [p.date, p.amount]));
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(end - (6 - i) * 86_400_000).toISOString().slice(0, 10);
    const amount = byDate.get(date) ?? null;
    return { date, amount: Number.isFinite(amount) ? amount : null };
  });
}

function pricePlot(days: PricePoint[], low: number, high: number) {
  // Round the axis, not the observations. Leave headroom and keep flat prices centred.
  const halfRange = (high - low) / 2;
  const target = Math.max(0.0001, halfRange ? halfRange * 1.1 : Math.abs(high) * 0.05);
  const increment = Math.max(0.0001, 10 ** Math.floor(Math.log10(target)) / 2);
  const centre = low + halfRange;
  const rounded = halfRange ? Math.round(centre / increment) * increment : centre;
  const step = Math.ceil((target + Math.abs(rounded - centre)) / increment) * increment;
  const middle = low > 0 ? Math.max(step, rounded) : rounded;
  const ticks = [middle + step, middle, middle - step];
  const runs: { index: number; amount: number; x: number; y: number }[][] = [];
  days.forEach(({ amount }, index) => {
    if (amount === null) return;
    const x = (index + 0.5) * 100 / days.length;
    const y = 50 + (middle - amount) * 50 / step;
    if (!index || days[index - 1].amount === null) runs.push([]);
    runs[runs.length - 1].push({ index, amount, x, y });
  });
  return { ticks, runs };
}

function smoothSvgPath(coords: { x: number; y: number }[]): string {
  if (!coords.length) return "";
  if (coords.length === 1) {
    const p = coords[0];
    return `M 4 ${p.y.toFixed(2)} L 128 ${p.y.toFixed(2)}`;
  }
  let d = `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
  for (let i = 1; i < coords.length; i += 1) {
    const prev = coords[i - 1];
    const curr = coords[i];
    const cx = ((prev.x + curr.x) / 2).toFixed(2);
    d += ` C ${cx} ${prev.y.toFixed(2)}, ${cx} ${curr.y.toFixed(2)}, ${curr.x.toFixed(2)} ${curr.y.toFixed(2)}`;
  }
  return d;
}

export function TrendChart({ points, unit, compact = false }: TrendProps) {
  const { locale, t } = useI18n();
  const title = compact ? t("七日走势", "7-day activity") : t("近 7 日走势", "7-day price trend");
  const gradientId = useId();
  const [selected, setSelected] = useState<string>();
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const days = compact ? points.slice(-7) : chartWeek(points);
  const known = days.filter((p): p is PricePoint & { amount: number } => p.amount !== null && Number.isFinite(p.amount));
  const latest = known.at(-1);
  if (!latest) {
    return compact ? <span className={styles.miniEmpty}>{t("暂无数据", "No data")}</span> : (
      <section className={`${styles.panel} ${styles.trend}`} aria-label={title}>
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
  const price = (amount: number) => `¥${formatPrice(amount, locale)}`;
  const displayDate = (date: string) => locale === "en" ? englishDate.format(new Date(date)) : date;
  const unitLabel = unit && displayUnit(unit, locale);
  const describe = (p: PricePoint) => p.amount === null || !Number.isFinite(p.amount)
    ? t("暂无报价", "No quote")
    : `${price(p.amount)}${unitLabel ? ` / ${unitLabel}` : ""}`;

  if (compact) {
    const state = known.length === 1
      ? t("新报价", "New quote")
      : low === high
        ? t("报价持平", "Stable")
        : `${delta > 0 ? "+" : "-"}${price(Math.abs(delta))}`;
    const stateTone = delta < 0 ? "down" : "up";
    const summary = [title, state, ...known.map(p => `${displayDate(p.date)} ${describe(p)}`)].filter(Boolean).join(t("，", "; "));
    const hoveredDay = hoveredIdx !== null ? days[hoveredIdx] : null;

    const W = 132;
    const H = 38;
    const padX = 5;
    const topY = 7;
    const botY = H - 8;
    const knownWithIdx = days
      .map((p, idx) => ({ idx, amount: p.amount }))
      .filter((p): p is { idx: number; amount: number } => p.amount !== null && Number.isFinite(p.amount));
    const span = Math.max(knownWithIdx.length - 1, 1);
    const coords: { idx: number; x: number; y: number }[] = knownWithIdx.map((p, kIdx) => {
      const x = knownWithIdx.length === 1 ? W / 2 : padX + (kIdx / span) * (W - padX * 2);
      const norm = low === high ? 0.54 : (p.amount - low) / (high - low);
      const y = botY - norm * (botY - topY);
      return { idx: p.idx, x, y };
    });

    const linePath = smoothSvgPath(coords);
    const firstX = coords.length === 1 ? 4 : coords[0].x;
    const lastX = coords.length === 1 ? 128 : coords[coords.length - 1].x;
    const areaPath = linePath ? `${linePath} L ${lastX.toFixed(2)} ${H} L ${firstX.toFixed(2)} ${H} Z` : "";
    const activeCoord = hoveredIdx !== null ? coords.find(c => c.idx === hoveredIdx) : undefined;

    return (
      <span
        role="img"
        aria-label={summary}
        className={styles.mini}
        data-tone={stateTone}
        onMouseLeave={() => setHoveredIdx(null)}
      >
        {hoveredDay && (
          <span className={styles.miniTooltip} aria-hidden="true">
            <small>{hoveredDay.date.slice(5).replace("-", "/")}</small>
            <strong>{describe(hoveredDay)}</strong>
          </span>
        )}
        <svg className={styles.miniSvg} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {activeCoord && (
            <circle
              cx={activeCoord.x}
              cy={activeCoord.y}
              r="3.2"
              fill="var(--color-surface)"
              stroke="currentColor"
              strokeWidth="2"
            />
          )}
        </svg>
        <span className={styles.miniHitRow} aria-hidden="true">
          {days.map((p, i) => (
            <span
              key={p.date}
              className={styles.miniHitCell}
              onMouseEnter={() => setHoveredIdx(i)}
            />
          ))}
        </span>
      </span>
    );
  }

  const change = known.length > 1 && firstKnown.amount > 0 ? delta / firstKnown.amount : null;
  const active = hoveredIdx === null ? days.find(p => p.date === selected) : days[hoveredIdx];
  const { ticks, runs } = pricePlot(days, low, high);
  const dots = runs.flat();
  const first = dots[0];
  const last = dots[dots.length - 1];
  const ends = first === last ? [first] : [first, last];

  return (
    <section className={`${styles.panel} ${styles.trend}`} aria-label={title}>
      <div className={styles.chartHead}>
        <h3 className={styles.heading}>{title}</h3>
        <span className={styles.change}>
          {t("区间涨跌幅", "Period change")}
          <strong data-tone={!change ? "flat" : change > 0 ? "up" : "down"}>
            {change === null ? "—" : change.toLocaleString(locale, {
              style: "percent", signDisplay: "exceptZero", minimumFractionDigits: 2, maximumFractionDigits: 2,
            })}
          </strong>
        </span>
      </div>
      <div className={styles.chartMeta}>
        <output aria-atomic="true">
          {active ? (
            <span className={styles.readout}>{displayDate(active.date)} <strong>{describe(active)}</strong></span>
          ) : `${displayDate(days[0].date)} – ${displayDate(days[6].date)}`}
        </output>
        <span>{t(`有效 ${known.length} 天`, `${known.length} ${known.length === 1 ? "day" : "days"} quoted`)}</span>
      </div>
      <div className={styles.chartFrame}>
        <div className={styles.ticks} aria-hidden="true">
          {ticks.map((tick, i) => <span key={i}>{price(tick)}</span>)}
        </div>
        <div className={styles.plot} onMouseLeave={() => setHoveredIdx(null)}>
          {days.map((day, i) => (
            <button
              key={day.date}
              className={styles.day}
              type="button"
              aria-label={`${displayDate(day.date)} ${describe(day)}`}
              aria-pressed={selected === day.date}
              data-active={active === day}
              onMouseEnter={() => setHoveredIdx(i)}
              onFocus={() => { setHoveredIdx(null); setSelected(day.date); }}
              onBlur={() => setSelected(undefined)}
              onClick={() => setSelected(day.date)}
              onKeyDown={e => {
                if (e.key === "Escape") {
                  setSelected(undefined);
                  setHoveredIdx(null);
                  return;
                }
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                const target = e.key === "ArrowLeft" ? e.currentTarget.previousElementSibling : e.currentTarget.nextElementSibling;
                if (target instanceof HTMLButtonElement) target.focus();
              }}
            >
              {day.date.slice(5).replace("-", "/")}
            </button>
          ))}
          <div className={styles.graph} aria-hidden="true">
            <svg width="100%" height="100%">
              {ticks.map((_, i) => (
                <line key={i} x1="0" x2="100%" y1={`${i * 50}%`} y2={`${i * 50}%`} stroke="var(--color-line)" strokeDasharray="4 4" />
              ))}
              {/* Scale only paths. Circles keep their pixel radius at every aspect ratio. */}
              <svg viewBox="0 0 100 100" preserveAspectRatio="none">
                <defs>
                  <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                    <stop stopColor="currentColor" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {runs.map(run => {
                  if (run.length < 2) return null;
                  const path = smoothSvgPath(run);
                  return (
                    <g key={run[0].index}>
                      <path d={`${path} V100 H${run[0].x} Z`} fill={`url(#${gradientId})`} />
                      <path d={path} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    </g>
                  );
                })}
              </svg>
              {dots.map(({ index, x, y }) => (
                <circle key={index} cx={`${x}%`} cy={`${y}%`} r={active === days[index] ? 4.5 : 3.4} fill="var(--color-surface)" stroke="currentColor" strokeWidth="1.9" />
              ))}
            </svg>
            {ends.map(({ index, amount, x, y }, i) => {
              // Adjacent endpoints need labels on opposite sides of the line.
              const close = last.index - first.index <= 2;
              const neighbor = i ? dots.at(-2) : dots[1];
              const below = close ? (i === 0) === (first.y > last.y) : neighbor && y > neighbor.y;
              return (
                <span
                  key={index}
                  className={styles.endpoint}
                  data-below={below}
                  style={{ left: `${x}%`, top: `${y}%`, translate: `clamp(-${x}cqw, -50%, calc(${100 - x}cqw - 100%))` }}
                >{price(amount)}</span>
              );
            })}
          </div>
        </div>
      </div>
      <div className={styles.extremes}>
        <span>{t("区间最高", "Period high")} <strong>{price(high)}</strong></span>
        <span>{t("区间最低", "Period low")} <strong>{price(low)}</strong></span>
      </div>
    </section>
  );
}

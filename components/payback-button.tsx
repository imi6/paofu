"use client";

import { useId, useRef, useState } from "react";
import { useI18n } from "@/components/i18n";
import { Icon } from "@/components/portal-icons";
import { StationMark } from "@/components/station-mark";
import { displayTier, displayUnit } from "@/lib/i18n";
import { estimatePayback } from "@/lib/payback";
import { formatPrice } from "@/lib/price-display";
import type { MarketStation } from "@/lib/portal-types";
import styles from "./payback-button.module.css";

export function PaybackButton({ station, quoteId }: { station: MarketStation; quoteId?: string }) {
  const { t } = useI18n();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const title = t("回本测算", "Payback calculator");
  const unavailable = t("暂无有效报价，无法测算。", "No valid rates available for this estimate.");
  const quotes = station.quotes.filter(q => q.unitText?.trim() && estimatePayback(q.amount, "1", "1", ""));

  return (
    <>
      <button
        type="button" ref={trigger} className="pf-btn pf-secondary"
        aria-haspopup="dialog" aria-controls={id} disabled={!quotes.length}
        aria-describedby={!quotes.length ? `${id}-empty` : undefined}
        onClick={() => { setOpen(true); dialog.current?.showModal(); }}
      >
        <Icon name="calculator" size={14} />{title}
      </button>
      {!quotes.length && <small id={`${id}-empty`} className={styles.note}>{unavailable}</small>}
      <dialog
        ref={dialog} id={id} className="pf-dialog pf-calc-dialog"
        aria-labelledby={`${id}-title`} aria-describedby={`${id}-station ${id}-note`}
        onClick={e => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
        onClose={() => { setOpen(false); trigger.current?.focus(); }}
      >
        <div className={styles.panel}>
          <div className={styles.heading}>
            <div>
              <h2 id={`${id}-title`}>{title}</h2>
              <p id={`${id}-station`} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <StationMark stationId={station.id} name={station.name} platform={station.platformTags[0]} iconUrl={station.iconUrl} size={20} />
                <span>{station.name}</span>
              </p>
            </div>
            <button type="button" className="pf-iconbtn" aria-label={t("关闭回本测算", "Close payback calculator")} onClick={() => dialog.current?.close()}>
              <Icon name="close" />
            </button>
          </div>
          {open && (quotes.length ? (
            <PaybackFields key={station.id} quotes={quotes} quoteId={quoteId} />
          ) : <p role="status">{unavailable}</p>)}
          <p id={`${id}-note`} className={styles.note}>
            {t("按未舍入的日净收益测算，回本天数向上取整。结果仅供估算，不影响账单。", "Payback uses unrounded daily net earnings and rounds up to whole days. This estimate does not affect your bills.")}
          </p>
        </div>
      </dialog>
    </>
  );
}

function PaybackFields({ quotes, quoteId }: { quotes: MarketStation["quotes"]; quoteId?: string }) {
  const { locale, t } = useI18n();
  const hint = useId();
  const [tier, setTier] = useState(quoteId);
  const [cost, setCost] = useState("");
  const [dailyUsage, setDailyUsage] = useState("");
  const [dailyCost, setDailyCost] = useState("");
  const quote = quotes.find(q => q.id === tier) ?? quotes[0];
  const unit = displayUnit(quote.unitText, locale);
  const result = estimatePayback(quote.amount, cost, dailyUsage, dailyCost);

  // Isolate malformed entries without duplicating the estimator's decimal rules.
  const badCost = !result && cost !== "" && !estimatePayback(quote.amount, cost, "1", "");
  const badUsage = !result && dailyUsage !== "" && !estimatePayback(quote.amount, "0", dailyUsage, "");
  const badExtra = !result && dailyCost !== "" && !estimatePayback(quote.amount, "0", "1", dailyCost);
  const invalid = badCost || badUsage || badExtra;
  const noPayback = result?.days === null;

  const net = result?.dailyNet;
  let message = t("填写投入成本和每日用量即可测算。", "Enter your upfront cost and daily usage for an estimate.");
  if (invalid) {
    message = t("成本不能为负，日用量须大于 0。整数最多 12 位，成本最多 4 位小数，用量最多 6 位小数。", "Costs must be nonnegative and usage must be positive. Use up to 12 whole digits and up to 4 decimal places for costs or 6 for usage.");
  } else if (noPayback) {
    message = t("日净收益为零或负数，按当前用量无法回本。", "Daily net earnings are zero or negative. You won’t break even at this usage level.");
  } else if (result) {
    message = t("日净收益 = 日收入 − 每日额外成本。", "Daily net earnings = daily revenue − extra daily cost.");
  }

  return (
    <>
      <div className={styles.fields}>
        <label>
          {t("报价档位", "Rate tier")}
          <select value={quote.id} disabled={quotes.length === 1} onChange={e => setTier(e.target.value)}>
            {quotes.map(q => <option key={q.id} value={q.id}>{displayTier(q.label, locale)} · {displayUnit(q.unitText, locale)}</option>)}
          </select>
        </label>
        <div className={styles.price}>
          {t("结算单价", "Unit price")}
          <div><strong>¥{formatPrice(Number(quote.amount), locale)}</strong> / {unit}</div>
        </div>
        <label className={styles.investment}>
          {t("一次性投入成本（人民币元）", "Upfront cost (CNY)")}
          <input required inputMode="decimal" autoComplete="off" maxLength={32} placeholder={t("如 1000", "e.g. 1000")}
            value={cost} onChange={e => setCost(e.target.value)} aria-invalid={badCost} aria-describedby={badCost ? hint : undefined} />
        </label>
        <label>
          {t(`预计每日用量（${unit}）`, `Daily usage (${unit})`)}
          <input required inputMode="decimal" autoComplete="off" maxLength={32} placeholder={t("如 50", "e.g. 50")}
            value={dailyUsage} onChange={e => setDailyUsage(e.target.value)} aria-invalid={badUsage} aria-describedby={badUsage ? hint : undefined} />
        </label>
        <label>
          {t("每日额外成本（元，选填）", "Extra daily cost (CNY, optional)")}
          <input inputMode="decimal" autoComplete="off" maxLength={32} placeholder="0"
            value={dailyCost} onChange={e => setDailyCost(e.target.value)} aria-invalid={badExtra} aria-describedby={badExtra ? hint : undefined} />
        </label>
      </div>
      <div className={styles.results} role="status" aria-atomic="true" data-loss={result ? noPayback : undefined}>
        <dl>
          <div>
            <dt>{t("日收入", "Daily revenue")}</dt>
            <dd>{result ? `¥${result.dailyRevenue}` : "—"}</dd>
          </div>
          <div>
            <dt>{t("日净收益", "Daily net earnings")}</dt>
            <dd className={styles.net}>{!net ? "—" : net.startsWith("-") ? `-¥${net.slice(1)}` : `¥${net}`}</dd>
          </div>
          <div>
            <dt>{t("预计回本天数", "Payback period")}</dt>
            <dd>{result && result.days !== null ? t(`${result.days} 天`, `${result.days} ${result.days === "1" ? "day" : "days"}`) : "—"}</dd>
          </div>
          <div>
            <dt>{t("所需累计用量", `Break-even usage (${unit})`)}</dt>
            <dd>{result && result.usage !== null ? t(`${result.usage} ${unit}`, result.usage) : "—"}</dd>
          </div>
        </dl>
        <p id={hint} className={invalid || noPayback ? styles.error : undefined}>{message}</p>
      </div>
    </>
  );
}

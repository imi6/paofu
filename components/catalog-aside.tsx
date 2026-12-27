"use client";

import Link from "next/link";
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useI18n } from "@/components/i18n";
import { displayTier, displayUnit } from "@/lib/i18n";
import { estimate } from "@/lib/money";
import { formatPrice } from "@/lib/price-display";
import { validRate } from "@/lib/visit-changes";
import { CommunityStats } from "./community-stats";
import { useMarket } from "./portal-frame";
import { Icon } from "./portal-icons";

function useSettlementInfo() {
  const { market: { rate } } = useMarket();
  const { t } = useI18n();
  return {
    calculation: t(`按对应档位的单价乘以已核定用量得到人民币金额，再除以参考汇率（当前为 ${rate}）折算 USDT。试算仅供参考，请以账单为准。`, `Multiply your verified usage by the unit rate for your tier to get the amount in CNY. Divide that amount by the reference exchange rate (currently ${rate}) to get USDT. The calculator gives an estimate only. Check your bill for the final amount.`),
    status: t("待核表示还在核对用量，并不等于用量为零。已核算表示金额已确认，只有登记付款回执后才显示已付。", "Pending means your usage is still being verified, not that it’s zero. Once the amount is confirmed, your bill is marked as calculated. It only shows as paid after the payment receipt is recorded."),
  };
}

export function CatalogAside({ header }: { header?: ReactNode }) {
  const { market: { rate, stations } } = useMarket();
  const { locale, t } = useI18n();
  const [usdAmount, setUsdAmount] = useState(10000);
  const [currency, setCurrency] = useState<"USDT" | "RMB">("USDT");
  const [sourceKey, setSourceKey] = useState("");

  const sources = useMemo(() => (stations ?? []).flatMap(station =>
    (station.quotes ?? []).filter(validRate).map(quote => ({
      key: `${station.id}:${quote.id}`,
      stationName: station.name,
      stationRate: station.rate ?? rate,
      quote,
    }))), [stations, rate]);
  const source = sources.find(item => item.key === sourceKey) ?? sources[0];
  const effectiveRate = source?.stationRate ?? rate;
  const parsedRate = useMemo(() => {
    const n = Number(effectiveRate);
    return Number.isFinite(n) && n > 0 ? n : 6.7;
  }, [effectiveRate]);
  const unitPrice = source ? String(source.quote.amount) : "";
  const priceText = source ? formatPrice(Number(source.quote.amount), locale) : "0.00";
  const unitText = source ? displayUnit(source.quote.unitText, locale) : t("刀", "USD");
  const result = source ? estimate(unitPrice, String(usdAmount), String(parsedRate)) : null;

  const rmbTotal = result ? Number(result.cny) : 0;
  const usdtTotal = result ? Number(result.usdt) : 0;

  const formatMoney = (val: number) =>
    val.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const minUsd = 100;
  const maxUsd = 50000;
  const sliderPct = Math.max(0, Math.min(100, ((usdAmount - minUsd) / (maxUsd - minUsd)) * 100));
  const sliderStyle = { "--slider-pct": `${sliderPct.toFixed(2)}%` } as CSSProperties;

  return (
    <aside className="pf-aside" aria-label={t("收益试算与社区数据", "Earnings calculator and community stats")}>
      {header}
      <section className="pf-box pf-inline-calc" aria-label={t("收益试算", "Earnings calculator")}>
        <div className="pf-inline-calc-head">
          <div className="pf-inline-calc-title">
            <Icon name="calculator" size={16} />
            <h2>{t("收益试算", "Earnings calculator")}</h2>
          </div>
          <p>{t("预计跑量收益与汇率换算", "Estimated volume payout & FX conversion")}</p>
        </div>

        {sources.length > 0 && (
          <div className="pf-inline-calc-source">
            <select
              aria-label={t("选择号台与单价", "Select platform and unit price")}
              value={source?.key ?? ""}
              onChange={event => setSourceKey(event.target.value)}
            >
              {sources.map(item => (
                <option key={item.key} value={item.key}>
                  {`${item.stationName} · ${displayTier(item.quote.label || "统一价", locale)} · ¥${formatPrice(Number(item.quote.amount), locale)}/${displayUnit(item.quote.unitText, locale)}`}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="pf-inline-calc-sliderwrap">
          <div className="pf-inline-calc-row">
            <span>{t("预估跑量额度 (USD)", "Est. volume (USD)")}</span>
            <strong>${usdAmount.toLocaleString(locale)}</strong>
          </div>
          <input
            type="range"
            className="pf-range-slider"
            style={sliderStyle}
            min={minUsd}
            max={maxUsd}
            step={100}
            value={usdAmount}
            aria-label={t("预估跑量额度", "Estimated volume")}
            onChange={e => setUsdAmount(Number(e.target.value))}
          />
        </div>

        <div className="pf-inline-calc-seg" role="group" aria-label={t("结算币种展示", "Settlement currency")}>
          <button
            type="button"
            aria-pressed={currency === "USDT"}
            onClick={() => setCurrency("USDT")}
          >
            {t("USDT 结算", "USDT settle")}
          </button>
          <button
            type="button"
            aria-pressed={currency === "RMB"}
            onClick={() => setCurrency("RMB")}
          >
            {t("RMB 结算", "RMB settle")}
          </button>
        </div>

        <div className="pf-inline-calc-result" role="status" aria-atomic="true">
          {currency === "USDT" ? (
            <>
              <strong className="pf-inline-calc-main">{formatMoney(usdtTotal)} USDT</strong>
              <span className="pf-inline-calc-sub">¥{formatMoney(rmbTotal)} RMB</span>
            </>
          ) : (
            <>
              <strong className="pf-inline-calc-main">¥{formatMoney(rmbTotal)} RMB</strong>
              <span className="pf-inline-calc-sub">{t(`人民币直结 · 约 ${formatMoney(usdtTotal)} USDT`, `Direct CNY · ~${formatMoney(usdtTotal)} USDT`)}</span>
            </>
          )}
          <small className="pf-inline-calc-formula">
            {t(
              `换算公式: $${usdAmount.toLocaleString(locale)} ÷ ¥${parsedRate} × ¥${priceText}/${unitText}`,
              `Formula: $${usdAmount.toLocaleString(locale)} ÷ ¥${parsedRate} × ¥${priceText}/${unitText}`,
            )}
          </small>
          <small className="pf-inline-calc-note">
            {currency === "USDT"
              ? t("24H 实时保量结算", "24H live volume settlement")
              : t("支持收款码人民币实时结算", "Direct CNY QR payout supported")}
          </small>
        </div>

        <Link href="/claim" className="pf-btn pf-inline-calc-cta">
          <span>{t("立即领号开始跑量", "Claim a seat & start running")}</span>
        </Link>
      </section>

      <CommunityStats compact />
    </aside>
  );
}

export function Questions() {
  const settlement = useSettlementInfo();
  const { t } = useI18n();
  const faq = [
    [
      t("有号可领就代表号台在收量吗？", "Does an available seat mean the platform is accepting usage?"),
      t("不是。可领数量指本站尚未分配的账号，收量状态由号台单独维护。领号前请核对号型、模型要求和最新公告。", "No. The count shows how many seats this site has yet to assign. Each platform manages its own intake status. Before claiming a seat, check the account type, model requirements and latest notices."),
      "/claim", t("查看领号状态", "Check seat availability"),
    ],
    [
      t("号台公告会影响结算单价吗？", "Do platform notices affect the rate I’m paid?"),
      t("公告只说明业务变化。结算价以团队公布的报价为准，历史账单保留当时记录的单价和汇率。", "Notices only describe operational changes. The team’s published rates determine your payout. Past bills keep the unit and exchange rates recorded at the time."),
      "/updates?kind=price", t("查看调价", "View rate changes"),
    ],
    [
      t("用量如何折算为人民币和 USDT？", "How is usage converted to CNY and USDT?"),
      settlement.calculation,
      "/bills", t("核对账单", "Check your bills"),
    ],
    [
      t("有了用量，为什么还没收到款？", "Why haven’t I been paid for my recorded usage?"),
      settlement.status,
      "/bills", t("查看账单状态", "Check bill status"),
    ],
  ];
  return (
    <section className="pf-box pf-faq">
      <h2>{t("常见问题", "Frequently asked questions")}</h2>
      {faq.map(([question, answer, href, action], index) => (
        <details key={index}>
          <summary>{question}<Icon name="chevronDown" size={16} /></summary>
          <p>{answer} <Link className="pf-textlink" href={href}>{action} <Icon name="arrow" size={14} /></Link></p>
        </details>
      ))}
    </section>
  );
}

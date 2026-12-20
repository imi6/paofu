"use client";

import Link from "next/link";
import { beijing, price } from "@/lib/catalog";
import { displayTier, localizeEvent } from "@/lib/i18n";
import { useI18n } from "@/components/i18n";
import { CommunityStats } from "./community-stats";
import { useMarket } from "./portal-frame";
import { Icon } from "./portal-icons";
import { StationMark } from "./station-mark";

function useSettlementInfo() {
  const { market: { rate } } = useMarket();
  const { t } = useI18n();
  return {
    calculation: t(`按对应档位的单价乘以已核定用量得到人民币金额，再除以参考汇率（当前为 ${rate}）折算 USDT。试算仅供参考，请以账单为准。`, `Multiply your verified usage by the unit rate for your tier to get the amount in CNY. Divide that amount by the reference exchange rate (currently ${rate}) to get USDT. The calculator gives an estimate only. Check your bill for the final amount.`),
    status: t("待核表示还在核对用量，并不等于用量为零。已核算表示金额已确认，只有登记付款回执后才显示已付。", "Pending means your usage is still being verified, not that it’s zero. Once the amount is confirmed, your bill is marked as calculated. It only shows as paid after the payment receipt is recorded."),
  };
}

export function CatalogAside({ availableCount, totalSeats }: { availableCount: number; totalSeats: number }) {
  const { market: { events }, calculate } = useMarket();
  const { locale, t } = useI18n();
  const settlement = useSettlementInfo();
  const notices = events.filter(e => e.kind === "notice").length;
  const recent = events.slice(0, 5).map(event => localizeEvent(event, locale));
  return (
    <aside className="pf-aside" aria-label={t("快捷工具和动态", "Quick tools and updates")}>
      <section className="pf-box pf-updates">
        <dl className="pf-aside-stats">
          <div><dt>{t("当前可领取号台", "Open platforms")}</dt><dd>{availableCount.toLocaleString(locale)}</dd></div>
          <div><dt>{t("全站可领取席位", "Available seats")}</dt><dd>{totalSeats.toLocaleString(locale)}</dd></div>
        </dl>
        <div className="pf-aside-head">
          <div className="pf-aside-titlewrap">
            <span className="pf-section-kicker">NEWS</span>
            <h2>{t("近期动态", "Recent updates")}</h2>
          </div>
          <Link className="pf-textlink pf-view-all" href="/updates">
            {t("VIEW ALL", "VIEW ALL")} <Icon name="arrow" size={13} />
          </Link>
        </div>
        {recent.length ? (
          <ul>
            {recent.map(e => (
              <li key={e.id}>
                <Link href={`/updates/${encodeURIComponent(e.id)}`}>
                  <span className="pf-update-bar" data-kind={e.kind} aria-hidden="true" />
                  <StationMark stationId={e.stationId} name={e.stationName} size={26} className="pf-update-icon" />
                  <div className="pf-update-body">
                    <div className="pf-update-meta">
                      <span className={e.kind === "notice" ? "pf-tag-notice" : ""}>
                        {e.kind === "price" ? t("团队调价", "Rate change") : t("号台公告", "Notice")}
                      </span>
                      <time dateTime={e.publishedAt}>{beijing(e.publishedAt, locale)}</time>
                    </div>
                    <p>
                      {e.kind === "price" && e.before && e.after
                        ? <>{e.stationName} · {displayTier(e.label || "统一价", locale)}{t("　", " ")}¥{price(e.before, locale)} → <b>¥{price(e.after, locale)}</b></>
                        : e.title}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="pf-muted">{t("暂无调价记录或近期公告。关注号台后，可在「我的关注」集中查看动态。", "No recent rate changes or notices. Follow platforms to track their updates.")}</p>
        )}
        <Link className="pf-notices" href="/updates?kind=notice">
          <Icon name="calendar" size={14} />
          {t(`近 24 小时 · ${notices} 条公告`, `Last 24 hours · ${notices} ${notices === 1 ? "notice" : "notices"}`)}
          <Icon name="right" size={13} />
        </Link>
      </section>

      <CommunityStats compact />

      <div className="pf-estimator">
        <div className="pf-estimator-head">
          <span className="pf-section-kicker">CALCULATOR</span>
          <h2>{t("收益试算", "Earnings calculator")}</h2>
        </div>
        <p>{t("按当前公开单价、套餐与参考汇率预估人民币与 USDT 应结金额。", "Estimate CNY and USDT payouts using live rates and reference exchange rate.")}</p>
        <button className="pf-kougei-cta" type="button" onClick={() => calculate()}>
          <span>{t("打开试算器", "Open calculator")}</span>
          <Icon name="arrow" size={15} />
        </button>
      </div>

      <nav className="pf-box pf-tools" aria-label={t("常用入口", "Quick links")}>
        <Link href="/bills"><Icon name="bill" size={15} />{t("我的账单", "My Bills")}<Icon name="right" size={14} /></Link>
        <Link href="/updates?followed=1"><Icon name="star" size={15} />{t("关注动态", "Following updates")}<Icon name="right" size={14} /></Link>
        <Link href="/partner"><Icon name="grid" size={15} />{t("号台合作", "Partnerships")}<Icon name="upRight" size={14} /></Link>
        <details className="pf-settlement">
          <summary><Icon name="bill" size={15} />{t("结算与账单说明", "Settlement and billing")}<Icon name="chevronDown" size={14} /></summary>
          <p>{settlement.calculation}</p>
          <p>{settlement.status}</p>
          <Link href="/bills">{t("核对账单", "Check your bills")}<Icon name="arrow" size={14} /></Link>
        </details>
      </nav>
    </aside>
  );
}

export function Questions() {
  const settlement = useSettlementInfo();
  const { t } = useI18n();
  const faq = [
    [
      t("有号可领就代表号台在收量吗？", "Does an available seat mean the platform is accepting usage?"),
      t("不是。可领数量指本站尚未分配的席位，收量状态由号台单独维护。领号前请核对号型、模型要求和最新公告。", "No. The count shows how many seats this site has yet to assign. Each platform manages its own intake status. Before claiming a seat, check the account type, model requirements and latest notices."),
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

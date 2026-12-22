import Link from "next/link";
import { billTime, getMemberBills } from "@/lib/billing";
import { getSnapshots } from "@/lib/external-snapshots";
import type { ExternalSummary } from "@/lib/external-summary";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { statementTotals } from "../bills/statement";
import styles from "./account-overview.module.css";

const platforms = [
  { provider: "apihub", name: "APIHub" },
  { provider: "bykey", name: "ByKey" },
  { provider: "119", name: "119" },
] as const satisfies readonly { provider: ExternalSummary["provider"]; name: string }[];

async function billingSummary(memberId: string) {
  const bills = (await getMemberBills(memberId)).filter(bill => bill.memberId === memberId);
  return {
    due: statementTotals(bills, "verified").cny,
    pending: bills.filter(bill => bill.status === "pending").length,
    paid: statementTotals(bills, "paid").cny,
  };
}

export async function AccountOverview({ memberId, english }: { memberId: string; english: boolean }) {
  const t = (zh: string, en: string) => english ? en : zh;
  const [summary, snapshots] = await Promise.all([
    billingSummary(memberId).catch(() => null),
    getSnapshots(memberId).catch(() => null),
  ]);

  return (
    <div className={styles.overview}>
      <section className={styles.card}>
        <div className={styles.heading}>
          <h2>{t("本站已核待付", "Verified amount due on this site")}</h2>
          <Link href="/bills">{t("查看账单", "View bills")}</Link>
        </div>
        {summary ? <>
          <strong className={styles.due}>¥{summary.due}</strong>
          <dl className={styles.metrics}>
            <div>
              <dt>{t("待核笔数", "Bills under review")}</dt>
              <dd>{summary.pending}{!english && " 笔"}</dd>
            </div>
            <div>
              <dt>{t("已登记付款金额", "Payments recorded")}</dt>
              <dd>¥{summary.paid}</dd>
            </div>
          </dl>
        </> : <p className={styles.error}>{t("账单暂时无法读取，请稍后重试。", "Bills are unavailable. Please try again later.")}</p>}
      </section>

      <section className={styles.card}>
        <div className={styles.heading}>
          <h2>{t("外站未结算", "External balances")}</h2>
          <Link href="/unsettled">{t("未结算查询", "Check unsettled balances")}</Link>
        </div>
        <p className={styles.note}>{t("外站未结算刀数不等于本站应付金额。", "Unsettled USD on other platforms is not the amount due on this site.")}</p>
        {snapshots === null ? (
          <p className={styles.error}>{t("暂时无法读取上次查询结果。", "Previous results are temporarily unavailable.")}</p>
        ) : platforms.map(({ provider, name: label }) => {
          const name = provider === "bykey" ? t("量序云", "Liangxu") : provider === "119" ? t("119平台", "119 platform") : label;
          const snapshot = snapshots.find(item => item.provider === provider);
          const action = snapshot ? t("查看详情", "View details") : t("去查询", "Check now");
          return (
            <article key={provider} className={styles.platform}>
              <div>
                <h3>{name} {snapshot && <span>{snapshot.masked}</span>}</h3>
                {snapshot ? (
                  <time dateTime={snapshot.fetchedAt}>
                    {t("北京时间", "Beijing time")} {billTime(snapshot.fetchedAt, english ? "en" : "zh-CN")}
                  </time>
                ) : <span>{t("暂无查询记录", "No previous check")}</span>}
              </div>
              {snapshot && <div>
                {t("上次未结算", "Last unsettled balance")}
                <strong>{formatKnifeUsd(snapshot.unsettledUsd)}</strong>
              </div>}
              <Link href={`/unsettled#${provider}`} aria-label={`${name} · ${action}`}>{action}</Link>
            </article>
          );
        })}
      </section>
    </div>
  );
}

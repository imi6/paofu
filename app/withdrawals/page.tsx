import Link from "next/link";
import { PortalShell } from "@/components/portal-shell";
import { getI18n } from "@/lib/i18n-server";
import { readRate } from "@/lib/market-admin";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { listPublicApprovedWithdrawals } from "@/lib/withdrawal-requests";
import styles from "./withdrawals.module.css";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("提现记录", "Withdrawal records") };
}

function parsePage(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" && /^[1-9]\d{0,7}$/.test(value) ? Number(value) : 1;
}

export default async function PublicWithdrawalsPage({ searchParams }: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const [{ locale, t }, params, rate] = await Promise.all([
    getI18n(),
    searchParams,
    readRate().catch(() => "6.7"),
  ]);
  const page = parsePage(params.page);
  const result = await listPublicApprovedWithdrawals(page, rate).catch(() => ({
    records: [], total: 0, page: 1, pageCount: 1,
  }));
  const timeFormat = new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const formatTime = (value: string) => {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? timeFormat.format(date) : value;
  };
  const hrefFor = (target: number) => target > 1 ? `/withdrawals?page=${target}` : "/withdrawals";

  return (
    <PortalShell>
      <section className={styles.page}>
        <header className={styles.head}>
          <h1>{t("提现记录", "Withdrawal records")}</h1>
          <p>{t(
            "仅展示后台提现管理中「已批准」且应结 U 小于 1000 的记录；会员信息已脱敏，不展示收款信息和申请后剩余。",
            "Only approved records from withdrawal management with 应结 U below 1000 are shown. Member information is masked; payout details and remaining balance are not shown.",
          )}</p>
        </header>
        <div className={styles.card}>
          {result.records.length === 0 ? (
            <p className={styles.empty}>{t("暂无符合条件的提现记录。", "No matching withdrawal records.")}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("会员", "Member")}</th>
                    <th>{t("号台", "Platform")}</th>
                    <th>{t("申请金额", "Requested")}</th>
                    <th>{t("应结 U", "Payable (USDT)")}</th>
                    <th>{t("总提现", "Total withdrawn")}</th>
                    <th>{t("提交时间", "Submitted")}</th>
                    <th>{t("状态", "Status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.records.map(record => (
                    <tr key={record.id}>
                      <td data-label={t("会员", "Member")}><bdi>{record.memberName}</bdi></td>
                      <td data-label={t("号台", "Platform")}><bdi>{record.stationName}</bdi></td>
                      <td data-label={t("申请金额", "Requested")}><strong>{formatKnifeUsd(record.amountUsd)}</strong></td>
                      <td data-label={t("应结 U", "Payable (USDT)")}><strong>{record.payableUsd} U</strong></td>
                      <td data-label={t("总提现", "Total withdrawn")}>{formatKnifeUsd(record.totalWithdrawnUsd)}</td>
                      <td data-label={t("提交时间", "Submitted")}><time dateTime={record.createdAt}>{formatTime(record.createdAt)}</time></td>
                      <td data-label={t("状态", "Status")}><span className={styles.status}>{t("已批准", "Approved")}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className={styles.pagination}>
            {result.page > 1
              ? <Link className={styles.pageButton} href={hrefFor(result.page - 1)} rel="prev">{t("上一页", "Previous")}</Link>
              : <span className={`${styles.pageButton} ${styles.disabled}`} aria-disabled="true">{t("上一页", "Previous")}</span>}
            <span className={styles.pageStatus} aria-live="polite">
              {t(`第 ${result.page} / ${result.pageCount} 页 · 共 ${result.total} 条`, `Page ${result.page} of ${result.pageCount} · ${result.total} total`)}
            </span>
            {result.page < result.pageCount
              ? <Link className={styles.pageButton} href={hrefFor(result.page + 1)} rel="next">{t("下一页", "Next")}</Link>
              : <span className={`${styles.pageButton} ${styles.disabled}`} aria-disabled="true">{t("下一页", "Next")}</span>}
          </div>
        </div>
      </section>
    </PortalShell>
  );
}

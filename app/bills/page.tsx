import Link from "next/link";
import { PortalShell } from "@/components/portal-shell";
import { SelectDropdown } from "@/components/select-dropdown";
import { billPeriod, billStatusLabels, billTime, formatCny, type Bill } from "@/lib/billing";
import { billStatus, displayContent, displayTier, displayUnit, translate, type Locale } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { currentMember } from "@/lib/members";
import { getStatement, statementTotals, type BillFilters } from "./statement";
import styles from "./bills.module.css";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("我的账单", "My Bills"), robots: { index: false, follow: false } };
}

function BillRow({ bill, locale }: { bill: Bill; locale: Locale }) {
  const t = translate.bind(null, locale);
  const unit = displayUnit(bill.unitText, locale);
  return (
    <article className={styles.row}>
      <div className={styles.station}>
        <h3>{displayContent(bill.stationName, locale)}{bill.quoteLabel && ` · ${displayTier(bill.quoteLabel, locale)}`}</h3>
        <span>{billPeriod(bill, locale)}</span>
      </div>
      <div>
        <span>{t("核定用量", "Verified usage")}</span>
        <strong>{bill.usage === null ? t("待核", "Pending") : `${bill.usage} ${unit}`}</strong>
      </div>
      <div>
        <span>{t("单价 / 汇率", "Unit price / Exchange rate")}</span>
        <strong>¥{bill.amount}/{unit}</strong>
        <span>¥{bill.rate}/U</span>
      </div>
      <div>
        <span>{t("结算金额", "Settlement amount")}</span>
        <strong>{bill.cnyFen === null ? "—" : `¥${formatCny(bill.cnyFen)}`}</strong>
        {bill.usdt !== null && <span>{bill.usdt} U</span>}
      </div>
      <span className={styles.badge} data-status={bill.status}>{billStatus(bill.status, locale)}</span>
      <footer className={styles.history}>
        <span>{t("录入", "Entered")} {billTime(bill.createdAt, locale)}</span>
        {bill.verifiedAt && <span>{t("核定", "Verified")} {billTime(bill.verifiedAt, locale)}</span>}
        {bill.paidAt && <span>{t("登记付款", "Payment recorded")} {billTime(bill.paidAt, locale)}</span>}
        {bill.receipt && <span>{t("付款回执：", "Payment receipt: ")}{bill.receipt}</span>}
      </footer>
    </article>
  );
}

export default async function BillsPage({ searchParams }: { searchParams: Promise<BillFilters> }) {
  const [member, { locale, t }] = await Promise.all([currentMember(), getI18n()]);
  if (!member) {
    return (
      <PortalShell>
        <section className={`${styles.wrapper} ${styles.guest}`}>
          <h1>{t("我的账单", "My Bills")}</h1>
          <p>{t("登录后可查看自己的核定用量、结算金额和付款回执。", "Sign in to see your verified usage, settlement amounts and payment receipts.")}</p>
          <Link className={styles.primary} href="/me?next=/bills">{t("登录查看账单", "Sign in to view bills")}</Link>
        </section>
      </PortalShell>
    );
  }

  const { bills, stations, station, status, month, query } = await getStatement(member.id, await searchParams);
  const due = statementTotals(bills, "verified");
  const paid = statementTotals(bills, "paid");
  const pendingCount = bills.length - due.count - paid.count;
  const billCount = (count: number) => t(`${count} 笔`, `${count} ${count === 1 ? "bill" : "bills"}`);
  return (
    <PortalShell>
      <div className={styles.wrapper}>
        <header className={styles.head}>
          <div>
            <h1>{t("我的账单", "My Bills")}</h1>
            <p>{member.name} · {t("只显示你的账单，金额按录入时的单价与汇率计算。", "Only your bills are shown. Amounts use the unit price and exchange rate recorded when each bill was entered.")}</p>
          </div>
          <div className={styles.tools}>
            <form method="get" action="/bills">
              <input type="hidden" name="month" value={month} />
              <input type="hidden" name="station" value={station} />
              <input type="hidden" name="status" value={status} />
              <button type="submit" className={styles.secondary}>{t("刷新", "Refresh")}</button>
            </form>
            <a className={styles.primary} href={`/bills/export?${query}`} download>{t("导出 CSV", "Export CSV")}</a>
          </div>
        </header>
        <section className={styles.summary} aria-label={t("当前筛选汇总", "Summary of filtered bills")}>
          <div>
            <span>{t("待核账单", "Pending verification")}</span>
            <strong>{billCount(pendingCount)}</strong>
            <span>{t("待核用量不计入金额", "Totals exclude unverified usage")}</span>
          </div>
          <div>
            <span>{t("已核待付", "Awaiting payment")} · {billCount(due.count)}</span>
            <strong className={styles.accent}>{due.count ? `¥${due.cny}` : "—"}</strong>
            <span>{due.count ? `${due.usdt} U` : t("暂无待付金额", "No payments due")}</span>
          </div>
          <div>
            <span>{t("已付", "Paid")} · {billCount(paid.count)}</span>
            <strong>{paid.count ? `¥${paid.cny}` : "—"}</strong>
            <span>{paid.count ? `${paid.usdt} U` : t("暂无付款记录", "No payments recorded")}</span>
          </div>
        </section>
        <section className={styles.panel}>
          <div className={styles.head}>
            <h2>{t("对账明细", "Bill details")} <span>{t(`共 ${bills.length} 笔`, `${billCount(bills.length)} total`)}</span></h2>
            <span>{t("按当前筛选汇总和导出 · 北京时间", "Totals and exports reflect the current filters · Beijing time")}</span>
          </div>
          <form className={styles.filters} method="get" action="/bills" key={query}>
            <label>{t("账期覆盖月份", "Billing month")}<input type="month" lang={locale} name="month" defaultValue={month} /></label>
            <label>{t("号台", "Platform")}
              <SelectDropdown
                name="station"
                ariaLabel={t("号台", "Platform")}
                defaultValue={station}
                compact
                options={[
                  { value: "", label: t("全部号台", "All platforms") },
                  ...Array.from(stations, ([id, name]) => ({ value: id, label: displayContent(name, locale) })),
                ]}
              />
            </label>
            <label>{t("状态", "Status")}
              <SelectDropdown
                name="status"
                ariaLabel={t("状态", "Status")}
                defaultValue={status}
                compact
                options={[
                  { value: "", label: t("全部状态", "All statuses") },
                  ...(Object.keys(billStatusLabels) as Bill["status"][]).map((key) => ({ value: key, label: billStatus(key, locale) })),
                ]}
              />
            </label>
            <div className={styles.tools}>
              <button type="submit" className={styles.primary}>{t("筛选", "Filter")}</button>
              <Link className={styles.secondary} href="/bills">{t("重置", "Reset")}</Link>
            </div>
          </form>
          {bills.length ? bills.map((bill) => <BillRow key={bill.id} bill={bill} locale={locale} />) : (
            <p className={styles.empty}>{stations.size ? t("当前条件下没有账单，请调整筛选条件。", "No bills match your filters. Try changing them.")
              : t("暂无账单，管理员录入后可在这里核对。", "No bills yet. You can review them here once an administrator adds them.")}</p>
          )}
        </section>
      </div>
    </PortalShell>
  );
}

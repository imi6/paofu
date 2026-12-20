import { redirect } from "next/navigation";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { PortalShell } from "@/components/portal-shell";
import { StationMark } from "@/components/station-mark";
import { billPeriod, billStatusLabels, billTime, formatCny, validBillingDate, type Bill } from "@/lib/billing";
import { billStatus, displayContent, displayTier, displayUnit, translate, type Locale } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { getMarket } from "@/lib/market";
import { currentMember } from "@/lib/members";
import { securityEvent } from "@/lib/security-events";
import { dayAt, formatUnits } from "@/lib/usage-math";
import { listMeters } from "@/lib/usage-meters";
import type { MeterView } from "@/lib/usage-types";
import { BillsAutoRefresh } from "./auto-refresh";
import { BillsDateExport, BillsFilterForm, BillsRefreshButton } from "./bill-controls";
import { ReadingTime, SegmentDetails } from "./segments";
import { billPrice, billsOnDate, getStatement, meterDays, statementCsv, statementTotals, unpaidOnDate, type BillFilters } from "./statement";
import styles from "./bills.module.css";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("我的账单", "My Bills"), robots: { index: false, follow: false } };
}

function reviewMessage(issue: MeterView["issue"], locale: Locale) {
  const t = translate.bind(null, locale);
  switch (issue) {
    case "rollback": return t("累计读数回退，等待核对重置前的用量。", "The counter decreased. Usage before the reset needs review.");
    case "rollover":
    case "gap": return t("跨日读数不完整，等待核对当日最终累计。", "A daily closing reading is missing and needs review.");
    case "fetch":
    case "stale": return t("暂无最新读数，显示上次成功读取的用量。", "No new reading is available. Showing the last successful reading.");
    default: return t("计量暂停，等待管理员核对。", "Metering is paused for review.");
  }
}

function MeterRow({ meter, locale }: { meter: MeterView; locale: Locale }) {
  const t = translate.bind(null, locale);
  const unit = displayUnit(meter.unitText, locale);
  const { current, unbilled } = meterDays(meter);
  const review = meter.state === "review";
  return (
    <article className={styles.row}>
      <div className={styles.station}>
        <h3 style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <StationMark stationId={meter.stationId} name={meter.stationName} size={22} />
          <span>{displayContent(meter.stationName, locale)}{meter.quoteLabel && ` · ${displayTier(meter.quoteLabel, locale)}`}</span>
        </h3>
        <span>{t("计量日", "Metering day")} {meter.day} ({meter.timeZone})</span>
      </div>
      <div>
        <span>{t("当日累计", "Daily counter")}</span>
        <strong>{formatUnits(meter.units)} {unit}</strong>
      </div>
      <div>
        <span>{t("已计增量", "Metered increment")}</span>
        <strong>{current ? `${formatUnits(current.usageUnits)} ${unit}` : "—"}</strong>
      </div>
      <div>
        <span>{t("最近读取（北京时间）", "Last reading (Beijing time)")}</span>
        <strong><ReadingTime at={meter.at} locale={locale} /></strong>
      </div>
      <span className={styles.badge} data-status={review ? "pending" : meter.state}>
        {review ? t("待核", "Under review") : meter.state === "closed" ? t("已停用", "Stopped") : t("计量中", "Active")}
      </span>
      {review && (
        <p className={styles.review}>
          {reviewMessage(meter.issue, locale)}
          {meter.reviewUnits !== null && (
            <> {t("待核读数：", "Reading under review: ")}{meter.reviewDay} · {formatUnits(meter.reviewUnits)} {unit}
              {meter.reviewAt !== null && <> · <ReadingTime at={meter.reviewAt} locale={locale} /> {t("北京时间", "Beijing time")}</>}
            </>
          )}
        </p>
      )}
      {unbilled.map((day) => {
        const state = day.closed ? t("已封账，未出账", "Closed, unbilled") : t("未出账", "Unbilled");
        const usage = `${formatUnits(day.usageUnits)} ${unit}`;
        const heading = `${day.day} · ${state} · ${usage} · ${t("预估", "Est.")} ¥${day.cny}`;
        return <SegmentDetails key={day.day} heading={heading} segments={day.segments} unit={unit} locale={locale} />;
      })}
    </article>
  );
}

function BillRow({ bill, locale }: { bill: Bill; locale: Locale }) {
  const t = translate.bind(null, locale);
  const unit = displayUnit(bill.unitText, locale);
  return (
    <article className={styles.row}>
      <div className={styles.station}>
        <h3 style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <StationMark stationId={bill.stationId} name={bill.stationName} size={22} />
          <span>{displayContent(bill.stationName, locale)}{bill.quoteLabel && ` · ${displayTier(bill.quoteLabel, locale)}`}</span>
        </h3>
        <span>{billPeriod(bill, locale)}</span>
      </div>
      <div>
        <span>{t("核定用量", "Verified usage")}</span>
        <strong>{bill.usage === null ? t("待核", "Pending") : `${bill.usage} ${unit}`}</strong>
      </div>
      <div>
        <span>{t("单价 / 汇率", "Unit price / Exchange rate")}</span>
        <strong>{billPrice(bill, locale, unit)}</strong>
        <span>¥{bill.rate}/U</span>
      </div>
      <div>
        <span>{t("结算金额", "Settlement amount")}</span>
        <strong>{bill.cnyFen === null ? "—" : `¥${formatCny(bill.cnyFen)}`}</strong>
        {bill.usdt !== null && <span>{bill.usdt} U</span>}
      </div>
      <span className={styles.badge} data-status={bill.status}>{billStatus(bill.status, locale)}</span>
      {!!bill.segments?.length && <SegmentDetails segments={bill.segments} unit={unit} locale={locale} />}
      <footer className={styles.history}>
        <span>{t("录入", "Entered")} {billTime(bill.createdAt, locale)}</span>
        {bill.verifiedAt && <span>{t("核定", "Verified")} {billTime(bill.verifiedAt, locale)}</span>}
        {bill.paidAt && <span>{t("登记付款", "Payment recorded")} {billTime(bill.paidAt, locale)}</span>}
        {bill.receipt && <span>{t("付款回执：", "Payment receipt: ")}{bill.receipt}</span>}
      </footer>
    </article>
  );
}

export default async function BillsPage({ searchParams }: { searchParams: Promise<BillFilters & { date?: string }> }) {
  const marketPromise = getMarket();
  const [member, { locale, t }, filters] = await Promise.all([currentMember(), getI18n(), searchParams]);
  if (!member) {
    await marketPromise;
    return (
      <PortalShell member={null}>
        <BillsAutoRefresh signedIn={false} />
      </PortalShell>
    );
  }
  const [profile, statement, meters] = await Promise.all([
    getSettlementProfile(member.id),
    getStatement(member.id, filters),
    listMeters(member.id).then((items) => items.filter((meter) => meter.memberId === member.id)).catch(() => null),
  ]);
  if (!hasPayoutAddress(profile)) redirect("/me?next=/bills");
  await marketPromise;

  const { stations, station, status, month, query } = statement;
  const yesterday = dayAt(Date.now() - 86_400_000, "Asia/Shanghai");
  const date = typeof filters.date === "string" && validBillingDate(filters.date) ? filters.date : "";
  const bills = billsOnDate(statement.bills, date);
  const yesterdayDue = unpaidOnDate(statement.bills, yesterday);
  const due = statementTotals(bills, "verified");
  const paid = statementTotals(bills, "paid");
  const pendingCount = bills.length - due.count - paid.count;
  const billCount = (count: number) => t(`${count} 笔`, `${count} ${count === 1 ? "bill" : "bills"}`);
  const stationOptions = [
    { value: "", label: t("全部号台", "All platforms") },
    ...Array.from(stations, ([id, name]) => ({ value: id, label: displayContent(name, locale) })),
  ];
  const statusOptions = [
    { value: "", label: t("全部状态", "All statuses") },
    ...(Object.keys(billStatusLabels) as Bill["status"][]).map((key) => ({ value: key, label: billStatus(key, locale) })),
  ];

  // The existing CSV endpoint supports month, station and status only.
  const memberId = member.id;
  async function exportDateAction() {
    "use server";
    const viewer = await currentMember();
    if (viewer?.id !== memberId || !hasPayoutAddress(await getSettlementProfile(viewer.id))) return null;
    const fresh = await getStatement(viewer.id, { month, station, status });
    const csv = statementCsv(billsOnDate(fresh.bills, date), locale);
    await securityEvent("member.export", viewer.id);
    return csv;
  }

  return (
    <PortalShell member={member}>
      <BillsAutoRefresh signedIn>
        <header className={styles.head}>
          <div>
            <h1>{t("我的账单", "My Bills")}</h1>
            <p>{member.name} · {t("只显示你的账单。计量账单按各段单价结算，汇率在出账时锁定。", "Only your bills are shown. Metered usage uses each segment’s price and the exchange rate locked at billing.")}</p>
          </div>
          <div className={styles.tools}>
            <BillsRefreshButton month={month} station={station} status={status} date={date} />
            {date ? <BillsDateExport exportAction={exportDateAction} /> : (
              <a className={styles.primary} href={`/bills/export?${query}`} download>{t("导出 CSV", "Export CSV")}</a>
            )}
          </div>
        </header>
        <section className={styles.summary} aria-label={t("当前筛选汇总", "Summary of filtered bills")}>
          <div>
            <span>{t("昨日待结算", "Unsettled yesterday")} · {billCount(yesterdayDue.count)}</span>
            <strong className={styles.accent}>¥{yesterdayDue.cny}</strong>
            <span>{yesterday} · {t("北京时间", "Beijing time")}</span>
          </div>
          <div>
            <span>{t("已登记付款金额", "Payments recorded")} · {billCount(paid.count)}</span>
            <strong>{paid.count ? `¥${paid.cny}` : "—"}</strong>
            <span>{paid.count ? `${paid.usdt} U` : t("暂无付款记录", "No payments recorded")}</span>
          </div>
          <div>
            <span>{t("待核对笔数", "Pending verification")}</span>
            <strong>{billCount(pendingCount)}</strong>
            <span>{t("待核用量不计入金额", "Totals exclude unverified usage")}</span>
          </div>
          <div>
            <span>{t("已核待付", "Awaiting payment")} · {billCount(due.count)}</span>
            <strong className={styles.accent}>{due.count ? `¥${due.cny}` : "—"}</strong>
            <span>{due.count ? `${due.usdt} U` : t("暂无待付金额", "No payments due")}</span>
          </div>
        </section>
        {meters === null ? (
          <p className={styles.unavailable} role="status">{t("暂时无法读取绑定账号用量，请稍后刷新。", "Linked account usage is unavailable. Please refresh later.")}</p>
        ) : meters.length > 0 && (
          <section className={styles.panel}>
            <div className={styles.head}>
              <h2>{t("绑定账号用量", "Linked account usage")}</h2>
              <span>{t("未出账用量不计入已核金额，也不导出到 CSV。", "Unbilled usage is excluded from verified totals and CSV exports.")}</span>
            </div>
            {meters.map((meter) => <MeterRow key={meter.id} meter={meter} locale={locale} />)}
          </section>
        )}
        <section className={styles.panel}>
          <div className={styles.head}>
            <h2>{t("对账明细", "Bill details")} <span>{t(`共 ${bills.length} 笔`, `${billCount(bills.length)} total`)}</span></h2>
            <span>{t("按当前筛选汇总和导出 · 北京时间", "Totals and exports reflect the current filters · Beijing time")}</span>
          </div>
          <BillsFilterForm
            key={`${query}&date=${date}`}
            date={date}
            yesterday={yesterday}
            month={month}
            station={station}
            status={status}
            stationOptions={stationOptions}
            statusOptions={statusOptions}
          />
          {bills.length ? bills.map((bill) => <BillRow key={bill.id} bill={bill} locale={locale} />) : (
            <p className={styles.empty}>{stations.size ? t("当前条件下没有账单，请调整筛选条件。", "No bills match your filters. Try changing them.")
              : t("暂无账单，出账后可在这里核对。", "No bills yet. You can review them here once issued.")}</p>
          )}
        </section>
      </BillsAutoRefresh>
    </PortalShell>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { boundPayoutDestinations, payoutDestinationText } from "@/lib/payout-method";
import { Icon } from "@/components/portal-icons";
import { PortalShell } from "@/components/portal-shell";
import { StationMark } from "@/components/station-mark";
import { billPeriod, billStatusLabels, billTime, formatCny, type Bill } from "@/lib/billing";
import { billStatus, displayContent, displayTier, displayUnit, translate, type Locale } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { getMarket } from "@/lib/market";
import { currentMember } from "@/lib/members";
import { securityEvent } from "@/lib/security-events";
import { formatUnits } from "@/lib/usage-math";
import { listMeters } from "@/lib/usage-meters";
import { getAssignments } from "@/lib/inventory";
import { getBindingSnapshots } from "@/lib/external-snapshots";
import { memberBindings } from "@/lib/station-bindings";
import { formatKnifeUsd, remainingKnifeUsd } from "@/lib/knife-usd";
import { getSeatSettlement } from "@/lib/seat-settlements";
import { getMemberWithdrawalRequests } from "@/lib/withdrawal-requests";
import type { MeterView } from "@/lib/usage-types";
import { BillsAutoRefresh } from "./auto-refresh";
import { BillsDateExport, BillsFilterForm, BillsRefreshButton } from "./bill-controls";
import { WithdrawalForm } from "./withdrawal-form";
import { ReadingTime, SegmentDetails } from "./segments";
import { billPrice, getStatement, linkedAccountSummary, meterDays, statementCsv, statementTotals, type BillFilters } from "./statement";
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

export default async function BillsPage({ searchParams }: { searchParams: Promise<BillFilters> }) {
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
  const [profile, statement, meters, assignments, snapshots, bindings, withdrawals] = await Promise.all([
    getSettlementProfile(member.id),
    getStatement(member.id, filters),
    listMeters(member.id).then((items) => items.filter((meter) => meter.memberId === member.id)).catch(() => null),
    getAssignments(member.id).catch(() => []),
    getBindingSnapshots(member.id).catch(() => null),
    memberBindings(member.id).catch(() => null),
    getMemberWithdrawalRequests(member.id).catch(() => []),
  ]);
  if (!hasPayoutAddress(profile)) redirect("/me?next=/bills");
  await marketPromise;
  const { bills, stations, station, status, month, date, query, yesterday, yesterdayDue } = statement;
  const linked = linkedAccountSummary(station, bindings ?? [], snapshots ?? []);
  const linkedProvider = linked?.provider === "119" ? "119" : "apihub";
  const seatSettlement = linked ? await getSeatSettlement(member.id, station).catch(() => null) : null;
  const settledUsd = seatSettlement?.settledUsd ?? "0.0000";
  const availableUsd = linked?.summary ? remainingKnifeUsd(linked.summary.totalUsd, settledUsd) : null;
  const stationWithdrawals = withdrawals.filter(item => item.stationId === station);
  const pendingWithdrawal = stationWithdrawals.find(item => item.status === "pending");
  const displayedWithdrawals = withdrawals.filter(item => !station || item.stationId === station);
  const withdrawalStatus = (status: string) => status === "pending" ? t("待处理", "Pending")
    : status === "approved" ? t("已打款", "Paid") : t("已拒绝", "Rejected");
  const payoutOptions = boundPayoutDestinations(profile).map(destination => ({
    value: destination.method,
    label: payoutDestinationText(destination, locale === "en", true),
  }));
  const due = statementTotals(bills, "verified");
  const paid = statementTotals(bills, "paid");
  const pendingCount = bills.length - due.count - paid.count;
  const billCount = (count: number) => t(`${count} 笔`, `${count} ${count === 1 ? "bill" : "bills"}`);
  const stationNames = new Map(stations);
  for (const item of assignments) {
    if (!stationNames.has(item.stationId)) stationNames.set(item.stationId, item.stationName);
  }
  const stationOptions = [
    { value: "", label: t("全部号台", "All platforms") },
    ...Array.from(stationNames, ([id, name]) => ({ value: id, label: displayContent(name, locale) })),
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
    const fresh = await getStatement(viewer.id, { date, month, station, status });
    const csv = statementCsv(fresh.bills, locale);
    await securityEvent("member.export", viewer.id);
    return csv;
  }

  return (
    <PortalShell member={member}>
      <BillsAutoRefresh signedIn>
        <header className={styles.head}>
          <div className={styles.intro}>
            <h1>{t("我的账单", "My Bills")}</h1>
            <p>{member.name} · {t("只显示你的账单。计量账单按各段单价结算，汇率在出账时锁定。", "Only your bills are shown. Metered usage uses each segment’s price and the exchange rate locked at billing.")}</p>
          </div>
          <div className={styles.lookup}>
            <Link href="/unsettled" prefetch={false} className={`${styles.secondary} ${styles.actionBtn}`}>
              <Icon name="search" size={14} />{t("未结算查询", "Unsettled balance lookup")}
            </Link>
          </div>
          <div className={styles.tools}>
            <BillsRefreshButton month={month} station={station} status={status} date={date} />
            {date ? <BillsDateExport exportAction={exportDateAction} /> : (
              <a className={styles.primary} href={`/bills/export?${query}`} download>{t("导出 CSV", "Export CSV")}</a>
            )}
          </div>
        </header>
        <section className={styles.yesterday} aria-labelledby="yesterday-heading">
          <div>
            <h2 id="yesterday-heading">{t("昨日待结算", "Unsettled yesterday")} <span>{billCount(yesterdayDue.count)}</span></h2>
            <strong className={styles.accent}>¥{yesterdayDue.cny}</strong>
            <span>{yesterday} · {t("北京时间", "Beijing time")}</span>
          </div>
          <div>
            <p>{t("统计你在本站所有号台中账期覆盖昨日的账单，不受当前筛选影响。", "Includes your bills covering yesterday across all platforms on this site, regardless of filters.")}</p>
            <p>{t("笔数含待核和已核待付。待核只计笔数，已核待付按整单金额计入。", "The count includes pending and verified unpaid bills. Only verified unpaid bills contribute their full amount.")}</p>
          </div>
        </section>
        <section className={styles.summary} aria-labelledby="filtered-heading">
          <h2 id="filtered-heading">{t("当前筛选汇总", "Filtered totals")} <span>{billCount(bills.length)}</span></h2>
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
        {linked && (
          <section className={styles.panel} aria-labelledby="linked-bill-heading">
            <div className={styles.head}>
              <h2 id="linked-bill-heading">
                {t("绑定账号账单", "Linked account bill")}
                <span>{displayContent(stationNames.get(station) ?? "", locale)} · {linked.masked}</span>
              </h2>
            </div>
            {linked.summary ? <>
              <div className={styles.linkedAmounts}>
                <div>
                  <span>{t("未结算金额（USD）", "Unsettled (USD)")}</span>
                  <strong className={styles.accent}>{availableUsd ? formatKnifeUsd(availableUsd) : "—"}</strong>
                </div>
                <div>
                  <span>{t("总额", "Total")}</span>
                  <strong>{formatKnifeUsd(linked.summary.totalUsd)}</strong>
                </div>
                <div>
                  <span>{t("已结算刀数", "Settled")}</span>
                  <strong>{formatKnifeUsd(settledUsd)}</strong>
                </div>
                <div>
                  <span>{t("更新时间（北京时间）", "Updated (Beijing time)")}</span>
                  <strong>{billTime(linked.summary.fetchedAt, locale)}</strong>
                </div>
              </div>
              <div className={styles.withdrawPanel}>
                <div>
                  <h3>{t("提现申请", "Withdrawal request")}</h3>
                  {pendingWithdrawal ? <p>{t(`已提交提现申请 ${formatKnifeUsd(pendingWithdrawal.amountUsd)}，等待管理员处理。`, `Withdrawal request for ${formatKnifeUsd(pendingWithdrawal.amountUsd)} is waiting for administrator review.`)}</p>
                    : availableUsd && availableUsd !== "0.0000"
                      ? <p>{t(`当前可申请结算 ${formatKnifeUsd(availableUsd)}。提交后由管理员审核打款，批准后自动登记为已结算。`, `${formatKnifeUsd(availableUsd)} is available to settle. An administrator reviews the request; approval records it as settled.`)}</p>
                      : <p>{t("当前暂无可申请结算刀数。", "There is no amount available to settle right now.")}</p>}
                </div>
                {!pendingWithdrawal && availableUsd && availableUsd !== "0.0000" && (
                  <WithdrawalForm memberId={member.id} stationId={station} options={payoutOptions} english={locale === "en"} />
                )}
              </div>
            </> : <p className={styles.empty}>{linkedProvider === "119"
                ? t("尚未保存该绑定账号的 119 平台数据，请在「未结算查询」重新查询一次 119 平台账号。", "No 119 platform summary has been saved for this linked account yet. Run the 119 platform lookup on the Unsettled balances page once.")
                : t("后台尚未同步到该绑定账号的 APIHub 数据，每 5 分钟自动更新，请稍后刷新。", "The background sync has not saved an APIHub summary for this linked account yet. It updates every five minutes; refresh later.")}</p>}
          </section>
        )}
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
            <h2>{t("提现明细", "Withdrawal details")} <span>{t(`共 ${displayedWithdrawals.length} 笔`, `${displayedWithdrawals.length} ${displayedWithdrawals.length === 1 ? "request" : "requests"} total`)}</span></h2>
            <span>{t("提现申请记录 · 北京时间", "Withdrawal requests · Beijing time")}</span>
          </div>
          {displayedWithdrawals.length ? <ul className={styles.withdrawDetailList}>
            {displayedWithdrawals.map(item => <li key={item.id}>
              <div>
                <strong>{item.stationName}</strong>
                <span>{item.accountMasked}</span>
                {item.payout && <span>{t("收款方式：", "Payout: ")}{payoutDestinationText(item.payout, locale === "en", true)}</span>}
              </div>
              <div>
                <span>{t("申请金额", "Requested")}</span>
                <strong>{formatKnifeUsd(item.amountUsd)}</strong>
              </div>
              <div>
                <span>{t("提交时间", "Submitted")}</span>
                <time dateTime={item.createdAt}>{billTime(item.createdAt, locale)}</time>
              </div>
              <div>
                <span>{t("状态", "Status")}</span>
                <strong>{withdrawalStatus(item.status)}</strong>
                {item.reviewedAt && <small>{billTime(item.reviewedAt, locale)}</small>}
              </div>
            </li>)}
          </ul> : <p className={styles.empty}>{t("暂无提现申请。", "No withdrawal requests yet.")}</p>}
          <div className={styles.subsectionHead}>
            <h3>{t("账单明细", "Bill details")} <span>{t(`共 ${bills.length} 笔`, `${billCount(bills.length)} total`)}</span></h3>
            <span>{t("明细和 CSV 按当前筛选显示 · 北京时间", "Details and CSV reflect the current filters · Beijing time")}</span>
          </div>
          <BillsFilterForm
            key={query}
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

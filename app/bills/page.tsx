import Link from "next/link";
import { redirect } from "next/navigation";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { boundPayoutDestinations, payoutDestinationText } from "@/lib/payout-method";
import { getPayoutMethodSettings } from "@/lib/payout-method-settings";
import { Icon } from "@/components/portal-icons";
import { PortalShell } from "@/components/portal-shell";
import { StationMark } from "@/components/station-mark";
import { billTime } from "@/lib/billing";
import { displayContent, displayTier, displayUnit, translate, type Locale } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { currentMember } from "@/lib/members";
import { formatUnits } from "@/lib/usage-math";
import { listMeters } from "@/lib/usage-meters";
import { getAssignments, getStationWithdrawalSettings } from "@/lib/inventory";
import { getBindingSnapshots } from "@/lib/external-snapshots";
import { memberBindings } from "@/lib/station-bindings";
import { addKnifeUsd, formatKnifeUsd, remainingKnifeUsd, wholeKnifeUsd } from "@/lib/knife-usd";
import { getMemberSeatSettlements, type SeatSettlement } from "@/lib/seat-settlements";
import { getMemberSettlementTiers, getStationSettlementPrice } from "@/lib/settlement-pricing";
import {
  cnyToUsdAmount,
  formatCnyAmount,
  formatSettlementPrice,
  priceSettlementInterval,
} from "@/lib/settlement-pricing-math";
import { readRateTable, resolveRate, type RateTable } from "@/lib/market-admin";
import { getMemberSettlementMethodState } from "@/lib/settlement-method";
import { getPublicStations } from "@/lib/db";
import { effectiveSettlementMethod, settlementCycleLabel } from "@/lib/catalog";
import { getMemberWithdrawalRequests } from "@/lib/withdrawal-requests";
import { getMemberWithdrawalQuotas, type WithdrawalQuota } from "@/lib/withdrawal-daily-limit";
import type { MeterView } from "@/lib/usage-types";
import { BillsAutoRefresh } from "./auto-refresh";
import { WithdrawalDialog } from "./withdrawal-dialog";
import { WithdrawalRejectReason } from "./withdrawal-reject-reason";
import { SettlementMethodPicker } from "./settlement-method-picker";
import { ReadingTime, SegmentDetails } from "./segments";
import { billStationOptions, linkedAccountSummary, meterDays, selectBillStation, type BillStationOption } from "./statement";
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

export default async function BillsPage({ searchParams }: { searchParams: Promise<{ station?: string }> }) {
  const [member, { locale, t }, params] = await Promise.all([currentMember(), getI18n(), searchParams]);
  if (!member) {
    return (
      <PortalShell member={null}>
        <BillsAutoRefresh signedIn={false} />
      </PortalShell>
    );
  }
  const [profile, payoutMethods, meters, assignments, snapshots, bindings, withdrawals, settlements, withdrawalSettings, rates, settlementMethodState, publicStations] = await Promise.all([
    getSettlementProfile(member.id),
    getPayoutMethodSettings(),
    listMeters(member.id).then((items) => items.filter((meter) => meter.memberId === member.id)).catch(() => null),
    getAssignments(member.id).catch(() => []),
    getBindingSnapshots(member.id).catch(() => null),
    memberBindings(member.id).catch(() => null),
    getMemberWithdrawalRequests(member.id).catch(() => []),
    getMemberSeatSettlements(member.id).catch(() => new Map<string, SeatSettlement>()),
    getStationWithdrawalSettings().catch(() => ({})),
    readRateTable().catch((): RateTable => ({ global: "6.7", instant: "6.75", daily: "6.7", byStation: new Map() })),
    getMemberSettlementMethodState(member.id).catch(() => ({ method: null, expiresAt: null })),
    getPublicStations().catch(() => []),
  ]);
  const stationCycles = Object.fromEntries(publicStations.map(item => [item.id, item.settlementCycle])) as Record<string, "d0" | "t1">;
  if (!hasPayoutAddress(profile)) redirect("/me?next=/bills");
  const settlementMethod = settlementMethodState.method;
  const requestedStation = typeof params.station === "string" ? params.station : "";
  const stationOptions = billStationOptions({
    assignments,
    bindings: bindings ?? [],
    snapshots: snapshots ?? [],
    settlements,
    withdrawalSettings,
    stationCycles,
  });
  const station = selectBillStation(stationOptions, requestedStation);
  const quotas = await getMemberWithdrawalQuotas(member.id, stationOptions.map(option => option.id))
    .catch(() => ({} as Record<string, WithdrawalQuota>));
  const quotaFor = (stationId: string): WithdrawalQuota => quotas[stationId] ?? { limit: 1, used: 0, remaining: 1 };
  const selectedStation = stationOptions.find(item => item.id === station);
  const linked = linkedAccountSummary(station, bindings ?? [], snapshots ?? []);
  const linkedProvider = linked?.provider ?? "apihub";
  const settledUsd = selectedStation?.settledUsd ?? "0.0000";
  const availableUsd = selectedStation?.availableUsd ?? null;
  const withdrawableUsd = availableUsd ? wholeKnifeUsd(availableUsd) : null;
  const hasWithdrawable = !!withdrawableUsd && withdrawableUsd !== "0.0000";
  const quoteEndUsd = hasWithdrawable && withdrawableUsd ? addKnifeUsd(settledUsd, withdrawableUsd) : null;
  const [stationPrice, settlementTiers] = linked?.summary
    ? await Promise.all([
      getStationSettlementPrice(station).catch(() => null),
      getMemberSettlementTiers(member.id, station).catch(() => []),
    ])
    : [null, []];
  const settlementQuote = linked?.summary && stationPrice && quoteEndUsd
    ? priceSettlementInterval({
      settledUsd,
      totalUsd: quoteEndUsd,
      tiers: settlementTiers,
      fallbackPrice: stationPrice.priceCny,
    })
    : null;
  const displayedWithdrawals = withdrawals.filter(item => !station || item.stationId === station);
  const withdrawalStatus = (status: string) => status === "pending" ? t("审核中", "Under review")
    : status === "approved" ? t("已打款", "Paid") : t("已拒绝", "Rejected");
  const payoutOptions = boundPayoutDestinations(profile, payoutMethods).map(destination => ({
    value: destination.method,
    label: payoutDestinationText(destination, locale === "en", true),
  }));
  const withdrawalCopy = (option: BillStationOption) => {
    const quota = quotaFor(option.id);
    const pending = withdrawals.find(item => item.stationId === option.id && item.status === "pending");
    if (pending) {
      return {
        canSubmit: false,
        text: t(`已提交提现申请 ${formatKnifeUsd(pending.amountUsd)}，等待管理员处理。`, `Withdrawal request for ${formatKnifeUsd(pending.amountUsd)} is waiting for administrator review.`),
      };
    }
    if (!option.withdrawalEnabled) {
      return {
        canSubmit: false,
        text: t("该号台已关闭站内提现，请前往该号台自己的系统申请提现。", "Platform-side withdrawals are disabled for this platform. Withdraw through the supplier’s own system instead."),
      };
    }
    if (quota.remaining <= 0) {
      return {
        canSubmit: false,
        text: t(`今日提现申请次数已用完（每天最多 ${quota.limit} 次，按北京时间 00:00–23:59 计算），请明天再试。`, `You have used all withdrawal requests for today (up to ${quota.limit} per day, Beijing time 00:00–23:59). Please try again tomorrow.`),
      };
    }
    const withdrawable = option.withdrawableUsd;
    if (withdrawable && withdrawable !== "0.0000") {
      const retained = option.availableUsd ? remainingKnifeUsd(option.availableUsd, withdrawable) : null;
      const retainedNote = retained && retained !== "0.0000" ? formatKnifeUsd(retained) : null;
      const quote = option.id === station ? settlementQuote : null;
      if (quote) {
        const rate = resolveRate(rates, option.id, effectiveSettlementMethod(option.settlementCycle, settlementMethod));
        const payableUsd = cnyToUsdAmount(quote.amountCny, rate);
        const segmented = quote.segments.length > 1;
        return {
          canSubmit: true,
          text: t(`仅支持整数 USD${retainedNote ? `，小数点后的 ${retainedNote} 保留在余额` : ""}；按结算单价预计 ${formatCnyAmount(quote.amountCny)}${segmented ? "（分段计价）" : ""}${payableUsd ? `；按汇率 ¥${rate}/U 预计应结 ${payableUsd} U` : ""}。提交后由管理员审核打款，批准后自动登记为已结算。`, `Whole USD only${retainedNote ? `; the fractional ${retainedNote} stays in the balance` : ""}; estimated at ${formatCnyAmount(quote.amountCny)}${segmented ? " (segmented pricing)" : ""}${payableUsd ? `; about ${payableUsd} U at ¥${rate}/U` : ""}. An administrator reviews the request; approval records it as settled.`),
          summary: {
            amountText: formatKnifeUsd(withdrawable),
            payableUsd,
            rate,
            cnyText: formatCnyAmount(quote.amountCny),
          },
        };
      }
      return {
        canSubmit: true,
        text: t(`当前可申请结算 ${formatKnifeUsd(withdrawable)}（仅支持整数 USD）${retainedNote ? `，小数点后的 ${retainedNote} 保留在余额` : ""}。提交后由管理员审核打款，批准后自动登记为已结算。`, `${formatKnifeUsd(withdrawable)} is available to settle (whole USD only)${retainedNote ? `; the fractional ${retainedNote} stays in the balance` : ""}. An administrator reviews the request; approval records it as settled.`),
      };
    }
    if (option.availableUsd && option.availableUsd !== "0.0000") {
      return {
        canSubmit: false,
        text: t(`当前可申请结算的整数金额不足 $1.00，${formatKnifeUsd(option.availableUsd)} 保留在余额。`, `The available whole-dollar amount is under $1.00; ${formatKnifeUsd(option.availableUsd)} stays in the balance.`),
      };
    }
    return {
      canSubmit: false,
      text: t("当前暂无可申请结算刀数。", "There is no amount available to settle right now."),
    };
  };

  return (
    <PortalShell member={member}>
      <BillsAutoRefresh signedIn>
        <header className={styles.head}>
          <div className={styles.intro}>
            <h1>{t("我的账单", "My Bills")}</h1>
            <p>{member.name} · {t("只显示你的提现记录和绑定账号结算。", "Only your withdrawal requests and linked account settlements are shown.")}</p>
          </div>
          <div className={`${styles.lookup} ${styles.headerActions}`}>
            <SettlementMethodPicker
              current={settlementMethod}
              expiresAt={settlementMethodState.expiresAt}
              instantRate={rates.instant}
              dailyRate={rates.daily}
              english={locale === "en"}
            />
            <Link href="/unsettled" prefetch={false} className={`${styles.secondary} ${styles.actionBtn}`}>
              <Icon name="search" size={14} />{t("账号绑定", "Account linking")}
            </Link>
          </div>
        </header>
        {stationOptions.length > 0 && (
          <section className={styles.panel} aria-labelledby="station-balance-heading">
            <div className={styles.head}>
              <h2 id="station-balance-heading">{t("我的号台额度", "My platform balances")}</h2>
              <span>{t("选择号台查看对应账号的额度、结算和提现申请。号台结算周期优先于上方账单结算方式。", "Choose a platform to view its account balance, settlement and withdrawal request. Each platform’s settlement cycle takes priority over the bill settlement method above.")}</span>
            </div>
            <nav className={styles.stationTabs} aria-label={t("选择号台", "Choose a platform")}>
              {stationOptions.map((option) => {
                const active = option.id === station;
                const account = option.accountId ?? option.masked;
                const copy = withdrawalCopy(option);
                return (
                  <div key={option.id} className={styles.stationCard}>
                    <Link href={`/bills?station=${encodeURIComponent(option.id)}`} prefetch={false} scroll={false}
                      className={`${styles.stationTab}${active ? ` ${styles.stationTabActive}` : ""}`}
                      aria-current={active ? "page" : undefined}>
                      <span className={styles.stationTabHead}>
                        <StationMark stationId={option.id} name={option.name} size={22}/>
                        <strong>{displayContent(option.name, locale)}</strong>
                      </span>
                      <small>{account ?? t("未绑定账号", "No linked account")}</small>
                      {option.settlementCycle && (
                        <small className={styles.stationTabLabel}>{t("结算周期：", "Cycle: ")}{settlementCycleLabel(option.settlementCycle, locale)}</small>
                      )}
                      <strong className={styles.stationTabAmount}>{option.availableUsd ? formatKnifeUsd(option.availableUsd) : "—"}</strong>
                      <span className={styles.stationTabLabel}>{t("可用额度（USD）", "Available (USD)")}</span>
                    </Link>
                    {account && (
                      <WithdrawalDialog
                        memberId={member.id}
                        stationId={option.id}
                        stationName={displayContent(option.name, locale)}
                        account={account}
                        statusText={copy.text}
                        summary={copy.summary ?? null}
                        canSubmit={copy.canSubmit}
                        remainingToday={quotaFor(option.id).remaining}
                        dailyLimit={quotaFor(option.id).limit}
                        options={payoutOptions}
                        english={locale === "en"}
                      />
                    )}
                  </div>
                );
              })}
            </nav>
          </section>
        )}
        {station && (
          <section className={styles.panel} aria-labelledby="linked-bill-heading">
            <div className={styles.head}>
              <h2 id="linked-bill-heading">
                {t("绑定账号账单", "Linked account bill")}
                <span>{displayContent(selectedStation?.name ?? "", locale)}{linked?.accountId || linked?.masked ? ` · ${linked.accountId ?? linked.masked}` : ` · ${t("未绑定账号", "No linked account")}`}{selectedStation?.settlementCycle ? ` · ${settlementCycleLabel(selectedStation.settlementCycle, locale)}` : ""}</span>
              </h2>
            </div>
            {linked?.summary ? <>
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
                {linked.summary.provider === "hotkey" && linked.summary.todayUsd && (
                  <div>
                    <span>{t("今日跑量", "Today usage")}</span>
                    <strong>{formatKnifeUsd(linked.summary.todayUsd)}</strong>
                  </div>
                )}
                {linked.summary.provider === "hotkey" && linked.summary.yesterdayUsd && (
                  <div>
                    <span>{t("昨日跑量", "Yesterday usage")}</span>
                    <strong>{formatKnifeUsd(linked.summary.yesterdayUsd)}</strong>
                  </div>
                )}
                {linked.summary.provider === "hotkey" && linked.summary.range14dUsd && (
                  <div>
                    <span>{t("近 14 天跑量", "Last 14 days")}</span>
                    <strong>{formatKnifeUsd(linked.summary.range14dUsd)}</strong>
                  </div>
                )}
                {linked.summary.provider === "hotkey" && linked.summary.dailyAvgUsd && (
                  <div>
                    <span>{t("日均", "Daily average")}</span>
                    <strong>{formatKnifeUsd(linked.summary.dailyAvgUsd)}</strong>
                  </div>
                )}
                {stationPrice && (
                  <div>
                    <span>{t("可结算金额（CNY）", "Payable (CNY)")}</span>
                    <strong className={styles.accent}>{settlementQuote ? formatCnyAmount(settlementQuote.amountCny) : "—"}</strong>
                  </div>
                )}
                {stationPrice && (
                  <div>
                    <span>{t("结算单价（CNY/USD）", "Settlement price (CNY/USD)")}</span>
                    <strong>¥{formatSettlementPrice(stationPrice.priceCny)}</strong>
                  </div>
                )}
                <div>
                  <span>{t("更新时间（北京时间）", "Updated (Beijing time)")}</span>
                  <strong>{billTime(linked.summary.fetchedAt, locale)}</strong>
                </div>
              </div>
            </> : linked ? <p className={styles.empty}>{linkedProvider === "119"
                ? t("尚未保存该绑定账号的 119 平台数据，请在「账号绑定」重新查询一次 119 平台账号。", "No 119 platform summary has been saved for this linked account yet. Run the 119 platform lookup on the Account linking page once.")
                : linkedProvider === "g1"
                  ? t("尚未保存该绑定账号的 G1 平台数据，请在「账号绑定」重新查询一次 G1 平台账号。", "No G1 platform summary has been saved for this linked account yet. Run the G1 platform lookup on the Account linking page once.")
                  : linkedProvider === "kangaroo"
                    ? t("尚未保存该绑定账号的袋鼠总供货商数据，请在「账号绑定」重新查询一次袋鼠总供货商账号。", "No Kangaroo supplier summary has been saved for this linked account yet. Run the Kangaroo supplier lookup on the Account linking page once.")
                    : linkedProvider === "supper"
                      ? t("尚未保存该绑定账号的 Supper 总供应商数据，请在「账号绑定」重新查询一次 Supper 总供应商账号。", "No Supper supplier summary has been saved for this linked account yet. Run the Supper supplier lookup on the Account linking page once.")
                      : linkedProvider === "tmd"
                        ? t("尚未保存该绑定账号的 TMD 总供应商数据，请在「账号绑定」重新查询一次 TMD 总供应商账号。", "No TMD supplier summary has been saved for this linked account yet. Run the TMD supplier lookup on the Account linking page once.")
                        : linkedProvider === "nonoapi"
                          ? t("尚未保存该绑定账号的 NonoAPI 总供应商数据，请在「账号绑定」重新查询一次 NonoAPI 总供应商账号。", "No NonoAPI supplier summary has been saved for this linked account yet. Run the NonoAPI supplier lookup on the Account linking page once.")
                          : linkedProvider === "bykey"
                            ? t("尚未保存该绑定账号的量序云数据，请在「账号绑定」重新查询一次量序云账号。", "No Liangxu summary has been saved for this linked account yet. Run the Liangxu lookup on the Account linking page once.")
                            : linkedProvider === "hotkey"
                              ? t("后台尚未同步到该绑定账号的 Hotkey 数据，每 5 分钟自动更新，请稍后刷新。", "The background sync has not saved a Hotkey summary for this linked account yet. It updates every five minutes; refresh later.")
                            : linkedProvider === "oai"
                              ? t("后台尚未同步到该绑定账号的 OAI 数据，每 20 分钟自动更新，请稍后刷新。", "The background sync has not saved an OAI summary for this linked account yet. It updates every 20 minutes; refresh later.")
                            : linkedProvider === "8088"
                              ? t("尚未保存该绑定账号的 8088 总供货商数据，请在「账号绑定」重新查询一次 8088 总供货商账号。", "No 8088 supplier summary has been saved for this linked account yet. Run the 8088 supplier lookup on the Account linking page once.")
                              : linkedProvider === "xlink"
                                ? t("尚未保存该绑定账号的 Xlink 总供应商数据，请在「账号绑定」重新查询一次 Xlink 总供应商账号。", "No Xlink supplier summary has been saved for this linked account yet. Run the Xlink supplier lookup on the Account linking page once.")
                              : linkedProvider === "lk999"
                                ? t("尚未保存该绑定账号的 lk999 总供应商数据，请在「账号绑定」重新查询一次 lk999 总供应商账号。", "No lk999 supplier summary has been saved for this linked account yet. Run the lk999 supplier lookup on the Account linking page once.")
                            : t("后台尚未同步到该绑定账号的 APIHub 数据，每 5 分钟自动更新，请稍后刷新。", "The background sync has not saved an APIHub summary for this linked account yet. It updates every five minutes; refresh later.")}</p>
              : <p className={styles.empty}>{t("该号台尚未绑定账号，请先在「账号绑定」完成绑定。", "No account is linked to this platform yet. Link one on the Account linking page first.")}</p>}
          </section>
        )}
        {meters === null ? (
          <p className={styles.unavailable} role="status">{t("暂时无法读取绑定账号用量，请稍后刷新。", "Linked account usage is unavailable. Please refresh later.")}</p>
        ) : meters.length > 0 && (
          <section className={styles.panel}>
            <div className={styles.head}>
              <h2>{t("绑定账号用量", "Linked account usage")}</h2>
              <span>{t("未出账用量仅展示计量进度，不计入已结算刀数。", "Unbilled usage shows metering progress only and is not included in settled knife USD.")}</span>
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
                <span>{item.accountId ?? item.accountMasked}</span>
                {item.payout && <span>{t("收款方式：", "Payout: ")}{payoutDestinationText(item.payout, locale === "en", true)}</span>}
              </div>
              <div>
                <span>{t("申请金额（刀）", "Requested (knife USD)")}</span>
                <strong>{formatKnifeUsd(item.amountUsd)}</strong>
                {item.payableCny && (
                  <small>
                    {formatCnyAmount(item.payableCny)}
                    {item.payableRate ? ` · ${t("汇率", "Rate")} ¥${item.payableRate}/U` : ""}
                  </small>
                )}
              </div>
              <div>
                <span>{t("应结 U", "Payable U")}</span>
                {(() => {
                  const payableUsd = item.payableCny && item.payableRate
                    ? cnyToUsdAmount(item.payableCny, item.payableRate) : null;
                  return payableUsd
                    ? <strong className={styles.withdrawPayable}>{payableUsd} U</strong>
                    : <small>—</small>;
                })()}
              </div>
              <div>
                <span>{t("提交时间", "Submitted")}</span>
                <time dateTime={item.createdAt}>{billTime(item.createdAt, locale)}</time>
              </div>
              <div>
                <span>{t("状态", "Status")}</span>
                <span className={styles.withdrawStatusLine}>
                  <span className={styles.withdrawStatus} data-status={item.status}>
                    {withdrawalStatus(item.status)}
                  </span>
                  {item.status === "rejected" && item.rejectionReason && (
                    <WithdrawalRejectReason reason={item.rejectionReason} english={locale === "en"} />
                  )}
                </span>
                {item.reviewedAt && <small>{billTime(item.reviewedAt, locale)}</small>}
              </div>
            </li>)}
          </ul> : <p className={styles.empty}>{t("暂无提现申请。", "No withdrawal requests yet.")}</p>}
        </section>
      </BillsAutoRefresh>
    </PortalShell>
  );
}

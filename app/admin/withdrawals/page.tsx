import Link from "next/link";
import { SelectDropdown } from "@/components/select-dropdown";
import { requireAdminPage } from "@/lib/admin-access";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { readRate } from "@/lib/market-admin";
import { cnyToUsdAmount, formatSettlementPrice, type SettlementSegment } from "@/lib/settlement-pricing-math";
import { getI18n } from "@/lib/i18n-server";
import { boundPayoutDestinations, payoutDestinationText } from "@/lib/payout-method";
import { getPayoutMethodSettings } from "@/lib/payout-method-settings";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getSettlementProfile } from "@/lib/settlement-profile";
import { memberById } from "@/lib/members";
import {
  getWithdrawalHistoryForRecords,
  getWithdrawalTotalsForMembers,
  listWithdrawalRequests,
  listWithdrawalStations,
  normalizeWithdrawalMember,
  normalizeWithdrawalStation,
} from "@/lib/withdrawal-requests";
import { getBindingSnapshotsForMembers, type BindingSnapshot } from "@/lib/external-snapshots";
import {
  previousWithdrawals,
  remainingAfterWithdrawal,
  seatTotalsKey,
  selectWithdrawalStation,
  stationSuppliedUsd,
  type WithdrawalTotals,
} from "@/lib/withdrawal-summary";
import { AdminActionForm } from "../admin-action-form";
import { FeedbackNotice } from "@/components/feedback-popup";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import pageStyles from "./withdrawals.module.css";
import { memberTime } from "../members/member-list";
import { reviewWithdrawalAction } from "./actions";
import { PayoutFallbackDialog, PayoutQrButton, WithdrawalDetailDialog, type FallbackPayout } from "./withdrawal-detail";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

const filters = ["pending", "approved", "rejected", "all"] as const;

function unitPriceLabel(segments: SettlementSegment[], english: boolean): string {
  const prices = [...new Set(segments.map(segment => segment.priceCny))];
  if (!prices.length) return "—";
  const unit = english ? "USD" : "刀";
  const text = prices.map(price => `¥${formatSettlementPrice(price)}/${unit}`).join(" / ");
  return prices.length > 1 ? (english ? `Tiered ${text}` : `分段 ${text}`) : text;
}

export default async function WithdrawalsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const adminPath = await getRequestAdminPath();
  const { locale, t } = await getI18n();
  const params = await searchParams;
  const rawStatus = Array.isArray(params.status) ? params.status[0] : params.status;
  const status = filters.find(item => item === rawStatus) ?? "pending";
  const rawPage = Array.isArray(params.page) ? params.page[0] : params.page;
  const page = typeof rawPage === "string" && /^[1-9]\d{0,7}$/.test(rawPage) ? Number(rawPage) : 1;
  const rawStation = Array.isArray(params.station) ? params.station[0] : params.station;
  const showAllStations = rawStation === "all";
  const requestedStation = normalizeWithdrawalStation(rawStation);
  const rawMember = Array.isArray(params.member) ? params.member[0] : params.member;
  const member = normalizeWithdrawalMember(rawMember);
  const path = adminPath + "/withdrawals";
  const [stationOptions, rate, memberProfile] = await Promise.all([
    listWithdrawalStations(),
    readRate().catch(() => "6.7"),
    member ? memberById(member).catch(() => null) : Promise.resolve(null),
  ]);
  // Default to one platform; "all" explicitly mixes every platform's records.
  const station = showAllStations ? null : selectWithdrawalStation(stationOptions, requestedStation);
  const stationFilter = showAllStations ? "all" : station;
  const { records, hasMore, total, totalPages } = showAllStations || station
    ? await listWithdrawalRequests(status, page, station, member)
    : { records: [], hasMore: false, total: 0, totalPages: 1 };
  const stationName = showAllStations
    ? t("全部号台", "All platforms")
    : station ? stationOptions.find(option => option.id === station)?.name ?? station : null;
  const memberName = member ? memberProfile?.name ?? member : null;
  const memberIds = [...new Set(records.map(record => record.memberId))];
  const [totals, history, snapshotsByMember] = await Promise.all([
    getWithdrawalTotalsForMembers(memberIds)
      .catch(() => ({ bySeat: new Map<string, WithdrawalTotals>(), byMember: new Map<string, WithdrawalTotals>() })),
    getWithdrawalHistoryForRecords(records).catch(() => []),
    getBindingSnapshotsForMembers(memberIds).catch(() => new Map<string, BindingSnapshot[]>()),
  ]);
  const previousByRecord = previousWithdrawals(history);
  const queryHref = (overrides: { status?: string; page?: number; member?: string | null } = {}) => {
    const query = new URLSearchParams();
    query.set("status", overrides.status ?? status);
    if (stationFilter) query.set("station", stationFilter);
    const nextMember = overrides.member === undefined ? member : overrides.member;
    if (nextMember) query.set("member", nextMember);
    if (overrides.page && overrides.page > 1) query.set("page", String(overrides.page));
    return `${path}?${query}`;
  };
  const result = Array.isArray(params.result) ? params.result[0] : params.result;
  const labels = {
    pending: t("待处理", "Pending"),
    approved: t("已批准", "Approved"),
    rejected: t("已拒绝", "Rejected"),
    all: t("全部", "All"),
  };
  const statusLabel = (value: string) => value === "approved" ? labels.approved : value === "rejected" ? labels.rejected : labels.pending;
  const statusHref = (next: string) => queryHref({ status: next });
  // Older requests have no payout snapshot; show the member's current bound methods as a fallback.
  const fallbackPayouts = new Map<string, FallbackPayout[]>();
  const missingPayoutMembers = [...new Set(records.filter(record => !record.payout).map(record => record.memberId))];
  if (missingPayoutMembers.length) {
    const [profiles, payoutMethods] = await Promise.all([
      Promise.all(missingPayoutMembers.map(memberId => getSettlementProfile(memberId).catch(() => null))),
      getPayoutMethodSettings(),
    ]);
    missingPayoutMembers.forEach((memberId, index) => {
      const profile = profiles[index];
      if (!profile) return;
      fallbackPayouts.set(memberId, boundPayoutDestinations(profile, payoutMethods).map(destination => {
        const text = payoutDestinationText(destination, locale === "en", false);
        const qrLinks = destination.method === "alipay" || destination.method === "wechat"
          ? [{
              label: t("查看收款码", "View QR code"),
              href: `${path}/qr?member=${encodeURIComponent(memberId)}&channel=${destination.method}`,
            }]
          : destination.method === "wallet" ? [
              ...(destination.tronAddress ? [{
                label: t("查看 Tron 收款码", "View Tron QR code"),
                href: `${path}/qr?member=${encodeURIComponent(memberId)}&channel=wallet&chain=tron`,
              }] : []),
              ...(destination.bscAddress ? [{
                label: t("查看 BSC 收款码", "View BSC QR code"),
                href: `${path}/qr?member=${encodeURIComponent(memberId)}&channel=wallet&chain=bsc`,
              }] : []),
            ] : [];
        return { text, qrLinks };
      }));
    });
  }

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("提现申请", "Withdrawal requests")}</h1>
            <p className={styles.muted}>{t("会员在账单页按可申请结算刀数提交，并选择已绑定的收款方式。批准后会把申请金额累计登记到该账号的已结算刀数；拒绝不会修改已结算刀数。", "Members submit requests from My Bills for the amount available to settle and choose one of their linked payout methods. Approval adds the requested amount to the seat's settled knife USD; rejection leaves settled amounts unchanged.")}</p>
          </div>
        </div>
        {result === "approved" && <FeedbackNotice tone="success" message={t("已批准提现申请并登记已结算刀数。", "Withdrawal request approved and settled knife USD recorded.")} clearParams={["result"]} triggerKey={Date.now()} />}
        {result === "rejected" && <FeedbackNotice tone="success" message={t("已拒绝提现申请。", "Withdrawal request rejected.")} clearParams={["result"]} triggerKey={Date.now()} />}
        {result === "invalid" && <FeedbackNotice tone="error" message={t("申请无效或已被处理，请刷新后重试。", "The request is invalid or was already reviewed. Refresh and try again.")} clearParams={["result"]} triggerKey={Date.now()} />}
        {result === "reason" && <FeedbackNotice tone="error" message={t("拒绝提现申请时必须填写拒绝原因（最多 500 个字符）。", "A rejection reason is required when rejecting a withdrawal request (up to 500 characters).")} clearParams={["result"]} triggerKey={Date.now()} />}
        {result === "failed" && <FeedbackNotice tone="error" message={t("处理失败，请稍后重试。", "Could not process the request. Try again later.")} clearParams={["result"]} triggerKey={Date.now()} />}
        <section className={styles.card}>
          <div className={styles.tableHeading}>
            <h2>{t("提现申请列表", "Withdrawal request list")}</h2>
            <span className={styles.countPill}>{stationName
              ? t(`${stationName} · 第 ${page} / ${totalPages} 页 · 共 ${total} 条 · 每页 50 条`, `${stationName} · Page ${page} of ${totalPages} · ${total} total · 50 per page`)
              : t("暂无号台", "No platforms")}</span>
          </div>
          <div className={pageStyles.filterBar}>
            <form className={pageStyles.stationForm} method="get" action={path}>
              <input type="hidden" name="status" value={status} />
              {member && <input type="hidden" name="member" value={member} />}
              <label className={pageStyles.filterField}>
                {t("号台", "Platform")}
                <SelectDropdown
                  name="station"
                  ariaLabel={t("按号台筛选", "Filter by platform")}
                  defaultValue={stationFilter ?? "all"}
                  compact
                  className={pageStyles.stationSelect}
                  options={[
                    { value: "all", label: t("全部号台", "All platforms") },
                    ...stationOptions.map(option => ({ value: option.id, label: option.name || option.id })),
                  ]}
                />
              </label>
              <button className={styles.button} type="submit">{t("筛选", "Filter")}</button>
              <Link className={styles.buttonSecondary} href={`${path}?status=${status}`}>{t("清除", "Clear")}</Link>
              {memberName && (
                <span className={pageStyles.activeFilter}>
                  {t("会员：", "Member: ")}<bdi>{memberName}</bdi>
                  <Link href={queryHref({ member: null, page: 1 })}>{t("移除会员筛选", "Remove member filter")}</Link>
                </span>
              )}
            </form>
            <nav className={pageStyles.statusTabs} aria-label={t("按提现状态筛选", "Filter withdrawals by status")}>
              {filters.map(item => <Link key={item} href={statusHref(item)} className={status === item ? styles.button : styles.buttonSecondary}
                aria-current={status === item ? "page" : undefined}>{labels[item]}</Link>)}
            </nav>
          </div>
          {records.length === 0 ? <p className={styles.muted}>{memberName
            ? t(`会员「${memberName}」暂无符合条件的提现申请。`, `No matching withdrawal requests for ${memberName}.`)
            : stationName
              ? t(`号台「${stationName}」暂无符合条件的提现申请。`, `No matching withdrawal requests for ${stationName}.`)
              : t("暂无提现申请。", "No withdrawal requests.")}</p> : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("会员", "Member")}</th>
                    <th>{t("号台", "Platform")}</th>
                    <th>{t("绑定账号", "Linked account")}</th>
                    <th>{t("总金额", "Total")}</th>
                    <th>{t("收款信息", "Payout details")}</th>
                    <th>{t("申请金额（USD）", "Requested (USD)")}</th>
                    <th>{t("单价（CNY/刀）", "Unit price (CNY/USD)")}</th>
                    <th>{t("应结 U", "Payable (USDT)")}</th>
                    <th>{t("总额 / 申请前已结算", "Total / settled before")}</th>
                    <th>{t("总提现", "Total withdrawn")}</th>
                    <th>{t("申请后剩余（USD）", "Remaining after request (USD)")}</th>
                    <th>{t("提交时间", "Submitted")}</th>
                    <th>{t("状态", "Status")}</th>
                    <th>{t("操作", "Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map(record => {
                    const payableUsd = record.payableCny ? cnyToUsdAmount(record.payableCny, rate) : null;
                    const memberTotals = totals.byMember.get(record.memberId);
                    const seatTotals = totals.bySeat.get(seatTotalsKey(record.memberId, record.stationId));
                    const snapshots = snapshotsByMember.get(record.memberId) ?? [];
                    const stationTotalUsd = stationSuppliedUsd(
                      snapshots.map(snapshot => ({ stationId: snapshot.stationId, totalUsd: snapshot.summary.totalUsd })),
                      record.stationId,
                    ) ?? record.totalUsd;
                    const previous = previousByRecord.get(record.id);
                    const remainingAfter = remainingAfterWithdrawal(record);
                    const qrLinks = record.payout?.method === "alipay" || record.payout?.method === "wechat"
                      ? [{
                          label: t("查看收款码", "View QR code"),
                          href: `${path}/qr?id=${encodeURIComponent(record.id)}`,
                        }]
                      : record.payout?.method === "wallet" ? [
                          ...(record.payout.tronAddress ? [{
                            label: t("查看 Tron 收款码", "View Tron QR code"),
                            href: `${path}/qr?id=${encodeURIComponent(record.id)}&chain=tron`,
                          }] : []),
                          ...(record.payout.bscAddress ? [{
                            label: t("查看 BSC 收款码", "View BSC QR code"),
                            href: `${path}/qr?id=${encodeURIComponent(record.id)}&chain=bsc`,
                          }] : []),
                        ] : [];
                    return <tr key={record.id}>
                    <td data-label={t("会员", "Member")}><bdi>{record.memberName}</bdi></td>
                    <td data-label={t("号台", "Platform")}><bdi>{record.stationName}</bdi></td>
                    <td data-label={t("绑定账号", "Linked account")}><bdi>{record.accountId ?? record.accountMasked}</bdi></td>
                    <td data-label={t("总金额", "Total")}>
                      <strong>{formatKnifeUsd(stationTotalUsd)}</strong>
                    </td>
                    <td data-label={t("收款信息", "Payout details")}>
                      {record.payout ? (
                        <PayoutQrButton text={payoutDestinationText(record.payout, locale === "en", false)} qrLinks={qrLinks} />
                      ) : <PayoutFallbackDialog payouts={fallbackPayouts.get(record.memberId) ?? []} />}
                    </td>
                    <td data-label={t("申请金额（USD）", "Requested (USD)")}><strong>{formatKnifeUsd(record.amountUsd)}</strong></td>
                    <td data-label={t("单价（CNY/刀）", "Unit price (CNY/USD)")}>{unitPriceLabel(record.payableSegments, locale === "en")}</td>
                    <td data-label={t("应结 U", "Payable (USDT)")}>
                      {payableUsd ? <>
                        <strong>{payableUsd} U</strong>
                        <small className={pageStyles.rateHint}>{t(`汇率 ¥${rate}/U`, `Rate ¥${rate}/U`)}</small>
                      </> : "—"}
                    </td>
                    <td data-label={t("总额 / 申请前已结算", "Total / settled before")}>{formatKnifeUsd(record.totalUsd)} / {formatKnifeUsd(record.settledUsd)}</td>
                    <td data-label={t("总提现", "Total withdrawn")}>
                      {previous
                        ? <strong>{formatKnifeUsd(previous.amountUsd)}</strong>
                        : <span className={pageStyles.rateHint}>{t("首次提现", "First withdrawal")}</span>}
                      <small className={pageStyles.rateHint}>
                        {t(`已提现 ${formatKnifeUsd(previous?.approvedBeforeUsd ?? "0.0000")}`,
                          `Withdrawn ${formatKnifeUsd(previous?.approvedBeforeUsd ?? "0.0000")}`)}
                      </small>
                    </td>
                    <td data-label={t("申请后剩余（USD）", "Remaining after request (USD)")}>
                      <strong>{remainingAfter ? formatKnifeUsd(remainingAfter) : "—"}</strong>
                      {record.status === "rejected" && <small className={pageStyles.rateHint}>{t("已拒绝，额度未扣减", "Rejected, balance unchanged")}</small>}
                    </td>
                    <td data-label={t("提交时间", "Submitted")}><time dateTime={record.createdAt}>{memberTime(record.createdAt, locale)}</time></td>
                    <td data-label={t("状态", "Status")}>
                      <span className={pageStyles.statusBadge} data-status={record.status}>
                        {statusLabel(record.status)}
                      </span>
                      {record.status === "rejected" && record.rejectionReason && (
                        <small className={pageStyles.reasonText}>{record.rejectionReason}</small>
                      )}
                    </td>
                    <td data-label={t("操作", "Actions")}>
                      <div className={styles.rowActions}>
                        {record.status === "pending" && <>
                          <AdminActionForm action={reviewWithdrawalAction} className={styles.rowActions}>
                            <input type="hidden" name="id" value={record.id} />
                            <input type="hidden" name="filter" value={status} />
                            {stationFilter && <input type="hidden" name="station" value={stationFilter} />}
                            {member && <input type="hidden" name="member" value={member} />}
                            <button type="submit" name="decision" value="approve" className={styles.smallButton} disabled={record.status !== "pending"}>
                              {t("批准并登记", "Approve & record")}
                            </button>
                          </AdminActionForm>
                          <AdminActionForm action={reviewWithdrawalAction} className={styles.rejectForm}>
                            <input type="hidden" name="id" value={record.id} />
                            <input type="hidden" name="filter" value={status} />
                            {stationFilter && <input type="hidden" name="station" value={stationFilter} />}
                            {member && <input type="hidden" name="member" value={member} />}
                            <input className={styles.reasonInput} name="reason" required maxLength={500}
                              placeholder={t("拒绝原因（必填）", "Rejection reason (required)")}
                              aria-label={t("拒绝原因（必填）", "Rejection reason (required)")} />
                            <button type="submit" name="decision" value="reject" className={`${styles.smallButton} ${styles.smallButtonDanger}`}>
                              {t("拒绝", "Reject")}
                            </button>
                          </AdminActionForm>
                        </>}
                        <WithdrawalDetailDialog detail={{
                          id: record.id,
                          memberName: record.memberName,
                          memberId: record.memberId,
                          stationName: record.stationName,
                          accountId: record.accountId ?? record.accountMasked,
                          payoutText: record.payout ? payoutDestinationText(record.payout, locale === "en", false) : null,
                          qrLinks,
                          fallbackPayouts: fallbackPayouts.get(record.memberId) ?? [],
                          amountUsd: formatKnifeUsd(record.amountUsd),
                          payableCny: record.payableCny,
                          payableUsd,
                          payableSegments: record.payableSegments,
                          unitPrice: unitPriceLabel(record.payableSegments, locale === "en"),
                          rate,
                          totalUsd: formatKnifeUsd(record.totalUsd),
                          settledUsd: formatKnifeUsd(record.settledUsd),
                          previousAmountUsd: previous ? formatKnifeUsd(previous.amountUsd) : null,
                          previousApprovedBeforeUsd: formatKnifeUsd(previous?.approvedBeforeUsd ?? "0.0000"),
                          previousSubmittedAt: previous ? memberTime(previous.createdAt, locale) : null,
                          remainingAfterUsd: remainingAfter ? formatKnifeUsd(remainingAfter) : "—",
                          memberApprovedUsd: formatKnifeUsd(memberTotals?.approvedUsd ?? "0.0000"),
                          memberPendingUsd: formatKnifeUsd(memberTotals?.pendingUsd ?? "0.0000"),
                          memberApprovedCount: memberTotals?.approvedCount ?? 0,
                          memberPendingCount: memberTotals?.pendingCount ?? 0,
                          seatApprovedUsd: formatKnifeUsd(seatTotals?.approvedUsd ?? "0.0000"),
                          submittedAt: memberTime(record.createdAt, locale),
                          createdAt: record.createdAt,
                          status: record.status,
                          reviewedAt: record.reviewedAt ? memberTime(record.reviewedAt, locale) : null,
                          reviewedBy: record.reviewedBy,
                          rejectionReason: record.rejectionReason,
                        }} />
                      </div>
                    </td>
                  </tr>;
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className={styles.actions}>
            {page > 1
              ? <Link className={styles.buttonSecondary} href={queryHref({ page: page - 1 })} rel="prev">{t("上一页", "Previous")}</Link>
              : <span className={`${styles.buttonSecondary} ${styles.pageDisabled}`} aria-disabled="true">{t("上一页", "Previous")}</span>}
            <span className={styles.pageStatus} aria-live="polite">
              {t(`第 ${page} / ${totalPages} 页 · 共 ${total} 条`, `Page ${page} of ${totalPages} · ${total} total`)}
            </span>
            {hasMore
              ? <Link className={styles.buttonSecondary} href={queryHref({ page: page + 1 })} rel="next">{t("下一页", "Next")}</Link>
              : <span className={`${styles.buttonSecondary} ${styles.pageDisabled}`} aria-disabled="true">{t("下一页", "Next")}</span>}
          </div>
        </section>
      </div>
    </main>
  );
}

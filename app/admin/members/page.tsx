import Link from "next/link";
import { requireAdminPage } from "@/lib/admin-access";
import { getBindingSnapshotsForMembers, type BindingSnapshot } from "@/lib/external-snapshots";
import { getActiveMemberBans } from "@/lib/honeypot";
import { getI18n } from "@/lib/i18n-server";
import { getAssignmentsForMembers } from "@/lib/inventory";
import { formatKnifeUsd, remainingKnifeUsd } from "@/lib/knife-usd";
import { memberEmailViews } from "@/lib/member-email";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getMemberSeatSettlementsForMembers, type SeatSettlement } from "@/lib/seat-settlements";
import { getMemberSettlementTiersForMembers, getStationSettlementPrices } from "@/lib/settlement-pricing";
import { getWithdrawalTotalsForMembers } from "@/lib/withdrawal-requests";
import { seatTotalsKey, type WithdrawalTotals } from "@/lib/withdrawal-summary";
import { formatCnyAmount, priceSettlementInterval, type SettlementTier } from "@/lib/settlement-pricing-math";
import { SelectDropdown } from "@/components/select-dropdown";
import { AdminActionForm } from "../admin-action-form";
import { FeedbackNotice } from "@/components/feedback-popup";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { batchBanMembersAction, batchDeleteMembersAction, batchReleaseMembersAction, batchUnbanMembersAction } from "./batch-actions";
import { SelectAllMembers } from "./batch-select";
import { MemberBatchToolbar } from "./batch-toolbar";
import { memberFilters, memberLabels, memberList, memberPageHref, memberPaging, memberTime } from "./member-list";
import { MemberSeatsDialog } from "./member-seats-dialog";
import { PasswordResetDialog } from "./password-reset-dialog";
import seatsLocal from "./member-seats-dialog.module.css";
import local from "./members.module.css";
import { SeatSettlementDialog } from "./seat-settlement-dialog";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;

export default async function MembersPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireAdminPage();
  const adminPath = await getRequestAdminPath();
  const { locale, t } = await getI18n();
  const labels = memberLabels(locale);
  const path = adminPath + "/members";
  const params = await searchParams;
  const filters = memberFilters(first(params.q), first(params.binding), first(params.profile));
  const { rows, total } = await memberList(filters);
  const { page, pages, start, end } = memberPaging(rows.length, first(params.page));
  const visible = rows.slice(start, end);
  const visibleIds = visible.map((member) => member.id);
  const [emails, assignmentsByMember, snapshotsByMember, settlementsByMember, stationPrices, tiersByMember, bansByMember, withdrawalTotals] = await Promise.all([
    memberEmailViews(visibleIds),
    getAssignmentsForMembers(visibleIds),
    getBindingSnapshotsForMembers(visibleIds).catch(() => new Map<string, BindingSnapshot[]>()),
    getMemberSeatSettlementsForMembers(visibleIds).catch(() => new Map<string, Map<string, SeatSettlement>>()),
    getStationSettlementPrices().catch(() => new Map()),
    getMemberSettlementTiersForMembers(visibleIds).catch(() => new Map<string, Map<string, SettlementTier[]>>()),
    getActiveMemberBans(visibleIds).catch(() => new Map<string, number>()),
    getWithdrawalTotalsForMembers(visibleIds).catch(() => ({
      bySeat: new Map<string, WithdrawalTotals>(),
      byMember: new Map<string, WithdrawalTotals>(),
    })),
  ]);
  const query = new URLSearchParams(filters).toString();
  const pageUrl = (n: number) => memberPageHref(path, filters, n);
  const settlementResult = first(params.settlement);
  const seatsParam = first(params.seats);
  const settlementMemberId = settlementResult && seatsParam && visible.some((member) => member.id === seatsParam)
    ? seatsParam
    : null;
  const batchResult = first(params.batch);
  const batchError = first(params.batchError);
  const batchCount = /^\d{1,6}$/.test(first(params.count) ?? "") ? Number(first(params.count)) : 0;
  const batchFailed = /^\d{1,6}$/.test(first(params.failed) ?? "") ? Number(first(params.failed)) : 0;
  const claimedLabel = t("已领个数", "Claimed");

  const flashKey = Date.now();

  function batchStatus() {
    const clear = ["batch", "batchError", "count", "failed"];
    if (batchError === "no-selection") {
      return <FeedbackNotice tone="error" message={t("请先勾选需要操作的会员。", "Select the members to act on first.")} clearParams={clear} triggerKey={flashKey} />;
    }
    if (batchError === "code") {
      return <FeedbackNotice tone="error" message={t(
        "批量操作失败：管理员双重验证未通过。请确认已配置管理员 2FA，并输入当前未使用过的 6 位动态码。",
        "Bulk action failed: admin two-factor verification failed. Make sure admin 2FA is configured and enter a current, unused 6-digit code.",
      )} clearParams={clear} triggerKey={flashKey} />;
    }
    if (batchError === "failed") {
      return <FeedbackNotice tone="error" message={t("批量操作失败，请稍后重试。", "Bulk action failed. Try again later.")} clearParams={clear} triggerKey={flashKey} />;
    }
    const suffix = batchFailed ? t(`，${batchFailed} 项失败`, `, ${batchFailed} failed`) : "。";
    if (batchResult === "ban") {
      return <FeedbackNotice tone="success" message={`${t(`已批量封禁 ${batchCount} 名会员`, `Banned ${batchCount} selected members`)}${batchFailed ? suffix : "。"}`} clearParams={clear} triggerKey={flashKey} />;
    }
    if (batchResult === "unban") {
      return <FeedbackNotice tone="success" message={`${t(`已解除 ${batchCount} 名会员的封禁`, `Lifted bans for ${batchCount} selected members`)}${batchFailed ? suffix : "。"}`} clearParams={clear} triggerKey={flashKey} />;
    }
    if (batchResult === "release") {
      return <FeedbackNotice tone="success" message={`${t(`已释放 ${batchCount} 个账号`, `Released ${batchCount} claimed seats`)}${batchFailed ? suffix : "。"}`} clearParams={clear} triggerKey={flashKey} />;
    }
    if (batchResult === "delete") {
      return <FeedbackNotice tone="success" message={`${t(`已批量删除 ${batchCount} 名会员`, `Deleted ${batchCount} selected members`)}${batchFailed ? suffix : "。"}`} clearParams={clear} triggerKey={flashKey} />;
    }
    return null;
  }

  function settlementStatus() {
    if (settlementResult === "saved") {
      return <FeedbackNotice tone="success" message={t("已保存该账号的已结算刀数。", "Saved the settled knife USD for this seat.")} clearParams={["settlement"]} triggerKey={flashKey} />;
    }
    if (settlementResult === "invalid") {
      return <FeedbackNotice tone="error" message={t("已结算刀数无效，请填写非负数字，最多保留 4 位小数。", "Enter a nonnegative settled knife USD amount with up to four decimal places.")} clearParams={["settlement"]} triggerKey={flashKey} />;
    }
    if (settlementResult === "failed") {
      return <FeedbackNotice tone="error" message={t("保存已结算刀数失败，请稍后重试。", "Could not save the settled knife USD. Try again later.")} clearParams={["settlement"]} triggerKey={flashKey} />;
    }
    return null;
  }

  function renderEmail(memberId: string) {
    const email = emails.get(memberId);
    if (!email?.masked.trim()) return labels.empty;
    return (
      <>
        <bdi>{email.masked}</bdi>{" "}
        <span className={`${styles.status} ${email.verified ? styles.publicationpublished : styles.publicationdraft}`}>
          {email.verified ? t("已验证", "Verified") : t("未验证", "Unverified")}
        </span>
      </>
    );
  }

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("会员总表", "Member directory")}</h1>
            <p className={styles.muted}>{t("按最近活跃时间排序，时间均为北京时间。仅显示收款资料的填写状态。", "Sorted by most recent activity. All times are in Beijing time. Only the status of payout details is shown.")}</p>
          </div>
          <a className={styles.button} href={`${path}/export?${query}`} download>{t("导出筛选结果 CSV", "Export filtered results as CSV")}</a>
        </div>
        {settlementResult && !settlementMemberId && settlementStatus()}
        <section className={styles.card}>
          <div className={styles.tableHeading}>
            <h2>{t("会员资料", "Member details")}</h2>
            <span className={styles.countPill}>{t(`筛选 ${rows.length} / 共 ${total} 人`, `Matching ${rows.length} of ${total}`)}</span>
          </div>
          <form className={`${styles.stationFilters} ${local.filters}`} method="get" action={path}>
            <label className={styles.filterSearch}>
              {t("搜索会员", "Search members")}
              <input className={styles.input} type="search" name="q" placeholder={t("名称、会员编号、Telegram ID、邮箱或绑定号台用户名", "Name, member ID, Telegram ID, email or bound platform username")} maxLength={80} autoComplete="off" defaultValue={filters.q} />
            </label>
            <label className={styles.filterField}>
              {labels.telegram}
              <SelectDropdown
                name="binding"
                ariaLabel={labels.telegram}
                defaultValue={filters.binding}
                compact
                options={[
                  { value: "all", label: t("全部", "All") },
                  { value: "bound", label: labels.linked },
                  { value: "unbound", label: labels.unlinked },
                ]}
              />
            </label>
            <label className={styles.filterField}>
              {labels.payout}
              <SelectDropdown
                name="profile"
                ariaLabel={labels.payout}
                defaultValue={filters.profile}
                compact
                options={[
                  { value: "all", label: t("全部", "All") },
                  { value: "filled", label: labels.filled },
                  { value: "empty", label: labels.empty },
                ]}
              />
            </label>
            <button className={styles.button} type="submit">{t("筛选", "Filter")}</button>
            <Link className={styles.buttonSecondary} href={path}>{t("清除", "Clear")}</Link>
          </form>
          {(batchResult || batchError) && batchStatus()}
          {visible.length > 0 && (
            <AdminActionForm
              id="members-bulk-form"
              action={batchBanMembersAction}
              actionsByButton={{
                ban: batchBanMembersAction,
                unban: batchUnbanMembersAction,
                release: batchReleaseMembersAction,
                delete: batchDeleteMembersAction,
              }}
              className={styles.bulkToolbar}
            >
              <input type="hidden" name="returnTo" value={memberPageHref(path, filters, page)} />
              <MemberBatchToolbar />
            </AdminActionForm>
          )}
          {visible.length === 0 ? (
            <p className={styles.filterNoResults}>{total ? t("没有匹配的会员，请调整筛选条件。", "No matching members. Try changing the filters.") : t("暂无会员。", "No members yet.")}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={`${styles.table} ${local.table}`}>
                <thead>
                  <tr>
                    <th className={styles.selectionColumn}><SelectAllMembers className={styles.selectAllStations} /></th>
                    <th>{t("会员名称", "Member name")}</th><th>Telegram</th>
                    <th>{labels.payout}</th><th>{labels.lastActive}</th>
                    <th>{claimedLabel}</th><th>{t("领取账号", "Claimed seats")}</th>
                    <th>{t("操作", "Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((member) => {
                    const seats = assignmentsByMember.get(member.id) ?? [];
                    const snapshots = snapshotsByMember.get(member.id) ?? [];
                    const settlements = settlementsByMember.get(member.id) ?? new Map<string, SeatSettlement>();
                    const seatReturnTo = `${memberPageHref(path, filters, page, { seats: member.id })}#seats`;
                    const banUntil = bansByMember.get(member.id);
                    const memberWithdrawalTotals = withdrawalTotals.byMember.get(member.id);
                    return (
                      <tr key={member.id}>
                        <td>
                          <input
                            form="members-bulk-form"
                            aria-label={t(`选择会员 ${member.name}`, `Select ${member.name}`)}
                            type="checkbox"
                            name="ids"
                            value={member.id}
                          />
                        </td>
                        <td>
                          <strong>{member.name}</strong>
                          <p className={styles.muted}>{t("邮箱：", "Email: ")}{renderEmail(member.id)}</p>
                          {banUntil && (
                            <p className={styles.muted}>
                              <span className={`${styles.status} ${styles.publicationdraft}`}>{t("已封禁", "Banned")}</span>{" "}
                              {t(`至 ${memberTime(new Date(banUntil).toISOString(), locale)}`, `until ${memberTime(new Date(banUntil).toISOString(), locale)}`)}
                            </p>
                          )}
                        </td>
                        <td><span className={`${styles.status} ${member.telegram ? styles.publicationpublished : styles.publicationdraft}`}>
                          {member.telegram ? `${labels.linked} ${member.telegram}` : labels.unlinked}
                        </span></td>
                        <td data-label={labels.payout}>{member.filled ? labels.filled : labels.empty}</td>
                        <td data-label={labels.lastActive}><time dateTime={member.lastActiveAt}>{memberTime(member.lastActiveAt, locale)}</time></td>
                        <td data-label={claimedLabel}><strong>{seats.length}</strong></td>
                        <td>
                          <MemberSeatsDialog
                            triggerLabel={t("查看领取账号", "View claimed seats")}
                            triggerAriaLabel={t(`查看 ${member.name} 的领取账号`, `View claimed seats for ${member.name}`)}
                            dialogTitle={`${t(`${member.name} 的领取账号`, `Seats claimed by ${member.name}`)} · ${seats.length}`}
                            closeLabel={t("关闭", "Close")}
                            defaultOpen={settlementMemberId === member.id}
                            memberId={member.id}
                            memberIdLabel={t("会员编号", "Member ID")}
                            status={settlementMemberId === member.id ? settlementStatus() : null}
                          >
                            <dl className={seatsLocal.memberTotals} aria-label={t("该会员提现汇总", "Member withdrawal totals")}>
                              <div>
                                <dt>{t("累计已批准提现", "Total approved withdrawals")}</dt>
                                <dd>{formatKnifeUsd(memberWithdrawalTotals?.approvedUsd ?? "0.0000")}</dd>
                                <small>{t(`${memberWithdrawalTotals?.approvedCount ?? 0} 笔`, `${memberWithdrawalTotals?.approvedCount ?? 0} requests`)}</small>
                              </div>
                              <div>
                                <dt>{t("待审核提现", "Pending withdrawals")}</dt>
                                <dd>{formatKnifeUsd(memberWithdrawalTotals?.pendingUsd ?? "0.0000")}</dd>
                                <small>{t(`${memberWithdrawalTotals?.pendingCount ?? 0} 笔`, `${memberWithdrawalTotals?.pendingCount ?? 0} requests`)}</small>
                              </div>
                              <div>
                                <dt>{t("累计已拒绝", "Total rejected")}</dt>
                                <dd>{formatKnifeUsd(memberWithdrawalTotals?.rejectedUsd ?? "0.0000")}</dd>
                                <small>{t(`${memberWithdrawalTotals?.rejectedCount ?? 0} 笔`, `${memberWithdrawalTotals?.rejectedCount ?? 0} requests`)}</small>
                              </div>
                            </dl>
                            <p className={seatsLocal.hint}>{t("已批准/待审核提现来自会员提交的提现申请；未提现额度按「总供应刀数 − 已结算刀数」计算，已结算刀数可在此手动登记。", "Approved and pending withdrawals come from member requests. Unwithdrawn balance is total supplied minus settled; you can also record settled knife USD manually here.")}</p>
                            {seats.length === 0 ? (
                              <p className={seatsLocal.empty}>{t("该会员尚未领取账号。", "This member has not claimed any seats yet.")}</p>
                            ) : (
                              <div className={seatsLocal.seatList}>
                                {seats.map((seat) => {
                                  const snapshot = snapshots.find((item) => item.stationId === seat.stationId);
                                  const settled = settlements.get(seat.stationId)?.settledUsd ?? "0.0000";
                                  const remaining = snapshot ? remainingKnifeUsd(snapshot.summary.totalUsd, settled) : null;
                                  const seatWithdrawalTotals = withdrawalTotals.bySeat.get(seatTotalsKey(member.id, seat.stationId));
                                  const withdrawalHref = `${adminPath}/withdrawals?status=all&station=${encodeURIComponent(seat.stationId)}&member=${encodeURIComponent(member.id)}`;
                                  const stationPrice = stationPrices.get(seat.stationId)?.priceCny ?? null;
                                  const tiers = tiersByMember.get(member.id)?.get(seat.stationId) ?? [];
                                  const quote = snapshot && remaining
                                    ? priceSettlementInterval({
                                      settledUsd: settled,
                                      totalUsd: snapshot.summary.totalUsd,
                                      tiers,
                                      fallbackPrice: stationPrice,
                                    })
                                    : null;
                                  return (
                                    <article className={seatsLocal.seatCard} key={seat.id}>
                                      <div className={seatsLocal.seatHead}>
                                        <div className={seatsLocal.seatIdentity}>
                                          <strong className={seatsLocal.stationName}>{seat.stationName}</strong>
                                          {seat.accountName && (
                                            <span>{t("账号：", "Account: ")}<code className={seatsLocal.seatCode}>{seat.accountName}</code></span>
                                          )}
                                          <Link className={seatsLocal.historyLink} href={withdrawalHref} prefetch={false}>
                                            {t("查看提现记录", "Withdrawal history")}
                                          </Link>
                                        </div>
                                        <time className={seatsLocal.claimedAt} dateTime={seat.claimedAt}>{memberTime(seat.claimedAt, locale)}</time>
                                      </div>
                                      <dl className={seatsLocal.figures}>
                                        <div className={seatsLocal.figure}>
                                          <dt>{t("总供应刀数", "Total supplied")}</dt>
                                          <dd>{snapshot ? formatKnifeUsd(snapshot.summary.totalUsd) : "—"}</dd>
                                        </div>
                                        <div className={seatsLocal.figure}>
                                          <dt>{t("未提现额度", "Unwithdrawn balance")}</dt>
                                          <dd>{remaining ? formatKnifeUsd(remaining) : "—"}</dd>
                                        </div>
                                        <div className={seatsLocal.figure}>
                                          <dt>{t("已批准提现", "Approved withdrawals")}</dt>
                                          <dd>
                                            {formatKnifeUsd(seatWithdrawalTotals?.approvedUsd ?? "0.0000")}
                                            {(seatWithdrawalTotals?.approvedCount ?? 0) > 0 && (
                                              <small className={seatsLocal.figureNote}>{t(`${seatWithdrawalTotals?.approvedCount} 笔`, `${seatWithdrawalTotals?.approvedCount} requests`)}</small>
                                            )}
                                          </dd>
                                        </div>
                                        <div className={seatsLocal.figure}>
                                          <dt>{t("待审核提现", "Pending withdrawals")}</dt>
                                          <dd>
                                            {formatKnifeUsd(seatWithdrawalTotals?.pendingUsd ?? "0.0000")}
                                            {(seatWithdrawalTotals?.pendingCount ?? 0) > 0 && (
                                              <small className={seatsLocal.figureNote}>{t(`${seatWithdrawalTotals?.pendingCount} 笔`, `${seatWithdrawalTotals?.pendingCount} requests`)}</small>
                                            )}
                                          </dd>
                                        </div>
                                        {stationPrice && (
                                          <div className={seatsLocal.figure}>
                                            <dt>{t("应结 CNY", "Payable CNY")}</dt>
                                            <dd>{quote ? formatCnyAmount(quote.amountCny) : "—"}</dd>
                                          </div>
                                        )}
                                        <div className={seatsLocal.figure}>
                                          <dt>{t("已结算刀数", "Settled knife USD")}</dt>
                                          <dd>
                                            <SeatSettlementDialog
                                              memberId={member.id}
                                              stationId={seat.stationId}
                                              stationName={seat.stationName}
                                              seatCode={seat.code}
                                              returnTo={seatReturnTo}
                                              settledUsd={settled}
                                            />
                                          </dd>
                                        </div>
                                      </dl>
                                    </article>
                                  );
                                })}
                              </div>
                            )}
                          </MemberSeatsDialog>
                        </td>
                        <td data-label={t("操作", "Actions")}>
                          {member.hasLocalLogin
                            ? <PasswordResetDialog memberId={member.id} memberName={member.name} />
                            : <span className={styles.muted}>—</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {pages > 1 && (
            <nav className={local.pagination} aria-label={t("会员列表分页", "Member list pagination")}>
              {page > 1
                ? <Link className={styles.smallButton} href={pageUrl(page - 1)} rel="prev">{t("上一页", "Previous")}</Link>
                : <span className={`${styles.smallButton} ${local.pageDisabled}`} aria-disabled="true">{t("上一页", "Previous")}</span>}
              <span className={local.pageStatus} aria-live="polite">
                {t(`第 ${page} / ${pages} 页`, `Page ${page} of ${pages}`)}
              </span>
              {page < pages
                ? <Link className={styles.smallButton} href={pageUrl(page + 1)} rel="next">{t("下一页", "Next")}</Link>
                : <span className={`${styles.smallButton} ${local.pageDisabled}`} aria-disabled="true">{t("下一页", "Next")}</span>}
            </nav>
          )}
        </section>
      </div>
    </main>
  );
}

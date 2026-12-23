import Link from "next/link";
import { requireAdminPage } from "@/lib/admin-access";
import { getBindingSnapshotsForMembers, type BindingSnapshot } from "@/lib/external-snapshots";
import { getI18n } from "@/lib/i18n-server";
import { getAssignmentsForMembers } from "@/lib/inventory";
import { formatKnifeUsd, remainingKnifeUsd } from "@/lib/knife-usd";
import { memberEmailViews } from "@/lib/member-email";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getMemberSeatSettlementsForMembers, type SeatSettlement } from "@/lib/seat-settlements";
import { getMemberSettlementTiersForMembers, getStationSettlementPrices } from "@/lib/settlement-pricing";
import { formatCnyAmount, priceSettlementInterval, type SettlementTier } from "@/lib/settlement-pricing-math";
import { SelectDropdown } from "@/components/select-dropdown";
import { AdminActionForm } from "../admin-action-form";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { memberFilters, memberLabels, memberList, memberSeatSummary, memberTime } from "./member-list";
import { MemberSeatsDialog } from "./member-seats-dialog";
import local from "./members.module.css";
import { saveSeatSettlementAction } from "./settlement-actions";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;
const perPage = 50;

export default async function MembersPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireAdminPage();
  const adminPath = await getRequestAdminPath();
  const { locale, t } = await getI18n();
  const labels = memberLabels(locale);
  const path = adminPath + "/members";
  const params = await searchParams;
  const filters = memberFilters(first(params.q), first(params.binding), first(params.profile));
  const { rows, total } = await memberList(filters);
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(first(params.page))) || 1));
  const visible = rows.slice((page - 1) * perPage, page * perPage);
  const visibleIds = visible.map((member) => member.id);
  const [emails, assignmentsByMember, snapshotsByMember, settlementsByMember, stationPrices, tiersByMember] = await Promise.all([
    memberEmailViews(visibleIds),
    getAssignmentsForMembers(visibleIds),
    getBindingSnapshotsForMembers(visibleIds).catch(() => new Map<string, BindingSnapshot[]>()),
    getMemberSeatSettlementsForMembers(visibleIds).catch(() => new Map<string, Map<string, SeatSettlement>>()),
    getStationSettlementPrices().catch(() => new Map()),
    getMemberSettlementTiersForMembers(visibleIds).catch(() => new Map<string, Map<string, SettlementTier[]>>()),
  ]);
  const query = new URLSearchParams(filters).toString();
  const pageUrl = (n: number) => `${path}?${query}&page=${n}`;
  const settlementResult = first(params.settlement);
  const seatsParam = first(params.seats);
  const settlementMemberId = settlementResult && seatsParam && visible.some((member) => member.id === seatsParam)
    ? seatsParam
    : null;
  const claimedLabel = t("已领个数 / 总价", "Claimed / total value");

  function settlementStatus() {
    if (settlementResult === "saved") {
      return <p className={styles.notice} role="status">{t("已保存该席位的已结算刀数。", "Saved the settled knife USD for this seat.")}</p>;
    }
    if (settlementResult === "invalid") {
      return <p className={styles.error} role="alert">{t("已结算刀数无效，请填写非负数字，最多保留 4 位小数。", "Enter a nonnegative settled knife USD amount with up to four decimal places.")}</p>;
    }
    if (settlementResult === "failed") {
      return <p className={styles.error} role="alert">{t("保存已结算刀数失败，请稍后重试。", "Could not save the settled knife USD. Try again later.")}</p>;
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
              <input className={styles.input} type="search" name="q" placeholder={t("名称、会员编号或 Telegram ID", "Name, member ID or Telegram ID")} maxLength={80} autoComplete="off" defaultValue={filters.q} />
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
          {visible.length === 0 ? (
            <p className={styles.filterNoResults}>{total ? t("没有匹配的会员，请调整筛选条件。", "No matching members. Try changing the filters.") : t("暂无会员。", "No members yet.")}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={`${styles.table} ${local.table}`}>
                <thead>
                  <tr>
                    <th>{t("会员名称 / 编号", "Member name / ID")}</th><th>Telegram</th>
                    <th>{labels.payout}</th><th>{labels.lastActive}</th>
                    <th>{claimedLabel}</th><th>{t("领取席位", "Claimed seats")}</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((member) => {
                    const seats = assignmentsByMember.get(member.id) ?? [];
                    const snapshots = snapshotsByMember.get(member.id) ?? [];
                    const settlements = settlementsByMember.get(member.id) ?? new Map<string, SeatSettlement>();
                    const summary = memberSeatSummary(seats, snapshots);
                    const seatReturnTo = `${pageUrl(page)}&seats=${encodeURIComponent(member.id)}#seats`;
                    return (
                      <tr key={member.id}>
                        <td>
                          <strong>{member.name}</strong>
                          <p className={styles.muted}>{member.id}</p>
                          <p className={styles.muted}>{t("邮箱：", "Email: ")}{renderEmail(member.id)}</p>
                        </td>
                        <td><span className={`${styles.status} ${member.telegram ? styles.publicationpublished : styles.publicationdraft}`}>
                          {member.telegram ? `${labels.linked} ${member.telegram}` : labels.unlinked}
                        </span></td>
                        <td data-label={labels.payout}>{member.filled ? labels.filled : labels.empty}</td>
                        <td data-label={labels.lastActive}><time dateTime={member.lastActiveAt}>{memberTime(member.lastActiveAt, locale)}</time></td>
                        <td data-label={claimedLabel}>
                          <span className={local.claimedSummary}>
                            <strong>{summary.count}</strong>
                            <span>{summary.totalUsd ? formatKnifeUsd(summary.totalUsd) : "—"}</span>
                          </span>
                        </td>
                        <td>
                          <MemberSeatsDialog
                            triggerLabel={t("查看领取席位", "View claimed seats")}
                            triggerAriaLabel={t(`查看 ${member.name} 的领取席位`, `View claimed seats for ${member.name}`)}
                            dialogTitle={`${t(`${member.name} 的领取席位`, `Seats claimed by ${member.name}`)} · ${seats.length}`}
                            closeLabel={t("关闭", "Close")}
                            defaultOpen={settlementMemberId === member.id}
                            status={settlementMemberId === member.id ? settlementStatus() : null}
                          >
                            <div className={local.seats}>
                              <p className={styles.muted}>{t("会员编号：", "Member ID: ")}{member.id}</p>
                              <p className={styles.muted}>{t("可在此登记每个席位账号的已结算刀数，前台按「总供应刀数 − 已结算刀数」计算可申请结算刀数。", "Record the settled knife USD for each seat account here. The member portal calculates available settlement as total supplied minus settled.")}</p>
                              {seats.length === 0 && <p className={styles.muted}>{t("该会员尚未领取席位。", "This member has not claimed any seats yet.")}</p>}
                              {seats.map((seat) => {
                                const snapshot = snapshots.find((item) => item.stationId === seat.stationId);
                                const settled = settlements.get(seat.stationId)?.settledUsd ?? "0.0000";
                                const remaining = snapshot ? remainingKnifeUsd(snapshot.summary.totalUsd, settled) : null;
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
                                  <div className={styles.changeRow} key={seat.id}>
                                    <time dateTime={seat.claimedAt}>{memberTime(seat.claimedAt, locale)}</time>
                                    <strong>{seat.stationName}</strong>
                                    <span>{t("席位：", "Seat: ")}<code>{seat.code}</code></span>
                                    <div className={local.settlement}>
                                      <span>{t("总供应刀数：", "Total supplied: ")}<strong>{snapshot ? formatKnifeUsd(snapshot.summary.totalUsd) : "—"}</strong></span>
                                      <span>{t("可申请结算：", "Available to settle: ")}<strong>{remaining ? formatKnifeUsd(remaining) : "—"}</strong></span>
                                      {stationPrice && (
                                        <span>{t("应结 CNY：", "Payable CNY: ")}<strong>{quote ? formatCnyAmount(quote.amountCny) : "—"}</strong></span>
                                      )}
                                      <AdminActionForm action={saveSeatSettlementAction} className={local.settlementForm}>
                                        <input type="hidden" name="memberId" value={member.id} />
                                        <input type="hidden" name="stationId" value={seat.stationId} />
                                        <input type="hidden" name="returnTo" value={seatReturnTo} />
                                        <label className={local.settlementLabel}>
                                          {t("已结算刀数", "Settled knife USD")}
                                          <input className={styles.input} name="settledUsd" inputMode="decimal" required maxLength={20}
                                            defaultValue={settled} autoComplete="off" spellCheck={false} />
                                        </label>
                                        <button type="submit" className={styles.smallButton}>{t("保存", "Save")}</button>
                                      </AdminActionForm>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </MemberSeatsDialog>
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
              {page > 1 && <Link className={styles.smallButton} href={pageUrl(page - 1)}>{t("上一页", "Previous")}</Link>}
              <span>{page} / {pages}</span>
              {page < pages && <Link className={styles.smallButton} href={pageUrl(page + 1)}>{t("下一页", "Next")}</Link>}
            </nav>
          )}
        </section>
      </div>
    </main>
  );
}

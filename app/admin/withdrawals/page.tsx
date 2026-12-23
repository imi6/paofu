import Link from "next/link";
import { SelectDropdown } from "@/components/select-dropdown";
import { requireAdminPage } from "@/lib/admin-access";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { listSettlementPriceStations } from "@/lib/settlement-pricing";
import { formatCnyAmount, formatSettlementPrice } from "@/lib/settlement-pricing-math";
import { getI18n } from "@/lib/i18n-server";
import { boundPayoutDestinations, payoutDestinationText } from "@/lib/payout-method";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getSettlementProfile } from "@/lib/settlement-profile";
import { listWithdrawalRequests, listWithdrawalStations, normalizeWithdrawalStation } from "@/lib/withdrawal-requests";
import { AdminActionForm } from "../admin-action-form";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import pageStyles from "./withdrawals.module.css";
import { memberTime } from "../members/member-list";
import { reviewWithdrawalAction, setStationSettlementPriceAction } from "./actions";
import { PayoutFallbackDialog, WithdrawalDetailDialog, type FallbackPayout } from "./withdrawal-detail";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

const filters = ["pending", "approved", "rejected", "all"] as const;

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
  const station = normalizeWithdrawalStation(rawStation);
  const path = adminPath + "/withdrawals";
  const [{ records, hasMore }, stationOptions, priceStations] = await Promise.all([
    listWithdrawalRequests(status, page, station),
    listWithdrawalStations(),
    listSettlementPriceStations(),
  ]);
  const stationName = station ? stationOptions.find(option => option.id === station)?.name ?? station : null;
  const queryHref = (overrides: { status?: string; page?: number } = {}) => {
    const query = new URLSearchParams();
    query.set("status", overrides.status ?? status);
    if (station) query.set("station", station);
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
    const profiles = await Promise.all(missingPayoutMembers.map(memberId => getSettlementProfile(memberId).catch(() => null)));
    missingPayoutMembers.forEach((memberId, index) => {
      const profile = profiles[index];
      if (!profile) return;
      fallbackPayouts.set(memberId, boundPayoutDestinations(profile).map(destination => ({
        text: payoutDestinationText(destination, locale === "en", false),
        qrHref: destination.method === "alipay" || destination.method === "wechat"
          ? `${path}/qr?member=${encodeURIComponent(memberId)}&channel=${destination.method}` : null,
      })));
    });
  }

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("提现申请", "Withdrawal requests")}</h1>
            <p className={styles.muted}>{t("会员在账单页按可申请结算刀数提交，并选择已绑定的收款方式。批准后会把申请金额累计登记到该席位的已结算刀数；拒绝不会修改已结算刀数。", "Members submit requests from My Bills for the amount available to settle and choose one of their linked payout methods. Approval adds the requested amount to the seat's settled knife USD; rejection leaves settled amounts unchanged.")}</p>
          </div>
        </div>
        {result === "approved" && <p className={styles.notice} role="status">{t("已批准提现申请并登记已结算刀数。", "Withdrawal request approved and settled knife USD recorded.")}</p>}
        {result === "rejected" && <p className={styles.notice} role="status">{t("已拒绝提现申请。", "Withdrawal request rejected.")}</p>}
        {result === "invalid" && <p className={styles.error} role="alert">{t("申请无效或已被处理，请刷新后重试。", "The request is invalid or was already reviewed. Refresh and try again.")}</p>}
        {result === "failed" && <p className={styles.error} role="alert">{t("处理失败，请稍后重试。", "Could not process the request. Try again later.")}</p>}
        {params.price === "saved" && <p className={styles.notice} role="status">{t("已保存结算单价，新单价只影响分界后的新增额度。", "Settlement price saved. The new price applies only to quota above each member's boundary.")}</p>}
        {params.price === "invalid" && <p className={styles.error} role="alert">{t("结算单价无效，请填写大于 0 且最多 4 位小数的数字。", "Invalid settlement price. Enter a positive number with up to four decimal places.")}</p>}
        {params.price === "failed" && <p className={styles.error} role="alert">{t("保存结算单价失败，请稍后重试。", "Could not save the settlement price. Try again later.")}</p>}
        <section className={styles.card}>
          <div className={styles.tableHeading}>
            <h2>{t("结算单价", "Settlement price")}</h2>
            <span className={styles.countPill}>{t("人民币 / 1 USD 额度", "CNY per 1 USD quota")}</span>
          </div>
          <p className={styles.muted}>{t("调整结算单价时，会以会员当前绑定账号的总额作为分界：分界前的未结算额度仍按原单价，分界后的新增额度按新单价，历史已打款不追溯。会员提现申请会快照提交时的应结金额。", "When the settlement price changes, each member's current linked-account total is captured as a boundary: unsettled quota up to that total keeps its previous price, new quota uses the new price, and already-paid quota is never repriced. Withdrawal requests snapshot the payable amount at submission.")}</p>
          {priceStations.length === 0 ? <p className={styles.muted}>{t("暂无已领取席位的号台。", "No platforms with claimed seats yet.")}</p> : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("号台", "Platform")}</th>
                    <th>{t("当前结算单价（CNY/USD）", "Current price (CNY/USD)")}</th>
                    <th>{t("最近调整", "Last updated")}</th>
                    <th>{t("调整结算单价", "Set settlement price")}</th>
                  </tr>
                </thead>
                <tbody>
                  {priceStations.map(item => <tr key={item.id}>
                    <td data-label={t("号台", "Platform")}><bdi>{item.name}</bdi></td>
                    <td data-label={t("当前结算单价（CNY/USD）", "Current price (CNY/USD)")}>
                      {item.priceCny ? `¥${formatSettlementPrice(item.priceCny)}` : t("未设置", "Not set")}
                    </td>
                    <td data-label={t("最近调整", "Last updated")}>
                      {item.updatedAt ? <>{memberTime(item.updatedAt, locale)}{item.updatedBy ? ` · ${item.updatedBy}` : ""}</> : "—"}
                    </td>
                    <td data-label={t("调整结算单价", "Set settlement price")}>
                      <AdminActionForm action={setStationSettlementPriceAction} className={pageStyles.priceForm}>
                        <input type="hidden" name="stationId" value={item.id} />
                        <input type="hidden" name="filter" value={status} />
                        {station && <input type="hidden" name="station" value={station} />}
                        <input
                          className={`${styles.input} ${pageStyles.priceInput}`}
                          name="priceCny"
                          inputMode="decimal"
                          required
                          maxLength={20}
                          defaultValue={item.priceCny ?? ""}
                          placeholder={t("例如 7.2", "e.g. 7.2")}
                          aria-label={t(`${item.name} 的结算单价`, `Settlement price for ${item.name}`)}
                          autoComplete="off"
                          spellCheck={false}
                        />
                        <button type="submit" className={styles.smallButton}>{t("保存", "Save")}</button>
                      </AdminActionForm>
                    </td>
                  </tr>)}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className={styles.card}>
          <div className={styles.tableHeading}>
            <h2>{t("提现申请列表", "Withdrawal request list")}</h2>
            <span className={styles.countPill}>{t(`第 ${page} 页 · 每页 50 条`, `Page ${page} · 50 per page`)}</span>
          </div>
          <div className={pageStyles.filterBar}>
            <form className={pageStyles.stationForm} method="get" action={path}>
              <input type="hidden" name="status" value={status} />
              <label className={pageStyles.filterField}>
                {t("号台", "Platform")}
                <SelectDropdown
                  name="station"
                  ariaLabel={t("按号台筛选", "Filter by platform")}
                  defaultValue={station ?? ""}
                  compact
                  className={pageStyles.stationSelect}
                  options={[
                    { value: "", label: t("全部号台", "All platforms") },
                    ...stationOptions.map(option => ({ value: option.id, label: option.name || option.id })),
                  ]}
                />
              </label>
              <button className={styles.button} type="submit">{t("筛选", "Filter")}</button>
              <Link className={styles.buttonSecondary} href={`${path}?status=${status}`}>{t("清除", "Clear")}</Link>
            </form>
            <nav className={pageStyles.statusTabs} aria-label={t("按提现状态筛选", "Filter withdrawals by status")}>
              {filters.map(item => <Link key={item} href={statusHref(item)} className={status === item ? styles.button : styles.buttonSecondary}
                aria-current={status === item ? "page" : undefined}>{labels[item]}</Link>)}
            </nav>
          </div>
          {records.length === 0 ? <p className={styles.muted}>{stationName
            ? t(`号台「${stationName}」暂无符合条件的提现申请。`, `No matching withdrawal requests for ${stationName}.`)
            : t("暂无提现申请。", "No withdrawal requests.")}</p> : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("会员", "Member")}</th>
                    <th>{t("号台", "Platform")}</th>
                    <th>{t("绑定账号", "Linked account")}</th>
                    <th>{t("收款方式 / 收款信息", "Payout method / details")}</th>
                    <th>{t("申请金额（USD）", "Requested (USD)")}</th>
                    <th>{t("应结（CNY）", "Payable (CNY)")}</th>
                    <th>{t("总额 / 申请前已结算", "Total / settled before")}</th>
                    <th>{t("提交时间", "Submitted")}</th>
                    <th>{t("状态", "Status")}</th>
                    <th>{t("操作", "Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map(record => <tr key={record.id}>
                    <td data-label={t("会员", "Member")}><bdi>{record.memberName}</bdi></td>
                    <td data-label={t("号台", "Platform")}><bdi>{record.stationName}</bdi></td>
                    <td data-label={t("绑定账号", "Linked account")}><bdi>{record.accountId ?? record.accountMasked}</bdi></td>
                    <td data-label={t("收款方式 / 收款信息", "Payout method / details")}>
                      {record.payout ? <>
                        <bdi>{payoutDestinationText(record.payout, locale === "en", false)}</bdi>
                        {(record.payout.method === "alipay" || record.payout.method === "wechat") && (
                          <a className={styles.payoutLink} href={`${path}/qr?id=${encodeURIComponent(record.id)}`} target="_blank" rel="noopener noreferrer">
                            {t("查看收款码", "View QR code")}
                          </a>
                        )}
                      </> : <PayoutFallbackDialog payouts={fallbackPayouts.get(record.memberId) ?? []} />}
                    </td>
                    <td data-label={t("申请金额（USD）", "Requested (USD)")}><strong>{formatKnifeUsd(record.amountUsd)}</strong></td>
                    <td data-label={t("应结（CNY）", "Payable (CNY)")}>{record.payableCny ? formatCnyAmount(record.payableCny) : "—"}</td>
                    <td data-label={t("总额 / 申请前已结算", "Total / settled before")}>{formatKnifeUsd(record.totalUsd)} / {formatKnifeUsd(record.settledUsd)}</td>
                    <td data-label={t("提交时间", "Submitted")}><time dateTime={record.createdAt}>{memberTime(record.createdAt, locale)}</time></td>
                    <td data-label={t("状态", "Status")}>
                      <span className={`${styles.status} ${record.status === "approved" ? styles.publicationpublished : record.status === "rejected" ? styles.publicationarchived : ""}`}>
                        {statusLabel(record.status)}
                      </span>
                    </td>
                    <td data-label={t("操作", "Actions")}>
                      <div className={styles.rowActions}>
                        {record.status === "pending" && (
                          <AdminActionForm action={reviewWithdrawalAction} className={styles.rowActions}>
                            <input type="hidden" name="id" value={record.id} />
                            <input type="hidden" name="filter" value={status} />
                            {station && <input type="hidden" name="station" value={station} />}
                            <button type="submit" name="decision" value="approve" className={styles.smallButton} disabled={record.status !== "pending"}>
                              {t("批准并登记", "Approve & record")}
                            </button>
                            <button type="submit" name="decision" value="reject" className={`${styles.smallButton} ${styles.smallButtonDanger}`}>
                              {t("拒绝", "Reject")}
                            </button>
                          </AdminActionForm>
                        )}
                        <WithdrawalDetailDialog detail={{
                          id: record.id,
                          memberName: record.memberName,
                          memberId: record.memberId,
                          stationName: record.stationName,
                          accountId: record.accountId ?? record.accountMasked,
                          payoutText: record.payout ? payoutDestinationText(record.payout, locale === "en", false) : null,
                          qrHref: record.payout && (record.payout.method === "alipay" || record.payout.method === "wechat")
                            ? `${path}/qr?id=${encodeURIComponent(record.id)}` : null,
                          fallbackPayouts: fallbackPayouts.get(record.memberId) ?? [],
                          amountUsd: formatKnifeUsd(record.amountUsd),
                          payableCny: record.payableCny,
                          payableSegments: record.payableSegments,
                          totalUsd: formatKnifeUsd(record.totalUsd),
                          settledUsd: formatKnifeUsd(record.settledUsd),
                          submittedAt: memberTime(record.createdAt, locale),
                          createdAt: record.createdAt,
                          status: record.status,
                          reviewedAt: record.reviewedAt ? memberTime(record.reviewedAt, locale) : null,
                          reviewedBy: record.reviewedBy,
                        }} />
                      </div>
                    </td>
                  </tr>)}
                </tbody>
              </table>
            </div>
          )}
          <div className={styles.actions}>
            {page > 1 && <Link className={styles.buttonSecondary} href={queryHref({ page: page - 1 })}>{t("上一页", "Previous")}</Link>}
            {hasMore && <Link className={styles.buttonSecondary} href={queryHref({ page: page + 1 })}>{t("下一页", "Next")}</Link>}
          </div>
        </section>
      </div>
    </main>
  );
}

import Link from "next/link";
import { Icon, InlineIcon } from "@/components/portal-icons";
import { requireAdminPage } from "@/lib/admin-access";
import { accountPage, bindingProviderLabel, bindingProviderOf, bindingReasonText, type AdminPlatformRecord } from "@/lib/binding-types";
import { getI18n } from "@/lib/i18n-server";
import { getAdminOpenings, type Opening } from "@/lib/opening";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { adminPlatformBindings } from "@/lib/station-bindings";
import { AdminActionForm } from "../admin-action-form";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import local from "../inventory/inventory.module.css";
import { ConfirmSubmitButton } from "../stations/confirm-submit-button";
import { reviewOpeningInlineAction } from "./actions";
import { deleteBindingAction, reviewBindingAction, unbindBindingAction } from "./binding-actions";
import { BindingReview } from "./binding-review";
import bindingStyles from "./binding-review.module.css";

export const metadata = { robots: { index: false, follow: false } };

interface OpeningsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

type ReviewPage<T> = { records: T[]; hasMore: boolean };

function pageNumber(value: string | string[] | undefined) {
  return typeof value === "string" && /^[1-9]\d{0,7}$/.test(value) ? Number(value) : 1;
}

export default async function OpeningsPage({ searchParams }: OpeningsPageProps) {
  await requireAdminPage();
  const adminPath = await getRequestAdminPath();
  const { locale, t } = await getI18n();
  const params = await searchParams;
  const path = adminPath + "/openings";
  const status = params.status === "all" || params.status === "approved" || params.status === "rejected" ? params.status : "pending";
  const page = pageNumber(params.page);
  const bindingPage = pageNumber(params.bindingPage);
  const [{ records, hasMore }, bindings]: [ReviewPage<Opening>, ReviewPage<AdminPlatformRecord>] = await Promise.all([
    getAdminOpenings(page, status),
    adminPlatformBindings(bindingPage, status),
  ]);
  const labels: Record<Opening["status"] | "all", string> = {
    pending: t("待审核", "Pending"), approved: t("已批准", "Approved"),
    rejected: t("已拒绝", "Rejected"), all: t("全部", "All"),
  };
  const badges = { pending: "", approved: styles.publicationpublished, rejected: styles.publicationarchived } as const;
  const dateFormat = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const columns = {
    member: t("会员", "Member"), station: t("号台", "Platform"),
    account: t("平台账号", "Platform account"), submitted: t("申请时间", "Submitted"),
    status: t("状态 / 审核时间", "Status / Reviewed"), actions: t("操作", "Actions"),
  };

  function timestamp(value: string | null) {
    return value ? <time dateTime={value}>{dateFormat.format(new Date(value))}</time> : "—";
  }

  function filters(section: "openings" | "bindings") {
    const isBinding = section === "bindings";
    return (
      <nav className={styles.actions} aria-label={isBinding ? t("按绑定状态筛选", "Filter bindings by status") : t("按申请状态筛选", "Filter requests by status")}>
        {Object.entries(labels).map(([key, label]) => (
          <Link key={key} href={`${path}?status=${key}${isBinding ? "#bindings" : ""}`} className={status === key ? styles.button : styles.buttonSecondary}
            aria-current={status === key ? "page" : undefined}>{label}</Link>
        ))}
        {!isBinding && <a href="#bindings" className={`${styles.buttonSecondary} ${bindingStyles.jump}`}>
          {t("已有账号绑定", "Existing account bindings")} <Icon name="chevronDown" size={14} />
        </a>}
      </nav>
    );
  }

  function pagination(section: "openings" | "bindings") {
    const isBinding = section === "bindings";
    const current = isBinding ? bindingPage : page;
    const more = isBinding ? bindings.hasMore : hasMore;
    if (current === 1 && !more) return null;
    const href = (next: number) => `${path}?status=${status}&page=${isBinding ? page : next}&bindingPage=${isBinding ? next : bindingPage}${isBinding ? "#bindings" : ""}`;
    return (
      <nav className={styles.actions} aria-label={isBinding ? t("绑定记录分页", "Binding pagination") : t("申请记录分页", "Request pagination")}>
        {current > 1 && <Link className={styles.buttonSecondary} href={href(current - 1)}>{t("上一页", "Previous")}</Link>}
        {more && <Link className={styles.buttonSecondary} href={href(current + 1)}>{t("下一页", "Next")}</Link>}
      </nav>
    );
  }

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("开户申请", "Opening requests")}</h1>
            <p className={styles.muted}>{t(
              "提交开户申请不预留席位。批准开户时为会员分配一个本站席位，拒绝后可重新申请。",
              "Opening requests do not reserve seats. Approving a new account assigns one site seat. Members can reapply after rejection.",
            )}</p>
          </div>
          <Link className={styles.buttonSecondary} href={`${adminPath}/inventory`}>{t("席位库存", "Seat inventory")}</Link>
        </div>
        {params.result === "approved" && <p className={styles.notice} role="status">{t("已批准并分配席位。", "Request approved and seat assigned.")}</p>}
        {params.result === "rejected" && <p className={styles.notice} role="status">{t("已拒绝申请。", "Request rejected.")}</p>}
        {params.result === "invalid" && <p className={styles.error} role="alert">{t(
          "无法审核，请核对申请状态、会员资格及号台库存。", "Cannot review this request. Check its status, member eligibility and platform inventory.",
        )}</p>}
        {params.result === "failed" && <p className={styles.error} role="alert">{t("审核失败，请稍后重试。", "Review failed. Please try again later.")}</p>}
        {params.binding === "approved" && <p className={styles.notice} role="status">{t(
          "已批准绑定，未消耗席位库存。请在用量计量页确认授权数据源。",
          "Binding approved without using a seat. Confirm the authorized data source on the usage metering page.",
        )}</p>}
        {params.binding === "rejected" && <p className={styles.notice} role="status">{t("已拒绝绑定申请。", "Binding request rejected.")}</p>}
        {params.binding === "invalid" && <p className={styles.error} role="alert">{t(
          "无法处理绑定操作。请检查申请状态；批准前请确认已核实平台账号及归属，拒绝时请选择原因。",
          "Cannot process this binding action. Check the request status. Confirm the platform account and its ownership before approval, or select a reason for rejection.",
        )}</p>}
        {params.binding === "failed" && <p className={styles.error} role="alert">{t("绑定操作失败，请稍后重试。", "Binding action failed. Please try again later.")}</p>}
        {params.binding === "unbound" && <p className={styles.notice} role="status">{t(
          "已解绑账号绑定并清理关联凭据与快照；自动创建的 LINK- 席位已释放，普通领取的席位不受影响。会员可重新绑定。",
          "Binding unbound and related credentials and snapshots cleared. The auto-created LINK- seat was released; normally claimed seats are unaffected. The member can bind again.",
        )}</p>}
        {params.binding === "deleted" && <p className={styles.notice} role="status">{t(
          "已永久删除该绑定记录及关联凭据与快照。",
          "The binding record and related credentials and snapshots were permanently deleted.",
        )}</p>}
        <section className={styles.card}>
          <div className={styles.tableHeading}>
            <div>
              <h2>{t("申请记录", "Request history")}</h2>
              <p className={styles.muted}>{t("按申请时间倒序，每页 50 条，时间均为北京时间。", "Newest first, 50 per page. All times are in Beijing time.")}</p>
            </div>
            <span className={styles.countPill}>{t(`第 ${page} 页`, `Page ${page}`)}</span>
          </div>
          {filters("openings")}
          {records.length === 0 ? <p className={styles.muted}>{t("本页暂无申请。", "No requests on this page.")}</p> : (
            <div className={styles.tableWrap}>
              <table className={`${styles.table} ${local.history}`} aria-label={t("开户申请记录", "Opening requests")}>
                <thead>
                  <tr>
                    <th>{t("申请时间", "Submitted")}</th><th>{t("号台", "Platform")}</th><th>{t("会员 ID", "Member ID")}</th>
                    <th>{t("状态", "Status")}</th><th>{t("审核时间", "Reviewed")}</th><th>{t("操作", "Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((record) => (
                    <tr key={record.id}>
                      <td>{timestamp(record.createdAt)}</td>
                      <td>{record.stationName}</td>
                      <td>{record.memberId}</td>
                      <td><span className={`${styles.status} ${badges[record.status]}`}>{labels[record.status]}</span></td>
                      <td>{timestamp(record.reviewedAt)}</td>
                      <td>{record.status === "pending" ? (
                        <div className={styles.rowActions}>
                          {(["approve", "reject"] as const).map(decision => (
                            <AdminActionForm action={reviewOpeningInlineAction} key={decision}>
                              <input type="hidden" name="id" value={record.id} />
                              <input type="hidden" name="page" value={page} />
                              <input type="hidden" name="status" value={status} />
                              <input type="hidden" name="decision" value={decision} />
                              <button type="submit" className={decision === "approve" ? styles.smallButton : `${styles.smallButton} ${styles.smallButtonDanger}`}>
                                {decision === "approve" ? t("批准", "Approve") : t("拒绝", "Reject")}
                              </button>
                            </AdminActionForm>
                          ))}
                        </div>
                      ) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {pagination("openings")}
        </section>
        <section id="bindings" className={`${styles.card} ${bindingStyles.section}`} aria-labelledby="bindings-title">
          <div className={`${styles.tableHeading} ${bindingStyles.heading}`}>
            <h2 id="bindings-title">{t("已有账号绑定", "Existing account bindings")}</h2>
            <span className={styles.countPill}>{t(`第 ${bindingPage} 页 · 每页 50 条`, `Page ${bindingPage} · 50 per page`)}</span>
          </div>
          <p className={styles.muted}>
            <a className={bindingStyles.external} href={accountPage} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
              {t("APIHub 用户列表", "APIHub users")} <InlineIcon name="upRight" />
            </a>
            {t("：请核对 APIHub 账号，确认该账号属于申请会员。",
              ": Verify the APIHub account and confirm that it belongs to the member who applied.")}
          </p>
          <p className={styles.muted}>{t(
            "列表展示 APIHub、119 平台绑定以及量序云会员查询快照。量序云仅保存脱敏查询摘要，没有审核状态，标注为「查询快照」并始终显示。",
            "The list shows APIHub and 119 platform bindings plus masked Liangxu member query snapshots. Liangxu snapshots have no review status; they are labeled \"Query snapshot\" and always shown.",
          )}</p>
          <p className={styles.muted}>{t(
            "批准绑定不消耗席位库存。批准后请在用量计量页确认授权数据源。解绑或删除会清理关联的加密凭据、拒绝原因与同步快照，并释放由绑定自动创建的 LINK- 席位；普通领取的席位不受影响。",
            "Approval does not use a seat. After approval, confirm the authorized data source on the usage metering page. Unbinding or deleting clears related encrypted credentials, rejection reasons and sync snapshots, and releases LINK- seats created automatically by the binding; normally claimed seats are unaffected.",
          )}</p>
          {filters("bindings")}
          {bindings.records.length === 0 ? <p className={styles.muted}>{t("本页暂无绑定记录。", "No binding records on this page.")}</p> : (
            <table className={`${styles.table} ${bindingStyles.history}`} aria-labelledby="bindings-title">
              <thead>
                <tr>{Object.entries(columns).map(([key, label]) => <th scope="col" key={key}>{label}</th>)}</tr>
              </thead>
              <tbody>
                {bindings.records.map((record) => {
                  const isSnapshot = record.kind === "bykey_snapshot";
                  const providerLabel = bindingProviderLabel(bindingProviderOf(record), locale === "en");
                  const sharedInputs = (
                    <>
                      <input type="hidden" name="id" value={record.id} />
                      <input type="hidden" name="status" value={status} />
                      <input type="hidden" name="page" value={page} />
                      <input type="hidden" name="bindingPage" value={bindingPage} />
                    </>
                  );
                  return (
                    <tr key={`${record.kind}-${record.id}`}>
                      <td data-label={columns.member}><bdi>{record.memberName}</bdi><small>{record.memberId}</small></td>
                      <td data-label={columns.station}>
                        <bdi>{isSnapshot ? providerLabel : record.stationName}</bdi>
                        {!isSnapshot && <small>{record.stationId}</small>}
                      </td>
                      <td data-label={columns.account}>
                        <bdi>{record.accountId}</bdi>
                        <small>{providerLabel}{isSnapshot ? ` · ${t("仅脱敏快照", "Masked snapshot only")}` : ""}</small>
                        {!isSnapshot && record.masked !== record.accountId && <small>{record.masked}</small>}
                      </td>
                      <td data-label={columns.submitted}>{timestamp(record.createdAt)}</td>
                      <td data-label={columns.status}>
                        <span className={`${styles.status} ${isSnapshot ? styles.publicationdraft : badges[record.status]}`}>
                          {isSnapshot ? t("查询快照", "Query snapshot") : labels[record.status]}
                        </span>
                        {record.reviewedAt && <small>{timestamp(record.reviewedAt)}</small>}
                        {!isSnapshot && record.status === "rejected" && <small>
                          {t("拒绝原因：", "Rejection reason: ")}{bindingReasonText(record.rejectionReason, locale === "en") || t("未记录", "Not recorded")}
                        </small>}
                        {isSnapshot && <small>{t("量序云会员查询的脱敏摘要", "Masked summary from the member's Liangxu query")}</small>}
                      </td>
                      <td data-label={columns.actions}>
                        <div className={styles.rowActions}>
                          {record.kind === "binding" && record.status === "pending" && (
                            <AdminActionForm action={reviewBindingAction} scrollOnRedirect>
                              {sharedInputs}
                              <BindingReview accountId={record.accountId} />
                            </AdminActionForm>
                          )}
                          {record.kind === "binding" && (record.status === "pending" || record.status === "approved") && (
                            <AdminActionForm action={unbindBindingAction} scrollOnRedirect>
                              {sharedInputs}
                              <ConfirmSubmitButton className={styles.smallButton} confirmMessage={t(
                                "解绑后将删除该绑定的加密账号密码、同步快照和拒绝记录，并释放绑定自动创建的 LINK- 席位（普通领取的席位不受影响），会员可重新绑定。",
                                "Unbinding deletes this binding's encrypted account password, sync snapshots and rejection records, and releases the LINK- seat created automatically by the binding (normally claimed seats are unaffected). The member can bind again.",
                              )}>{t("解绑", "Unbind")}</ConfirmSubmitButton>
                            </AdminActionForm>
                          )}
                          <AdminActionForm action={deleteBindingAction} scrollOnRedirect>
                            {sharedInputs}
                            <input type="hidden" name="kind" value={isSnapshot ? "bykey_snapshot" : "binding"} />
                            <ConfirmSubmitButton className={`${styles.smallButton} ${styles.smallButtonDanger}`} confirmMessage={isSnapshot
                              ? t("永久删除该会员的量序云脱敏查询快照，且无法恢复。", "Permanently delete this member's masked Liangxu query snapshot. This cannot be undone.")
                              : t("永久删除该绑定/申请记录及关联的加密凭据、拒绝原因和同步快照（绑定自动创建的 LINK- 席位也会释放），且无法恢复。", "Permanently delete this binding/request record and its encrypted credentials, rejection reasons and sync snapshots (LINK- seats created automatically by the binding are released too). This cannot be undone.")}>
                              {t("删除", "Delete")}
                            </ConfirmSubmitButton>
                          </AdminActionForm>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {pagination("bindings")}
        </section>
      </div>
    </main>
  );
}

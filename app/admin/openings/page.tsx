import Link from "next/link";
import { requireAdminPage } from "@/lib/admin-access";
import { bindingProviderLabel, bindingProviderOf, bindingReasonText, type AdminPlatformRecord } from "@/lib/binding-types";
import { getI18n } from "@/lib/i18n-server";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { adminPlatformBindings } from "@/lib/station-bindings";
import { AdminActionForm } from "../admin-action-form";
import { FeedbackNotice } from "@/components/feedback-popup";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import local from "../inventory/inventory.module.css";
import { ConfirmSubmitButton } from "../stations/confirm-submit-button";
import { deleteBindingAction, reviewBindingAction, unbindBindingAction } from "./binding-actions";
import { BindingReview } from "./binding-review";
import bindingStyles from "./binding-review.module.css";

export const metadata = { robots: { index: false, follow: false } };

interface OpeningsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

type ReviewPage<T> = { records: T[]; hasMore: boolean; total: number; totalPages: number };

function pageNumber(value: string | string[] | undefined) {
  return typeof value === "string" && /^[1-9]\d{0,7}$/.test(value) ? Number(value) : 1;
}

export default async function OpeningsPage({ searchParams }: OpeningsPageProps) {
  await requireAdminPage();
  const adminPath = await getRequestAdminPath();
  const { locale, t } = await getI18n();
  const params = await searchParams;
  const path = adminPath + "/openings";
  const status = params.status === "pending" || params.status === "approved" || params.status === "rejected" ? params.status : "all";
  const bindingPage = pageNumber(params.bindingPage);
  const bindings: ReviewPage<AdminPlatformRecord> = await adminPlatformBindings(bindingPage, status);
  const labels: Record<"pending" | "approved" | "rejected" | "all", string> = {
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

  function filters() {
    return (
      <nav className={styles.actions} aria-label={t("按绑定状态筛选", "Filter bindings by status")}>
        {Object.entries(labels).map(([key, label]) => (
          <Link key={key} href={`${path}?status=${key}#bindings`} className={status === key ? styles.button : styles.buttonSecondary}
            aria-current={status === key ? "page" : undefined}>{label}</Link>
        ))}
      </nav>
    );
  }

  function pageNumbers() {
    const pages = bindings.totalPages;
    const current = Math.min(bindingPage, pages);
    const numbers = new Set<number>([1, pages]);
    for (let page = current - 1; page <= current + 1; page += 1) {
      if (page >= 1 && page <= pages) numbers.add(page);
    }
    const sorted = [...numbers].sort((a, b) => a - b);
    const items: Array<number | "gap"> = [];
    for (const page of sorted) {
      const previous = items[items.length - 1];
      if (typeof previous === "number" && page - previous > 1) items.push("gap");
      items.push(page);
    }
    return items;
  }

  function pagination() {
    if (bindings.totalPages <= 1) return null;
    const href = (next: number) => `${path}?status=${status}${next > 1 ? `&bindingPage=${next}` : ""}#bindings`;
    const current = Math.min(bindingPage, bindings.totalPages);
    return (
      <nav className={bindingStyles.pagination} aria-label={t("绑定记录分页", "Binding pagination")}>
          {current > 1
            ? <Link className={styles.smallButton} href={href(current - 1)} rel="prev">{t("上一页", "Previous")}</Link>
            : <span className={`${styles.smallButton} ${bindingStyles.pageDisabled}`} aria-disabled="true">{t("上一页", "Previous")}</span>}
          {pageNumbers().map((item, index) => item === "gap"
            ? <span key={`gap-${index}`} className={bindingStyles.pageGap} aria-hidden="true">…</span>
            : <Link key={item} href={href(item)} className={item === current ? styles.smallButton : styles.buttonSecondary}
              aria-current={item === current ? "page" : undefined}>{item}</Link>)}
          {current < bindings.totalPages
            ? <Link className={styles.smallButton} href={href(current + 1)} rel="next">{t("下一页", "Next")}</Link>
            : <span className={`${styles.smallButton} ${bindingStyles.pageDisabled}`} aria-disabled="true">{t("下一页", "Next")}</span>}
          <span className={bindingStyles.pageStatus}>{t(`第 ${current} / ${bindings.totalPages} 页`, `Page ${current} of ${bindings.totalPages}`)}</span>
      </nav>
    );
  }

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("账号绑定", "Account bindings")}</h1>
            <p className={styles.muted}>{t(
              "审核会员提交的平台账号绑定申请；批准绑定不消耗账号库存。",
              "Review platform account binding requests. Approving a binding does not use a seat.",
            )}</p>
          </div>
          <Link className={styles.buttonSecondary} href={`${adminPath}/inventory`}>{t("账号库存", "Seat inventory")}</Link>
        </div>
        {params.binding === "approved" && <FeedbackNotice tone="success" message={t(
          "已批准绑定，未消耗账号库存。请在用量计量页确认授权数据源。",
          "Binding approved without using a seat. Confirm the authorized data source on the usage metering page.",
        )} clearParams={["binding"]} triggerKey={Date.now()} />}
        {params.binding === "rejected" && <FeedbackNotice tone="success" message={t("已拒绝绑定申请。", "Binding request rejected.")} clearParams={["binding"]} triggerKey={Date.now()} />}
        {params.binding === "invalid" && <FeedbackNotice tone="error" message={t(
          "无法处理绑定操作。请检查申请状态；批准前请确认已核实平台账号及归属，拒绝时请选择原因。",
          "Cannot process this binding action. Check the request status. Confirm the platform account and its ownership before approval, or select a reason for rejection.",
        )} clearParams={["binding"]} triggerKey={Date.now()} />}
        {params.binding === "failed" && <FeedbackNotice tone="error" message={t("绑定操作失败，请稍后重试。", "Binding action failed. Please try again later.")} clearParams={["binding"]} triggerKey={Date.now()} />}
        {params.binding === "unbound" && <FeedbackNotice tone="success" message={t(
          "已解绑账号绑定并清理关联凭据与快照；自动创建的 LINK- 账号已释放，普通领取的账号不受影响。会员可重新绑定。",
          "Binding unbound and related credentials and snapshots cleared. The auto-created LINK- seat was released; normally claimed seats are unaffected. The member can bind again.",
        )} clearParams={["binding"]} triggerKey={Date.now()} />}
        {params.binding === "deleted" && <FeedbackNotice tone="success" message={t(
          "已永久删除该绑定记录及关联凭据与快照。",
          "The binding record and related credentials and snapshots were permanently deleted.",
        )} clearParams={["binding"]} triggerKey={Date.now()} />}
        <section id="bindings" className={`${styles.card} ${bindingStyles.section}`} aria-labelledby="bindings-title">
          <div className={`${styles.tableHeading} ${bindingStyles.heading}`}>
            <h2 id="bindings-title">{t("绑定记录", "Binding records")}</h2>
            <span className={styles.countPill}>{t(`第 ${Math.min(bindingPage, bindings.totalPages)} / ${bindings.totalPages} 页 · 每页 20 条 · 共 ${bindings.total} 条`, `Page ${Math.min(bindingPage, bindings.totalPages)} of ${bindings.totalPages} · 20 per page · ${bindings.total} total`)}</span>
          </div>
          <p className={styles.muted}>{t(
            "列表展示 APIHub、119 平台绑定以及量序云会员查询快照。量序云仅保存脱敏查询摘要，没有审核状态，标注为「查询快照」并始终显示。",
            "The list shows APIHub and 119 platform bindings plus masked Liangxu member query snapshots. Liangxu snapshots have no review status; they are labeled \"Query snapshot\" and always shown.",
          )}</p>
          <p className={styles.muted}>{t(
            "批准绑定不消耗账号库存。批准后请在用量计量页确认授权数据源。解绑或删除会清理关联的加密凭据、拒绝原因与同步快照，并释放由绑定自动创建的 LINK- 账号；普通领取的账号不受影响。",
            "Approval does not use a seat. After approval, confirm the authorized data source on the usage metering page. Unbinding or deleting clears related encrypted credentials, rejection reasons and sync snapshots, and releases LINK- seats created automatically by the binding; normally claimed seats are unaffected.",
          )}</p>
          {filters()}
          {bindings.records.length === 0 ? <p className={styles.muted}>{t("本页暂无绑定记录。", "No binding records on this page.")}</p> : (
            <table className={`${styles.table} ${bindingStyles.history}`} aria-labelledby="bindings-title">
              <thead>
                <tr>{Object.entries(columns).map(([key, label]) => <th scope="col" key={key}>{label}</th>)}</tr>
              </thead>
              <tbody>
                {bindings.records.map((record) => {
                  const isSnapshot = record.kind === "bykey_snapshot";
                  const provider = bindingProviderOf(record);
                  const providerLabel = bindingProviderLabel(provider, locale === "en");
                  const sharedInputs = (
                    <>
                      <input type="hidden" name="id" value={record.id} />
                      <input type="hidden" name="status" value={status} />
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
                        {isSnapshot && <small>{providerLabel} · {t("仅脱敏快照", "Masked snapshot only")}</small>}
                        {!isSnapshot && provider !== "apihub" && <small>{providerLabel}</small>}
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
                                "解绑后将删除该绑定的加密账号密码、同步快照和拒绝记录，并释放绑定自动创建的 LINK- 账号（普通领取的账号不受影响），会员可重新绑定。",
                                "Unbinding deletes this binding's encrypted account password, sync snapshots and rejection records, and releases the LINK- seat created automatically by the binding (normally claimed seats are unaffected). The member can bind again.",
                              )}>{t("解绑", "Unbind")}</ConfirmSubmitButton>
                            </AdminActionForm>
                          )}
                          <AdminActionForm action={deleteBindingAction} scrollOnRedirect>
                            {sharedInputs}
                            <input type="hidden" name="kind" value={isSnapshot ? "bykey_snapshot" : "binding"} />
                            <ConfirmSubmitButton className={`${styles.smallButton} ${styles.smallButtonDanger}`} confirmMessage={isSnapshot
                              ? t("永久删除该会员的量序云脱敏查询快照，且无法恢复。", "Permanently delete this member's masked Liangxu query snapshot. This cannot be undone.")
                              : t("永久删除该绑定/申请记录及关联的加密凭据、拒绝原因和同步快照（绑定自动创建的 LINK- 账号也会释放），且无法恢复。", "Permanently delete this binding/request record and its encrypted credentials, rejection reasons and sync snapshots (LINK- seats created automatically by the binding are released too). This cannot be undone.")}>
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
          {pagination()}
        </section>
      </div>
    </main>
  );
}

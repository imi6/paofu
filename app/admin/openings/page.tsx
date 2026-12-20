import Link from "next/link";
import { redirect } from "next/navigation";
import { hasAdminSession } from "@/lib/auth";
import { getI18n } from "@/lib/i18n-server";
import { getAdminOpenings, type Opening } from "@/lib/opening";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { AdminActionForm } from "../admin-action-form";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import local from "../inventory/inventory.module.css";
import { reviewOpeningInlineAction } from "./actions";

export const metadata = { robots: { index: false, follow: false } };

interface OpeningsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function OpeningsPage({ searchParams }: OpeningsPageProps) {
  const adminPath = await getRequestAdminPath();
  if (!(await hasAdminSession())) redirect(adminPath + "/login");
  const { locale, t } = await getI18n();
  const params = await searchParams;
  const path = adminPath + "/openings";
  const status = params.status === "all" || params.status === "approved" || params.status === "rejected" ? params.status : "pending";
  const page = typeof params.page === "string" && /^[1-9]\d{0,7}$/.test(params.page) ? Number(params.page) : 1;
  const { records, hasMore }: { records: Opening[]; hasMore: boolean } = await getAdminOpenings(page, status);
  const labels: Record<Opening["status"] | "all", string> = {
    pending: t("待审核", "Pending"), approved: t("已批准", "Approved"),
    rejected: t("已拒绝", "Rejected"), all: t("全部", "All"),
  };
  const badges = { pending: "", approved: styles.publicationpublished, rejected: styles.publicationarchived };
  const dateFormat = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("开户申请", "Opening requests")}</h1>
            <p className={styles.muted}>{t(
              "提交申请不预留席位。批准时为申请会员分配一个本站席位，拒绝后可重新申请。",
              "Requests do not reserve seats. Approval assigns one site seat to the applicant. Members can reapply after rejection.",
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
        <section className={styles.card}>
          <div className={styles.tableHeading}>
            <div>
              <h2>{t("申请记录", "Request history")}</h2>
              <p className={styles.muted}>{t("按申请时间倒序，每页 50 条，时间均为北京时间。", "Newest first, 50 per page. All times are in Beijing time.")}</p>
            </div>
            <span className={styles.countPill}>{t(`第 ${page} 页`, `Page ${page}`)}</span>
          </div>
          <nav className={styles.actions} aria-label={t("按申请状态筛选", "Filter by status")}>
            {Object.entries(labels).map(([key, label]) => (
              <Link key={key} href={`${path}?status=${key}`} className={status === key ? styles.button : styles.buttonSecondary}
                aria-current={status === key ? "page" : undefined}>{label}</Link>
            ))}
          </nav>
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
                      <td><time dateTime={record.createdAt}>{dateFormat.format(new Date(record.createdAt))}</time></td>
                      <td>{record.stationName}</td>
                      <td>{record.memberId}</td>
                      <td><span className={`${styles.status} ${badges[record.status]}`}>{labels[record.status]}</span></td>
                      <td>{record.reviewedAt ? <time dateTime={record.reviewedAt}>{dateFormat.format(new Date(record.reviewedAt))}</time> : "—"}</td>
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
          {(page > 1 || hasMore) && (
            <nav className={styles.actions} aria-label={t("申请记录分页", "Request pagination")}>
              {page > 1 && <Link className={styles.buttonSecondary} href={`${path}?status=${status}&page=${page - 1}`}>{t("上一页", "Previous")}</Link>}
              {hasMore && <Link className={styles.buttonSecondary} href={`${path}?status=${status}&page=${page + 1}`}>{t("下一页", "Next")}</Link>}
            </nav>
          )}
        </section>
      </div>
    </main>
  );
}

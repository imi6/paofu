import Link from "next/link";
import { Icon, InlineIcon } from "@/components/portal-icons";
import { requireAdminPage } from "@/lib/admin-access";
import { accountPage, type AdminBinding } from "@/lib/binding-types";
import { getI18n } from "@/lib/i18n-server";
import { getAdminOpenings, type Opening } from "@/lib/opening";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { adminBindings } from "@/lib/station-bindings";
import { AdminActionForm } from "../admin-action-form";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import local from "../inventory/inventory.module.css";
import { reviewOpeningInlineAction } from "./actions";
import { reviewBindingAction } from "./binding-actions";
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
  const [{ records, hasMore }, bindings]: [ReviewPage<Opening>, ReviewPage<AdminBinding>] = await Promise.all([
    getAdminOpenings(page, status),
    adminBindings(bindingPage, status),
  ]);
  const labels: Record<Opening["status"] | "all", string> = {
    pending: t("待审核", "Pending"), approved: t("已批准", "Approved"),
    rejected: t("已拒绝", "Rejected"), all: t("全部", "All"),
  };
  const badges = { pending: "", approved: styles.publicationpublished, rejected: styles.publicationarchived };
  const dateFormat = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const columns = {
    member: t("会员", "Member"), station: t("号台", "Platform"),
    account: t("APIHub 账号 / 密码", "APIHub account / password"), submitted: t("申请时间", "Submitted"),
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
          "无法审核绑定。请核对申请状态，批准前须确认已核实账号、密码及归属。",
          "Cannot review this binding. Check the request status and confirm the account, password and ownership before approval.",
        )}</p>}
        {params.binding === "failed" && <p className={styles.error} role="alert">{t("绑定审核失败，请稍后重试。", "Binding review failed. Please try again later.")}</p>}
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
            {t("：账号密码经字段保险库加密保存，仅管理员审核时可查看，不自动向外站发送数据。请人工核实账号及归属。",
              ": The account and password are stored encrypted in the field vault and are visible only to administrators for review. No data is sent automatically. Verify the account and ownership manually.")}
          </p>
          <p className={styles.muted}>{t(
            "批准绑定不消耗席位库存。批准后请在用量计量页确认授权数据源。",
            "Approval does not use a seat. After approval, confirm the authorized data source on the usage metering page.",
          )}</p>
          {filters("bindings")}
          {bindings.records.length === 0 ? <p className={styles.muted}>{t("本页暂无绑定申请。", "No binding requests on this page.")}</p> : (
            <table className={`${styles.table} ${bindingStyles.history}`} aria-labelledby="bindings-title">
              <thead>
                <tr>{Object.entries(columns).map(([key, label]) => <th scope="col" key={key}>{label}</th>)}</tr>
              </thead>
              <tbody>
                {bindings.records.map((record) => (
                  <tr key={record.id}>
                    <td data-label={columns.member}><bdi>{record.memberName}</bdi><small>{record.memberId}</small></td>
                    <td data-label={columns.station}><bdi>{record.stationName}</bdi><small>{record.stationId}</small></td>
                    <td data-label={columns.account}>
                      <bdi>{record.accountId}</bdi>
                      {record.masked !== record.accountId && <small>{record.masked}</small>}
                      {record.password !== null
                        ? <details className={bindingStyles.secret}><summary>{t("查看密码", "Show password")}</summary><bdi>{record.password}</bdi></details>
                        : <small>{t("旧申请未保存密码", "No password stored for this legacy request")}</small>}
                    </td>
                    <td data-label={columns.submitted}>{timestamp(record.createdAt)}</td>
                    <td data-label={columns.status}>
                      <span className={`${styles.status} ${badges[record.status]}`}>{labels[record.status]}</span>
                      {record.reviewedAt && <small>{timestamp(record.reviewedAt)}</small>}
                    </td>
                    <td data-label={columns.actions}>{record.status === "pending" ? (
                      <AdminActionForm action={reviewBindingAction} scrollOnRedirect>
                        <input type="hidden" name="id" value={record.id} />
                        <BindingReview accountId={record.accountId} />
                      </AdminActionForm>
                    ) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {pagination("bindings")}
        </section>
      </div>
    </main>
  );
}

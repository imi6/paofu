import Link from "next/link";
import { redirect } from "next/navigation";
import { hasAdminSession } from "@/lib/auth";
import { getI18n } from "@/lib/i18n-server";
import { getAssignments } from "@/lib/inventory";
import { memberEmailViews } from "@/lib/member-email";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { SelectDropdown } from "@/components/select-dropdown";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { memberFilters, memberLabels, memberList, memberTime } from "./member-list";
import local from "./members.module.css";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;
const perPage = 50;

export default async function MembersPage({ searchParams }: { searchParams: Promise<Params> }) {
  const adminPath = await getRequestAdminPath();
  if (!(await hasAdminSession())) redirect(adminPath + "/login");
  const { locale, t } = await getI18n();
  const labels = memberLabels(locale);
  const path = adminPath + "/members";
  const params = await searchParams;
  const filters = memberFilters(first(params.q), first(params.binding), first(params.profile));
  const { rows, total } = await memberList(filters);
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(first(params.page))) || 1));
  const visible = rows.slice((page - 1) * perPage, page * perPage);
  const emails = await memberEmailViews(visible.map((member) => member.id));
  const query = new URLSearchParams(filters).toString();
  const pageUrl = (n: number) => `${path}?${query}&page=${n}`;
  const selected = visible.find((member) => member.id === first(params.seats));
  const seats = selected ? await getAssignments(selected.id) : [];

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
        {selected && (
          <section className={`${styles.card} ${local.seats}`} id="seats">
            <div className={styles.tableHeading}>
              <div>
                <h2>{t(`${selected.name} 的领取席位`, `Seats claimed by ${selected.name}`)} · {seats.length}</h2>
                <p className={styles.muted}>{t("会员编号：", "Member ID: ")}{selected.id}</p>
              </div>
              <Link className={styles.smallButton} href={pageUrl(page)}>{t("收起", "Collapse")}</Link>
            </div>
            {seats.length === 0 && <p className={styles.muted}>{t("该会员尚未领取席位。", "This member has not claimed any seats yet.")}</p>}
            {seats.map((seat) => (
              <div className={styles.changeRow} key={seat.id}>
                <time dateTime={seat.claimedAt}>{memberTime(seat.claimedAt, locale)}</time>
                <strong>{seat.stationName}</strong>
                <span>{t("席位：", "Seat: ")}<code>{seat.code}</code></span>
              </div>
            ))}
          </section>
        )}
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
                    <th>{labels.payout}</th><th>{labels.lastActive}</th><th>{t("领取席位", "Claimed seats")}</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((member) => (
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
                      <td>
                        <Link prefetch={false} className={styles.smallButton} href={`${pageUrl(page)}&seats=${encodeURIComponent(member.id)}#seats`}>{t("查看领取席位", "View claimed seats")}</Link>
                      </td>
                    </tr>
                  ))}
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

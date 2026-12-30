import { requireAdminPage } from "@/lib/admin-access";
import { getI18n } from "@/lib/i18n-server";
import {
  listPartnerApplications,
  partnerContactMethodLabel,
  partnerTrackLabel,
} from "@/lib/partner-applications";
import { AdminNavigation } from "../nav";
import { memberTime } from "../members/member-list";
import styles from "../admin.module.css";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function PartnersPage() {
  await requireAdminPage();
  const [{ locale, t }, applications] = await Promise.all([getI18n(), listPartnerApplications()]);
  const english = locale === "en";
  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("合作工单", "Partner tickets")}</h1>
            <p className={styles.muted}>{t(
              "来自合作页「台子入驻与批量开户」表单的提交记录，按提交时间倒序展示最近 200 条。",
              "Submissions from the platform onboarding form on the partner page, showing the latest 200 by submission time.",
            )}</p>
          </div>
        </div>
        <section className={styles.card}>
          <h2>{t("工单列表", "Ticket list")}</h2>
          {applications.length === 0 ? (
            <p className={styles.muted}>{t("暂无合作工单。", "No partner tickets yet.")}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("提交时间", "Submitted")}</th>
                    <th>{t("称呼或团队名", "Name or team")}</th>
                    <th>{t("联系方式", "Contact")}</th>
                    <th>{t("主营赛道", "Tracks")}</th>
                    <th>{t("台子信息", "Details")}</th>
                  </tr>
                </thead>
                <tbody>
                  {applications.map(item => (
                    <tr key={item.id}>
                      <td data-label={t("提交时间", "Submitted")}>{memberTime(item.createdAt, locale)}</td>
                      <td data-label={t("称呼或团队名", "Name or team")}><bdi>{item.teamName}</bdi></td>
                      <td data-label={t("联系方式", "Contact")}>
                        <div>{partnerContactMethodLabel(item.contactMethod, english)}</div>
                        <div><bdi>{item.contactAccount}</bdi></div>
                      </td>
                      <td data-label={t("主营赛道", "Tracks")}>
                        {item.tracks.map(track => partnerTrackLabel(track, english)).join(" / ") || "—"}
                      </td>
                      <td data-label={t("台子信息", "Details")}>
                        <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{item.details}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

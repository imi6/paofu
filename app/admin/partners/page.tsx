import { requireAdminPage } from "@/lib/admin-access";
import { getI18n } from "@/lib/i18n-server";
import {
  listPartnerApplications,
  partnerContactMethodLabel,
  partnerTrackLabel,
} from "@/lib/partner-applications";
import { AdminNavigation } from "../nav";
import { AdminActionForm } from "../admin-action-form";
import { ConfirmSubmitButton } from "../stations/confirm-submit-button";
import { memberTime } from "../members/member-list";
import styles from "../admin.module.css";
import { deletePartnerApplicationsAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function PartnersPage({
  searchParams,
}: {
  searchParams: Promise<{ deleted?: string; count?: string }>;
}) {
  await requireAdminPage();
  const [{ locale, t }, applications, query] = await Promise.all([
    getI18n(),
    listPartnerApplications(),
    searchParams,
  ]);
  const english = locale === "en";
  const deletedCount = /^\d+$/.test(query.count ?? "") ? Number(query.count) : null;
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
          {applications.length > 0 && (
            <AdminActionForm action={deletePartnerApplicationsAction}>
              <input type="hidden" name="mode" value="test" />
              <ConfirmSubmitButton
                className={styles.buttonDanger}
                confirmMessage={t(
                  "确认清理所有测试/探测工单？将删除称呼为 SEC-TEST-*、ArtexProbe-* 或字段含 < 的记录。",
                  "Delete all test/probe tickets? This removes rows named SEC-TEST-*, ArtexProbe-* or containing <.",
                )}
              >
                {t("清理测试工单", "Clean test tickets")}
              </ConfirmSubmitButton>
            </AdminActionForm>
          )}
        </div>
        {query.deleted === "ok" && (
          <p className={styles.muted} role="status">
            {t(`已删除 ${deletedCount ?? 0} 条合作工单。`, `Deleted ${deletedCount ?? 0} partner ticket(s).`)}
          </p>
        )}
        {query.deleted === "failed" && (
          <p className={styles.muted} role="alert">{t("删除失败，请稍后重试。", "Delete failed. Try again.")}</p>
        )}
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
                    <th>{t("操作", "Actions")}</th>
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
                      <td data-label={t("操作", "Actions")}>
                        <AdminActionForm action={deletePartnerApplicationsAction}>
                          <input type="hidden" name="ids" value={item.id} />
                          <ConfirmSubmitButton
                            className={styles.buttonDanger}
                            confirmMessage={t("确认删除这条合作工单？", "Delete this partner ticket?")}
                          >
                            {t("删除", "Delete")}
                          </ConfirmSubmitButton>
                        </AdminActionForm>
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

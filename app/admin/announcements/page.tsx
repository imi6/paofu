import { requireAdminPage } from "@/lib/admin-access";
import { getSiteAnnouncements } from "@/lib/db";
import { getI18n } from "@/lib/i18n-server";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { HomepageNotice } from "./homepage-notice";
import { StationNotices } from "./station-notices";

export const metadata = { robots: { index: false, follow: false } };

type Props = { searchParams: Promise<{ station?: string; saved?: string }> };

export default async function AnnouncementsPage({ searchParams }: Props) {
  await requireAdminPage();
  const [{ t }, announcements, params] = await Promise.all([getI18n(), getSiteAnnouncements(), searchParams]);
  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("公告管理", "Announcements")}</h1>
            <p className={styles.muted}>{t("首页公告支持多条并逐条保存展示，号台公告自发布起展示 24 小时。", "Homepage announcements can be saved and shown one by one. Platform notices are shown for 24 hours after publication.")}</p>
          </div>
          <a className={styles.buttonSecondary} href="#notices">{t("号台公告", "Platform notices")}</a>
        </div>
        <HomepageNotice announcements={announcements} />
        <StationNotices stationId={typeof params.station === "string" ? params.station : undefined}
          saved={typeof params.saved === "string" ? params.saved : undefined} />
      </div>
    </main>
  );
}

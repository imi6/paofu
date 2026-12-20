import { requireAdminPage } from "@/lib/admin-access";
import { getSiteSettings } from "@/lib/db";
import { getI18n } from "@/lib/i18n-server";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { HomepageNotice } from "./homepage-notice";
import { StationNotices } from "./station-notices";

export const metadata = { robots: { index: false, follow: false } };

type Props = { searchParams: Promise<{ station?: string; saved?: string }> };

export default async function AnnouncementsPage({ searchParams }: Props) {
  await requireAdminPage();
  const [{ t }, settings, params] = await Promise.all([getI18n(), getSiteSettings(), searchParams]);
  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("公告管理", "Announcements")}</h1>
            <p className={styles.muted}>{t("首页公告持续展示，号台公告自发布起展示 24 小时。", "Homepage announcements stay visible. Platform notices are shown for 24 hours after publication.")}</p>
          </div>
          <a className={styles.buttonSecondary} href="#notices">{t("号台公告", "Platform notices")}</a>
        </div>
        <HomepageNotice text={settings.announcement} updatedAt={settings.updatedAt} />
        <StationNotices stationId={typeof params.station === "string" ? params.station : undefined}
          saved={typeof params.saved === "string" ? params.saved : undefined} />
      </div>
    </main>
  );
}

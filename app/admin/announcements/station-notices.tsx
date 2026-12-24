import { getAdminStations } from "@/lib/db";
import { getI18n } from "@/lib/i18n-server";
import { getAdminNotices } from "@/lib/market-admin";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { FeedbackNotice } from "@/components/feedback-popup";
import styles from "../admin.module.css";
import { NoticeForm, StationPicker, WithdrawForm } from "../market/market-forms";
import market from "../market/market.module.css";

export async function StationNotices({ stationId, saved }: { stationId?: string; saved?: string }) {
  const [adminPath, { locale, t }, stations] = await Promise.all([
    getRequestAdminPath(), getI18n(), getAdminStations(),
  ]);
  const station = stationId ? stations.find((item) => item.id === stationId)
    : stations.find((item) => item.publicationStatus === "published") ?? stations[0];
  const notices = station ? await getAdminNotices(station.id) : [];
  const unnamed = t("未命名号台", "Unnamed platform");

  return (
    <section className={`${styles.card} ${market.shell}`} id="notices">
      <h2>{t("号台公告", "Platform announcements")}{station && ` · ${station.name || unnamed}`}</h2>
      <StationPicker
        id="notice-station"
        action={`${adminPath}/announcements#notices`}
        stationId={station?.id}
        stations={stations.map(({ id, name, publicationStatus }) => ({ id, name, publicationStatus }))}
      />
      {stationId && !station && <FeedbackNotice tone="error" message={t("找不到此号台，请重新选择。", "Platform not found. Select another platform.")} clearParams={["station"]} triggerKey={Date.now()} />}
      {station && (
        <>
          <p className={styles.muted}>{t("仅展示最近24小时内发布的公告。未来时间可定时发布，撤回后立即停止展示。", "Announcements appear for 24 hours after publication. Choose a future time to schedule one, or withdraw it to hide it immediately.")}</p>
          {station.publicationStatus !== "published" && (
            <p className={styles.muted}>{t("该号台未上线，公告暂不公开。上线后仅显示仍在有效期内的公告。", "Announcements are hidden until the platform is published. Only active announcements will appear then.")}</p>
          )}
          {saved === "publish" && <FeedbackNotice tone="success" message={t("公告已保存，将按发布时间展示。", "Announcement saved. It will appear at the selected time.")} clearParams={["saved"]} triggerKey={Date.now()} />}
          {saved === "withdraw" && <FeedbackNotice tone="success" message={t("公告已撤回。", "Announcement withdrawn.")} clearParams={["saved"]} triggerKey={Date.now()} />}
          <div className={`${styles.grid} ${market.notices}`}>
            <NoticeForm key={station.id} stationId={station.id} />
            <div>
              <h3>{t("公告记录 · 北京时间", "Announcement history · Beijing time")}</h3>
              {!notices.length && <p className={styles.muted}>{t("暂无公告。", "No announcements yet.")}</p>}
              <div className={market.history}>
                {notices.map((item) => (
                  <article key={item.id}>
                    <strong>{item.title}</strong>
                    <p className={styles.muted}>
                      <time dateTime={item.publishedAt}>
                        {new Date(item.publishedAt).toLocaleString(locale, { timeZone: "Asia/Shanghai", hour12: false })}
                      </time>
                      {" · "}{item.withdrawnAt ? t("已撤回", "Withdrawn")
                        : item.expired ? t("已过期", "Expired")
                        : item.scheduled ? t("待发布", "Scheduled")
                        : station.publicationStatus === "published" ? t("展示中", "Visible") : t("号台未上线", "Platform not published")}
                    </p>
                    <p className={market.body}>{item.body}</p>
                    {!item.expired && <WithdrawForm stationId={station.id} noticeId={item.id} withdrawn={!!item.withdrawnAt} />}
                  </article>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

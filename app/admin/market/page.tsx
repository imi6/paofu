import { redirect } from "next/navigation";
import { getI18n } from "@/lib/i18n-server";
import { hasAdminSession } from "../../../lib/auth";
import { getAdminStations } from "../../../lib/db";
import { getAdminDirectory, getAdminNotices, readRate } from "../../../lib/market-admin";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import { SelectDropdown } from "@/components/select-dropdown";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { ModelForm, NoticeForm, RateForm, WithdrawForm } from "./market-forms";
import market from "./market.module.css";

export const metadata = { robots: { index: false, follow: false } };

interface MarketPageProps {
  searchParams: Promise<{ station?: string; saved?: string }>;
}

export default async function MarketPage({ searchParams }: MarketPageProps) {
  const adminPath = await getRequestAdminPath();
  if (!(await hasAdminSession())) redirect(adminPath + "/login");
  const { locale, t } = await getI18n();
  const params = await searchParams;
  const stations = await getAdminStations();
  const station = params.station ? stations.find((item) => item.id === params.station)
    : stations.find((item) => item.publicationStatus === "published") ?? stations[0];
  const [notices, directory, rate] = await Promise.all([
    station ? getAdminNotices(station.id) : [],
    station ? getAdminDirectory(station.id) : null,
    readRate(),
  ]);
  const statusLabels = {
    draft: t("草稿", "Draft"),
    published: t("已上线", "Published"),
    archived: t("已归档", "Archived"),
  };
  const unnamed = t("未命名号台", "Unnamed platform");
  const modelsLabel = t("模型目录", "Model directory");
  const rateLabel = t("参考汇率", "Reference exchange rate");

  return (
    <main className={styles.page}>
      <div className={`${styles.shell} ${market.shell}`}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("行情管理", "Market management")}</h1>
            <p className={styles.muted}>{t("手动维护号台公告、模型目录和全站参考汇率。这里的操作不会更改报价。", "Manage platform announcements, model directories and the sitewide reference exchange rate. Changes here do not affect quotes.")}</p>
          </div>
          <div className={styles.actions}>
            {station && <a href="#models" className={styles.buttonSecondary}>{modelsLabel}</a>}
            <a href="#rate" className={styles.buttonSecondary}>{rateLabel}</a>
          </div>
        </div>

        <section className={styles.card}>
          {stations.length ? (
            <form method="get" action={adminPath + "/market"} className={market.inline}>
              <div className={styles.field}>
                <label htmlFor="market-station">{t("选择要维护的号台", "Select a platform to manage")}</label>
                <SelectDropdown
                  id="market-station"
                  name="station"
                  ariaLabel={t("选择要维护的号台", "Select a platform to manage")}
                  defaultValue={station?.id ?? ""}
                  required
                  options={[
                    ...(!station ? [{ value: "", label: t("请选择号台", "Select a platform") }] : []),
                    ...stations.map((item) => ({
                      value: item.id,
                      label: `${item.name || unnamed} · ${statusLabels[item.publicationStatus]}`,
                    })),
                  ]}
                />
              </div>
              <button type="submit" className={styles.buttonSecondary}>{t("切换号台", "Switch platform")}</button>
            </form>
          ) : <p className={styles.muted}>{t("请先在号台管理中新增号台。", "Add a platform in Platform management first.")}</p>}
          {params.station && !station && <p className={styles.error} role="alert">{t("找不到此号台，请重新选择。", "Platform not found. Select another platform.")}</p>}
          {station && station.publicationStatus !== "published" && (
            <p className={styles.muted}>{t("该号台未上线，公告和模型目录暂不公开。上线后仅显示仍在有效期内的公告。", "Announcements and the model directory are hidden until the platform is published. Only active announcements will appear then.")}</p>
          )}
        </section>

        {station && directory && (
          <>
            <section className={styles.card} id="notices">
              <h2>{station.name || unnamed} · {t("号台公告", "Platform announcements")}</h2>
              <p className={styles.muted}>{t("仅展示最近24小时内发布的公告。未来时间可定时发布，撤回后立即停止展示。", "Announcements appear for 24 hours after publication. Choose a future time to schedule one, or withdraw it to hide it immediately.")}</p>
              {params.saved === "publish" && <p className={styles.notice} role="status">{t("公告已保存，将按发布时间展示。", "Announcement saved. It will appear at the selected time.")}</p>}
              {params.saved === "withdraw" && <p className={styles.notice} role="status">{t("公告已撤回。", "Announcement withdrawn.")}</p>}
              <div className={`${styles.grid} ${market.notices}`}>
                <NoticeForm key={`${station.id}-${notices.length}`} stationId={station.id} />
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
                        {!item.withdrawnAt && !item.expired && <WithdrawForm stationId={station.id} noticeId={item.id} />}
                      </article>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            <section className={styles.card} id="models">
              <h2>{station.name || unnamed} · {modelsLabel}</h2>
              <p className={styles.muted}>{t("每行一个模型，多种接口格式用逗号分隔。添加、修改或移除后，请保存目录。", "Enter one model per row. Separate API formats with commas. Save the directory after adding, editing or removing models.")}</p>
              {params.saved === "models" && <p className={styles.notice} role="status">{t("模型目录已保存。", "Model directory saved.")}</p>}
              <ModelForm key={`${station.id}-${directory.revision}`} stationId={station.id} {...directory} />
            </section>
          </>
        )}

        <section className={styles.card} id="rate">
          <h2>{rateLabel}</h2>
          {params.saved === "rate" && <p className={styles.notice} role="status">{t("汇率已保存。", "Exchange rate saved.")}</p>}
          <RateForm key={rate} stationId={station?.id ?? ""} rate={rate} />
          <p className={styles.muted}>{t("仅供换算参考，不会从外部自动获取。", "For reference only. The rate is not updated automatically from external sources.")}</p>
        </section>
      </div>
    </main>
  );
}

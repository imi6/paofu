import { requireAdminPage } from "@/lib/admin-access";
import { price } from "@/lib/catalog";
import { displayTier, displayUnit } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { getAdminStations } from "../../../lib/db";
import { getAdminDirectory, readRate } from "../../../lib/market-admin";
import { listUpcomingSchedules, scheduleDates } from "@/lib/quote-schedule";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { CancelScheduleForm, ModelForm, RateForm, ScheduleForm, StationPicker } from "./market-forms";
import market from "./market.module.css";

export const metadata = { robots: { index: false, follow: false } };

interface MarketPageProps {
  searchParams: Promise<{ station?: string; saved?: string }>;
}

export default async function MarketPage({ searchParams }: MarketPageProps) {
  await requireAdminPage();
  const adminPath = await getRequestAdminPath();
  const { locale, t } = await getI18n();
  const params = await searchParams;
  const stations = await getAdminStations();
  const station = params.station ? stations.find((item) => item.id === params.station)
    : stations.find((item) => item.publicationStatus === "published") ?? stations[0];
  const [directory, rate, schedules] = await Promise.all([
    station ? getAdminDirectory(station.id) : null,
    readRate(),
    listUpcomingSchedules(),
  ]);
  const dates = scheduleDates();
  const stationsById = new Map(stations.map(item => [item.id, item]));
  const stationQuery = station ? `?station=${encodeURIComponent(station.id)}` : "";
  const unnamed = t("未命名号台", "Unnamed platform");
  const modelsLabel = t("模型目录", "Model directory");
  const rateLabel = t("参考汇率", "Reference exchange rate");
  const schedulesLabel = t("明日价格预告", "Tomorrow’s price preview");

  return (
    <main className={styles.page}>
      <div className={`${styles.shell} ${market.shell}`}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("行情管理", "Market management")}</h1>
            <p className={styles.muted}>{t("手动维护号台模型目录、参考汇率和价格预告。这里的操作不会更改报价。", "Manage platform model directories, the reference exchange rate and price previews. Changes here do not affect quotes.")}</p>
          </div>
          <div className={styles.actions}>
            {station && <a href="#models" className={styles.buttonSecondary}>{modelsLabel}</a>}
            <a href="#rate" className={styles.buttonSecondary}>{rateLabel}</a>
            <a href="#schedules" className={styles.buttonSecondary}>{schedulesLabel}</a>
            <a href={`${adminPath}/announcements${stationQuery}#notices`} className={styles.buttonSecondary}>{t("号台公告", "Platform announcements")}</a>
          </div>
        </div>

        <section className={styles.card}>
          <StationPicker
            id="market-station"
            action={adminPath + "/market"}
            stationId={station?.id}
            stations={stations.map(({ id, name, publicationStatus }) => ({ id, name, publicationStatus }))}
          />
          {params.station && !station && <p className={styles.error} role="alert">{t("找不到此号台，请重新选择。", "Platform not found. Select another platform.")}</p>}
          {station && station.publicationStatus !== "published" && (
            <p className={styles.muted}>{t("该号台未上线，模型目录暂不公开。", "The model directory is hidden until the platform is published.")}</p>
          )}
        </section>

        {station && directory && (
          <section className={styles.card} id="models">
            <h2>{station.name || unnamed} · {modelsLabel}</h2>
            <p className={styles.muted}>{t("每行一个模型，多种接口格式用逗号分隔。添加、修改或移除后，请保存目录。", "Enter one model per row. Separate API formats with commas. Save the directory after adding, editing or removing models.")}</p>
            {params.saved === "models" && <p className={styles.notice} role="status">{t("模型目录已保存。", "Model directory saved.")}</p>}
            <ModelForm key={`${station.id}-${directory.revision}`} stationId={station.id} {...directory} />
          </section>
        )}

        <section className={styles.card} id="rate">
          <h2>{rateLabel}</h2>
          {params.saved === "rate" && <p className={styles.notice} role="status">{t("汇率已保存。", "Exchange rate saved.")}</p>}
          <RateForm key={rate} stationId={station?.id ?? ""} rate={rate} />
          <p className={styles.muted}>{t("仅供换算参考，不会从外部自动获取。", "For reference only. The rate is not updated automatically from external sources.")}</p>
        </section>

        <section className={styles.card} id="schedules">
          <h2>{schedulesLabel}</h2>
          <p className={styles.muted}>{t("可预告今天至 7 天后的价格，仅生效日前可取消。预告不会自动更改报价。", "Preview prices for today or the next seven days. You can cancel before the effective date. Previews never change live quotes automatically.")}</p>
          {params.saved === "schedules" && <p className={styles.notice} role="status">{t("价格预告已更新。", "Price previews updated.")}</p>}
          <div className={`${styles.grid} ${market.notices}`}>
            <div>
              <h3>{t("新增预告", "New preview")}{station && ` · ${station.name || unnamed}`}</h3>
              {station?.publicationStatus === "published" ? (
                <ScheduleForm key={`${station.id}-${dates[0]}-${schedules.length}`} stationId={station.id} dates={dates}
                  quotes={station.quotes.map(({ label, unitText, amount }) => ({ label, unitText, amount }))} />
              ) : <p className={styles.muted}>{t("请先在上方选择已上线的号台。", "Select a published platform above first.")}</p>}
            </div>
            <div>
              <h3>{t("全部号台 · 北京时间", "All platforms · Beijing time")}</h3>
              {!schedules.length && <p className={styles.muted}>{t("暂无价格预告。", "No price previews yet.")}</p>}
              <div className={market.history}>
                {schedules.map(item => {
                  const current = stationsById.get(item.stationId)?.quotes.find(quote =>
                    quote.label === item.label && quote.unitText === item.unitText);
                  return (
                    <article key={item.id}>
                      <strong>{item.stationName || unnamed} · {displayTier(item.label, locale)}</strong>
                      <p className={market.body}>
                        {t("现价", "Current")} {current?.amount ? `¥${price(current.amount, locale)}` : "—"} → {t("预告价", "Preview")} ¥{price(item.amount, locale)} / {displayUnit(item.unitText, locale)}
                      </p>
                      <p className={styles.muted}>
                        {t("生效时间：", "Effective: ")}<time dateTime={`${item.effectiveDate}T00:00:00+08:00`}>{item.effectiveDate} 00:00</time>
                        {" · "}{t("创建人：", "Created by: ")}{item.createdBy === "管理员" ? t("管理员", "Administrator") : item.createdBy}
                      </p>
                      {item.note && <p className={market.body}>{t("备注：", "Note: ")}{item.note}</p>}
                      {item.effectiveDate > dates[0] ? <CancelScheduleForm stationId={item.stationId} scheduleId={item.id} />
                        : <span className={styles.muted}>{t("已到生效日，无法取消。", "The effective date has arrived. This preview cannot be canceled.")}</span>}
                    </article>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

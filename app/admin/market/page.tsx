import { requireAdminPage } from "@/lib/admin-access";
import { price } from "@/lib/catalog";
import { displayTier, displayUnit } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { getAdminStations } from "../../../lib/db";
import { listUpcomingRateSchedules, readRate, readSettlementMethodRates, readStationRates } from "../../../lib/market-admin";
import { listUpcomingSchedules, scheduleDates } from "@/lib/quote-schedule";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import { AdminNavigation } from "../nav";
import { FeedbackNotice } from "@/components/feedback-popup";
import styles from "../admin.module.css";
import { CancelRateScheduleForm, CancelScheduleForm, ClearStationRateForm, RateForm, RateScheduleForm, ScheduleForm, SettlementRatesForm, StationPicker } from "./market-forms";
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
  const [globalRate, stationRates, schedules, rateSchedules, methodRates] = await Promise.all([
    readRate(), readStationRates(), listUpcomingSchedules(), listUpcomingRateSchedules(), readSettlementMethodRates(),
  ]);
  const stationRate = station ? stationRates.get(station.id) ?? null : null;
  const effectiveRate = stationRate ?? globalRate;
  const stationNextSchedule = station ? rateSchedules.find(item => item.stationId === station.id) ?? null : null;
  const globalNextSchedule = rateSchedules.find(item => item.stationId === null) ?? null;
  const dates = scheduleDates();
  const stationsById = new Map(stations.map(item => [item.id, item]));
  const stationQuery = station ? `?station=${encodeURIComponent(station.id)}` : "";
  const unnamed = t("未命名号台", "Unnamed platform");
  const rateLabel = t("参考汇率", "Reference exchange rate");
  const schedulesLabel = t("明日价格预告", "Tomorrow’s price preview");
  const flashKey = Date.now();

  return (
    <main className={styles.page}>
      <div className={`${styles.shell} ${market.shell}`}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("行情管理", "Market management")}</h1>
            <p className={styles.muted}>{t("手动维护全局默认汇率、号台专属汇率、价格预告和汇率预告。预告会在生效日（北京时间 00:00）自动切换。", "Manage the global default rate, platform-specific rates, price previews and rate schedules. Previews switch automatically at 00:00 Beijing time on their effective date.")}</p>
          </div>
          <div className={styles.actions}>
            <a href="#rate" className={styles.buttonSecondary}>{rateLabel}</a>
            <a href="#schedules" className={styles.buttonSecondary}>{schedulesLabel}</a>
            {station && (
              <a href={`${adminPath}/stations?edit=${encodeURIComponent(station.id)}#station-editor`} className={styles.buttonSecondary}>
                {t("当前价格（号台管理）", "Current prices (platform editor)")}
              </a>
            )}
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
          {params.station && !station && (
            <FeedbackNotice tone="error" message={t("找不到此号台，请重新选择。", "Platform not found. Select another platform.")} clearParams={["station"]} triggerKey={flashKey} />
          )}
        </section>

        <section className={styles.card} id="rate">
          <h2>{t("号台专属汇率", "Platform rate")}</h2>
          {params.saved === "rate" && (
            <FeedbackNotice tone="success" message={t("汇率已保存。", "Exchange rate saved.")} clearParams={["saved"]} triggerKey={flashKey} />
          )}
          {params.saved === "rateSchedules" && (
            <FeedbackNotice tone="success" message={t("汇率预告已更新。", "Rate schedule updated.")} clearParams={["saved"]} triggerKey={flashKey} />
          )}
          {station ? (
            <>
              <h3>{t("号台专属汇率", "Platform rate")}{station.name ? ` · ${station.name}` : ` · ${unnamed}`}</h3>
              <RateForm key={`station-rate:${station.id}:${effectiveRate}:${stationRate ?? ""}`}
                stationId={station.id} rate={effectiveRate} inputId="station-reference-rate"
                label={t("号台专属汇率（1 USDT 折合人民币，仅对当前号台生效）", "Platform rate (CNY per USDT, this platform only)")} />
              <p className={styles.muted}>
                {stationRate
                  ? t(`当前使用号台专属汇率 ¥${stationRate}/USDT。`, `This platform uses its own rate of ¥${stationRate}/USDT.`)
                  : t(`当前未单独配置，使用全局默认汇率 ¥${globalRate}/USDT。`, `No platform rate is set; the global default ¥${globalRate}/USDT is used.`)}
              </p>
              {stationRate && <ClearStationRateForm stationId={station.id} />}
              <h4>{t("号台汇率预告", "Platform rate schedule")}{station.name ? ` · ${station.name}` : ` · ${unnamed}`}</h4>
              <RateScheduleForm key={`station-rate-schedule:${station.id}:${dates[0]}:${rateSchedules.length}:${stationNextSchedule?.rate ?? ""}:${stationNextSchedule?.effectiveDate ?? ""}`}
                stationId={station.id} dates={dates} inputPrefix="station-rate-schedule"
                scheduled={stationNextSchedule && { rate: stationNextSchedule.rate, effectiveDate: stationNextSchedule.effectiveDate, note: stationNextSchedule.note }} />
              {stationNextSchedule && (
                <p className={styles.muted}>
                  {t(`已发布预告：${stationNextSchedule.effectiveDate} 00:00 起按 ¥${stationNextSchedule.rate}/USDT 生效，届时上方当前汇率才会更新。`, `Scheduled: ¥${stationNextSchedule.rate}/USDT takes effect at ${stationNextSchedule.effectiveDate} 00:00; the current rate above updates then.`)}
                </p>
              )}
            </>
          ) : <p className={styles.muted}>{t("请先在上方选择号台。", "Select a platform above first.")}</p>}
        </section>

        <section className={styles.card} id="rate-schedules">
          <h2>{t("汇率预告列表", "Scheduled rate changes")}</h2>
          <p className={styles.muted}>{t("包含所有号台和全局默认汇率的预告，到生效日（北京时间 00:00）自动切换。", "Includes schedules for all platforms and the global default rate; each switches automatically at 00:00 Beijing time on its effective date.")}</p>
          {!rateSchedules.length ? <p className={styles.muted}>{t("暂无汇率预告。", "No rate schedules yet.")}</p> : (
            <div className={market.history}>
              {rateSchedules.map(item => (
                <article key={item.id}>
                  <strong>{item.stationId ? item.stationName || unnamed : t("全局默认汇率", "Global default rate")}</strong>
                  <p className={market.body}>
                    {t("当前汇率", "Current")} ¥{item.stationId ? (stationRates.get(item.stationId) ?? globalRate) : globalRate}
                    {" → "}{t("预告汇率", "Scheduled")} ¥{item.rate} / USDT
                  </p>
                  <p className={styles.muted}>
                    {t("生效时间：", "Effective: ")}<time dateTime={`${item.effectiveDate}T00:00:00+08:00`}>{item.effectiveDate} 00:00</time>
                    {" · "}{t("创建人：", "Created by: ")}{item.createdBy === "管理员" ? t("管理员", "Administrator") : item.createdBy}
                  </p>
                  {item.note && <p className={market.body}>{t("备注：", "Note: ")}{item.note}</p>}
                  {item.effectiveDate > dates[0] ? (
                    <CancelRateScheduleForm stationId={item.stationId ?? ""} scheduleId={item.id} />
                  ) : (
                    <span className={styles.muted}>{t("已到生效日，无法取消。", "The effective date has arrived. This schedule cannot be canceled.")}</span>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>

        <div className={`${styles.grid} ${market.pairRow}`}>
          <section className={styles.card} id="global-rate">
            <h2>{t("全局默认汇率", "Global default rate")}</h2>
            <p className={styles.muted}>{t("以下配置对所有未单独设置汇率的号台生效，与上方选择的号台无关。仅供换算参考，不会从外部自动获取。", "These settings apply to every platform without its own rate and are not tied to the platform selected above. For reference only; it is not updated automatically from external sources.")}</p>
            <RateForm key={`global-rate:${globalRate}`} stationId="" rate={globalRate} inputId="reference-rate"
              label={t("全局默认汇率（1 USDT 折合人民币，仅对未单独设置汇率的号台生效）", "Global default rate (CNY per USDT, only for platforms without their own rate)")} />
            <div id="settlement-rates">
              <h3>{t("结算方式汇率", "Settlement method rates")}</h3>
              <p className={styles.muted}>{t("会员在「我的账单」选择随结或日结后，提现结算按对应汇率换算应结 U。号台单独设置汇率时（上方号台专属汇率），无论随结还是日结都优先使用号台专属汇率。", "Members choose instant or daily settlement in My Bills; withdrawal payouts convert to USDT with the matching rate. A platform-specific rate above always overrides both methods.")}</p>
              {params.saved === "settlementRates" && (
                <FeedbackNotice tone="success" message={t("结算方式汇率已保存。", "Settlement rates saved.")} clearParams={["saved"]} triggerKey={flashKey} />
              )}
              <SettlementRatesForm key={`settlement-rates:${methodRates.instant}:${methodRates.daily}`}
                instant={methodRates.instant} daily={methodRates.daily} />
            </div>
            <h3>{t("全局汇率预告", "Global rate schedule")}</h3>
            <RateScheduleForm key={`global-rate-schedule:${dates[0]}:${rateSchedules.length}:${globalNextSchedule?.rate ?? ""}:${globalNextSchedule?.effectiveDate ?? ""}`}
              stationId="" dates={dates} inputPrefix="global-rate-schedule"
              scheduled={globalNextSchedule && { rate: globalNextSchedule.rate, effectiveDate: globalNextSchedule.effectiveDate, note: globalNextSchedule.note }} />
          </section>

          <section className={styles.card} id="schedules">
          <h2>{schedulesLabel}</h2>
          <p className={styles.muted}>{t("可预告今天至 7 天后的价格，到生效日（北京时间 00:00）自动切换对应档位报价，仅生效日前可取消。当前立即生效的价格请到「号台管理」编辑对应号台的报价。", "Schedule prices for today or the next seven days. They switch the matching quote automatically at 00:00 Beijing time on the effective date and can be canceled only before then. To change a price immediately, edit the platform’s quotes in Platform management.")}</p>
          {params.saved === "schedules" && (
            <FeedbackNotice tone="success" message={t("价格预告已更新。", "Price previews updated.")} clearParams={["saved"]} triggerKey={flashKey} />
          )}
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
      </div>
    </main>
  );
}

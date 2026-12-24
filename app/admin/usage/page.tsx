import { ReadingTime, SegmentDetails } from "@/app/bills/segments";
import { requireAdminPage } from "@/lib/admin-access";
import { displayTier, displayUnit, i18n, type Locale } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { dayAt, formatUnits } from "@/lib/usage-math";
import { getMeterChoices, listMeters } from "@/lib/usage-meters";
import { runtimeUsageConfig } from "@/lib/usage-provider";
import type { MeterDay, MeterIssue, MeterView } from "@/lib/usage-types";
import styles from "../admin.module.css";
import { FeedbackNotice } from "@/components/feedback-popup";
import { AdminNavigation } from "../nav";
import { BindingForm, UsageForm } from "./forms";
import css from "./usage.module.css";

export const metadata = { robots: { index: false, follow: false } };

type MeterProps = { meter: MeterView; locale: Locale };

function issueText(issue: MeterIssue, locale: Locale) {
  const { t } = i18n(locale);
  switch (issue) {
    case "rollover": return t("读数已跨日。核实上一计量日的最终累计量后封账，不可用新一天的读数代替。", "Day changed. Verify the previous day’s final total before closing it. Do not substitute the new reading.");
    case "gap": return t("缺少多日读数。按下方日期逐日核对终值，不要默认填 0。", "Missing daily readings. Verify the final total for each date in order. Do not assume zero.");
    case "rollback": return t("计数器回退。请核实清零前的终值，系统会另计清零后的新读数，阶梯继续累进。", "Counter decreased. Verify the final value before the reset. The new reading will be added separately, continuing the day’s tiers.");
    case "config": return t("同步配置不匹配。请先恢复原配置，再重试同步。", "Sync settings do not match. Restore the original configuration, then retry.");
    case "fetch": return t("未能获取有效读数。请重试同步。", "No valid reading received. Retry the sync.");
    case "stale": return t("读数时间早于可信记录。请检查时间并重试同步。", "The reading predates the trusted record. Check the time and retry.");
  }
}

function MeterControls({ meter, locale }: MeterProps) {
  const { t } = i18n(locale);
  const unit = displayUnit(meter.unitText, locale);
  const reset = meter.issue === "rollback";
  const held = reset || meter.issue === "gap" || meter.issue === "rollover";
  return (
    <>
      {meter.issue && (
        <div className={css.warning}>
          <strong>{t("待核", "Needs review")} · {issueText(meter.issue, locale)}</strong>
          {meter.reviewDay && meter.reviewUnits !== null && (
            <div>{t("待核读数", "Pending reading")} · {meter.reviewDay} · {formatUnits(meter.reviewUnits)} {unit}
              {meter.reviewAt !== null && <> · <ReadingTime at={meter.reviewAt} locale={locale} /></>}
            </div>
          )}
        </div>
      )}
      <UsageForm locale={locale}>
        <input type="hidden" name="meterId" value={meter.id} />
        <input type="hidden" name="revision" value={meter.revision} />
        <div className={css.controlsRow}>
          {held ? (
            <>
              <label className={styles.filterField}>
                {meter.day} · {reset ? t("清零前累计终值", "Final counter before reset") : t("当日最终累计量", "Final daily total")} ({unit})
                <input name="finalValue" className={styles.input} inputMode="decimal" maxLength={14} required
                  placeholder={t(`不得低于 ${formatUnits(meter.units)}`, `At least ${formatUnits(meter.units)}`)} />
              </label>
              <label className={styles.filterField}>
                {t("核对依据（必填，不含敏感信息）", "Review note (required, no sensitive data)")}
                <input name="note" className={styles.input} maxLength={300} required />
              </label>
              <button type="submit" name="action" value="review" className={styles.button}
                data-confirm={t(`确认 ${meter.day} 的终值和核对依据？`, `Confirm the final reading and note for ${meter.day}?`)}>
                {t("确认复核", "Confirm review")}
              </button>
            </>
          ) : (
            <>
              {meter.source === "manual" && (
                <label className={styles.filterField}>
                  {t("当前累计量（非增量）", "Current daily total (not the increment)")} ({unit})
                  <input name="manualValue" className={styles.input} inputMode="decimal" maxLength={14} required
                    placeholder={t("含 0，最多 4 位小数", "0 or more, up to 4 decimals")} />
                </label>
              )}
              <button type="submit" name="action" value="sync" className={styles.button}>
                {meter.issue ? t("重试同步", "Retry sync") : t("立即同步", "Sync now")}
              </button>
              {!meter.issue && (
                <button type="submit" name="action" value="stop" className={styles.buttonDanger}
                  data-confirm={t("确认采集最后一次读数并停表封账？停表后不可恢复。", "Take a final reading, stop the meter and close the day? This cannot be undone.")}>
                  {t("停表并封账", "Stop and close day")}
                </button>
              )}
            </>
          )}
        </div>
      </UsageForm>
    </>
  );
}

function canBill(day: MeterDay) {
  return day.closed && !day.billId && day.segments.length > 0;
}

function DailyUsage({ meter, locale, day }: MeterProps & { day: MeterDay }) {
  const { t } = i18n(locale);
  const unit = displayUnit(meter.unitText, locale);
  return (
    <div className={css.day}>
      <div className={css.row}>
        <strong>{day.day} · {formatUnits(day.usageUnits)} {unit} · ¥{day.cny}</strong>
        <span className={styles.countPill}>{day.billId ? t("已出账", "Billed") : day.closed ? t("已封账", "Day closed") : t("未封账", "Open")}</span>
        {canBill(day) && (
          <UsageForm locale={locale}>
            <input type="hidden" name="meterId" value={meter.id} />
            <input type="hidden" name="day" value={day.day} />
            <button type="submit" name="action" value="bill" className={styles.buttonSecondary}
              data-confirm={t(`确认按当前汇率为 ${day.day} 出账？出账后不可修改。`, `Issue a bill for ${day.day} at the current exchange rate? It cannot be changed.`)}>
              {t("按日出账", "Issue daily bill")}
            </button>
          </UsageForm>
        )}
      </div>
      <SegmentDetails segments={day.segments} unit={unit} locale={locale} />
    </div>
  );
}

function MeterCard({ meter, locale, member, now }: MeterProps & { member: string; now: number }) {
  const { t } = i18n(locale);
  const unit = displayUnit(meter.unitText, locale);
  const manual = meter.source === "manual";
  const closed = meter.state === "closed";
  const due = meter.nextPoll;
  const polling = !manual && !closed && meter.issue !== "gap" && meter.issue !== "rollover" && meter.issue !== "rollback";
  const overdue = meter.state === "active" && meter.day < dayAt(now, meter.timeZone);
  return (
    <article className={`${styles.card} ${css.meter}`}>
      <div className={`${styles.tableHeading} ${css.row}`}>
        <h2>{member} · {meter.stationName} · {displayTier(meter.quoteLabel, locale)}</h2>
        <span className={styles.countPill} data-state={meter.state}>
          {closed ? t("已停表", "Stopped") : meter.state === "review" ? t("待核", "Needs review") : t("计量中", "Active")}
        </span>
      </div>
      <div className={css.row}>
        <strong>{meter.day} · {t("最后可信读数", "Last trusted reading")} {formatUnits(meter.units)} {unit}</strong>
        <span>{manual ? t("手工", "Manual") : t("自动", "Automatic")} · {meter.timeZone}</span>
        <span>{t("基础单价", "Base price")} ¥{meter.amount}/{unit}</span>
      </div>
      {!!meter.tiers.length && <p className={styles.muted}>{t("阶梯（超过阈值部分）", "Tiers (above each threshold)")} · {meter.tiers.map(tier => `${formatUnits(tier.fromUnits)} → ¥${tier.amount}/${unit}`).join(" · ")}</p>}
      <p className={styles.muted}>
        {t("北京时间 · 可信读数时间", "Beijing time · Last trusted")} <ReadingTime at={meter.at} locale={locale} />
        {" · "}{t("最近尝试", "Last attempt")} <ReadingTime at={meter.lastAttempt} locale={locale} />
        {polling && <> · {now >= due ? t("同步已到期", "Sync due") : t("预计下次同步", "Next sync expected")} <ReadingTime at={due} locale={locale} /></>}
      </p>
      {overdue && <p className={css.warning}>{t("计量日已结束，请先同步今日累计量，再核对上一日终值。", "The metering day has ended. Sync today’s total, then verify the prior day’s final reading.")}</p>}
      {!closed && <MeterControls meter={meter} locale={locale} />}
      {meter.days.map(day => <DailyUsage key={day.day} meter={meter} day={day} locale={locale} />)}
    </article>
  );
}

export default async function UsagePage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  await requireAdminPage();
  const adminPath = await getRequestAdminPath();
  const [{ locale, t }, { saved }, choices, meters] = await Promise.all([getI18n(), searchParams, getMeterChoices(), listMeters()]);
  const config = await runtimeUsageConfig();
  const now = Date.now();
  const review = meters.filter(m => m.state === "review").length;
  const ready = meters.reduce((total, m) => total + m.days.filter(canBill).length, 0);
  const notice = new Map([
    ["create", t("已绑定，首次读数已记录。", "Meter bound. Initial reading recorded.")],
    ["sync", t("读数已同步。", "Reading synced.")],
    ["stop", t("已停表并封账，可按日出账。", "Meter stopped and day closed. You can now issue a daily bill.")],
    ["review", t("已记录复核结果。请检查是否仍有待核日期。", "Review recorded. Check for any remaining days to review.")],
    ["bill", t("已按日出账，请到账单核算查看。", "Daily bill issued. See Billing for details.")],
  ]).get(saved ?? "");

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("用量计量", "Usage meters")}</h1>
            <p className={styles.muted}>{t("首次读数仅作基线。调价前后的增量分别计费，封账后按日出账并锁定汇率。", "The first reading is a baseline only. Increments before and after a price change are priced separately. Billing a closed day locks its exchange rate.")}</p>
          </div>
          <a href={`${adminPath}/usage`} className={styles.buttonSecondary}>{t("刷新", "Refresh")}</a>
        </div>
        {notice && <FeedbackNotice tone="success" message={notice} clearParams={["saved"]} triggerKey={Date.now()} />}
        <section className={styles.card}>
          <h2>{t("绑定计量", "Bind a meter")}</h2>
          {choices.length ? <BindingForm locale={locale} choices={choices} autoUnit={config?.unitText ?? null} />
            : <p className={styles.muted}>{t("暂无可绑定的报价，请检查会员账号、已发布报价和现有绑定。", "No eligible quotes. Check member seats, published quotes and existing meters.")}</p>}
          <p className={styles.muted}>{config ? t(`每 5 分钟自动同步 · ${config.timeZone} · ${config.unitText}`, `Automatic sync every 5 minutes · ${config.timeZone} · ${displayUnit(config.unitText, locale)}`)
            : t("自动同步未配置或配置无效，仍可手工计量。", "Automatic sync is not configured or is invalid. Manual metering is available.")}</p>
        </section>
        <div className={css.row}>
          <strong>{t("计量记录", "Meters")} ({meters.length})</strong>
          <span className={styles.countPill}>{t("待核", "Needs review")} {review}</span>
          <span className={styles.countPill}>{t("待出账天数", "Days ready to bill")} {ready}</span>
          <a className={styles.buttonSecondary} href={`${adminPath}/billing`}>{t("账单核算", "Billing")}</a>
        </div>
        <p className={styles.muted}>{meters.length ? t("显示最近 7 个计量日及全部未出账日期。计量日按各表时区划分，时间戳均为北京时间。", "Showing the last 7 metering days and all unbilled days. Dates use the meter’s time zone. Timestamps use Beijing time.") : t("暂无计量记录。", "No meters yet.")}</p>
        {meters.map(meter => <MeterCard key={meter.id} meter={meter} locale={locale} now={now}
          member={`${meter.memberName ?? t("会员", "Member")} · ${meter.memberId.slice(0, 8)}`} />)}
      </div>
    </main>
  );
}

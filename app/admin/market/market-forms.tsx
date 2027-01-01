"use client";

import { useActionState, useCallback, useState } from "react";
import { useI18n } from "@/components/i18n";
import { SelectDropdown } from "@/components/select-dropdown";
import { FeedbackNotice } from "@/components/feedback-popup";
import { price } from "@/lib/catalog";
import type { AdminStation } from "@/lib/db";
import { displayTier, displayUnit, localizeMessage } from "@/lib/i18n";
import { useAdminActionRedirect } from "../admin-action-form";
import { ConfirmSubmitButton } from "../stations/confirm-submit-button";
import styles from "../admin.module.css";
import { cancelScheduleAction, createScheduleAction, saveMarketAction, type SaveMarketState } from "./actions";
import market from "./market.module.css";

const initialMarketState: SaveMarketState = { error: "" };

interface StationPickerProps {
  id: string;
  action: string;
  stationId?: string;
  stations: Pick<AdminStation, "id" | "name" | "publicationStatus">[];
}

export function StationPicker({ id, action, stationId, stations }: StationPickerProps) {
  const { t } = useI18n();
  if (!stations.length) {
    return <p className={styles.muted}>{t("请先在号台管理中新增号台。", "Add a platform in Platform management first.")}</p>;
  }
  const label = t("选择要维护的号台", "Select a platform to manage");
  const unnamed = t("未命名号台", "Unnamed platform");
  const statusLabels = {
    draft: t("草稿", "Draft"),
    published: t("已上线", "Published"),
    archived: t("已归档", "Archived"),
  };
  return (
    <form method="get" action={action} className={market.inline}>
      <div className={styles.field}>
        <label htmlFor={id}>{label}</label>
        <SelectDropdown
          id={id}
          name="station"
          ariaLabel={label}
          defaultValue={stationId ?? ""}
          required
          options={[
            ...(!stationId ? [{ value: "", label: t("请选择号台", "Select a platform") }] : []),
            ...stations.map((item) => ({
              value: item.id,
              label: `${item.name || unnamed} · ${statusLabels[item.publicationStatus]}`,
            })),
          ]}
        />
      </div>
      <button type="submit" className={styles.buttonSecondary}>{t("切换号台", "Switch platform")}</button>
    </form>
  );
}

export function NoticeForm({ stationId }: { stationId: string }) {
  const { locale, t } = useI18n();
  const [state, action, pending] = useActionState(saveMarketAction, initialMarketState);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [time, setTime] = useState("");
  const clearFields = useCallback(() => {
    setTitle("");
    setBody("");
    setTime("");
  }, []);
  const navPending = useAdminActionRedirect(state, clearFields);
  const busy = pending || navPending;
  return (
    <form action={action}>
      <input type="hidden" name="stationId" value={stationId} />
      <input type="hidden" name="action" value="publish" />
      <div className={styles.field}>
        <label htmlFor="notice-title">{t("公告标题", "Announcement title")}</label>
        <input className={styles.input} id="notice-title" name="title" maxLength={80} required
          value={title} onChange={(event) => setTitle(event.target.value)} />
      </div>
      <div className={styles.field}>
        <label htmlFor="notice-body">{t("公告内容", "Announcement text")}</label>
        <textarea className={styles.textarea} id="notice-body" name="body" maxLength={1000} required
          value={body} onChange={(event) => setBody(event.target.value)} />
      </div>
      <div className={styles.field}>
        <label htmlFor="notice-time">{t("发布时间（北京时间，留空立即发布）", "Publication time (Beijing time, leave blank to publish now)")}</label>
        <input className={styles.input} type="datetime-local" lang={locale} id="notice-time" name="publishedAt"
          value={time} onChange={(event) => setTime(event.target.value)} />
      </div>
      {state.error && <FeedbackNotice tone="error" message={localizeMessage(state.error, locale)} triggerKey={state.seq} />}
      <button className={styles.button} type="submit" disabled={busy} aria-busy={busy}>{busy ? t("提交中…", "Submitting…") : t("发布公告", "Publish announcement")}</button>
    </form>
  );
}

export function WithdrawForm({ stationId, noticeId, withdrawn }: { stationId: string; noticeId: string; withdrawn: boolean }) {
  const { locale, t } = useI18n();
  const [state, action, pending] = useActionState(saveMarketAction, initialMarketState);
  const navPending = useAdminActionRedirect(state);
  const busy = pending || navPending;
  // Keep the redirect hook mounted when revalidation marks the notice withdrawn.
  if (withdrawn) return null;
  return (
    <form action={action}>
      <input type="hidden" name="stationId" value={stationId} />
      <input type="hidden" name="action" value="withdraw" />
      <input type="hidden" name="noticeId" value={noticeId} />
      {state.error && <FeedbackNotice tone="error" message={localizeMessage(state.error, locale)} triggerKey={state.seq} />}
      <ConfirmSubmitButton className={styles.buttonDanger} disabled={busy}
        confirmMessage={t("确认撤回这条公告？撤回后访客将无法查看。", "Withdraw this announcement? Visitors will no longer be able to see it.")}>
        {busy ? t("撤回中…", "Withdrawing…") : t("撤回公告", "Withdraw announcement")}
      </ConfirmSubmitButton>
    </form>
  );
}

export function RateForm({ stationId, rate, inputId = "reference-rate", label }: { stationId: string; rate: string; inputId?: string; label?: string }) {
  const { locale, t } = useI18n();
  const [state, action, pending] = useActionState(saveMarketAction, initialMarketState);
  const navPending = useAdminActionRedirect(state);
  const busy = pending || navPending;
  const [value, setValue] = useState(rate);
  return (
    <form action={action}>
      <input type="hidden" name="stationId" value={stationId} />
      <input type="hidden" name="action" value="rate" />
      <div className={market.inline}>
        <div className={styles.field}>
          <label htmlFor={inputId}>{label ?? t("1 USDT 折合人民币（元，正数，最多6位小数）", "CNY per USDT (positive number, up to 6 decimal places)")}</label>
          <input className={styles.input} id={inputId} name="rate" inputMode="decimal" required
            maxLength={32} value={value} onChange={(event) => setValue(event.target.value)} />
        </div>
        <button className={styles.button} type="submit" disabled={busy} aria-busy={busy}>{busy ? t("保存中…", "Saving…") : t("保存汇率", "Save rate")}</button>
      </div>
      {state.error && <FeedbackNotice tone="error" message={localizeMessage(state.error, locale)} triggerKey={state.seq} />}
    </form>
  );
}

export function SettlementRatesForm({ instant, daily }: { instant: string; daily: string }) {
  const { locale, t } = useI18n();
  const [state, action, pending] = useActionState(saveMarketAction, initialMarketState);
  const navPending = useAdminActionRedirect(state);
  const busy = pending || navPending;
  const [instantValue, setInstantValue] = useState(instant);
  const [dailyValue, setDailyValue] = useState(daily);
  return (
    <form action={action}>
      <input type="hidden" name="action" value="settlementRates" />
      <input type="hidden" name="stationId" value="" />
      <div className={market.inline}>
        <div className={styles.field}>
          <label htmlFor="settlement-instant-rate">{t("随结汇率（元 / USDT，正数，最多6位小数）", "Instant settlement rate (CNY per USDT, up to 6 decimals)")}</label>
          <input className={styles.input} id="settlement-instant-rate" name="instantRate" inputMode="decimal" required
            maxLength={32} value={instantValue} onChange={event => setInstantValue(event.target.value)} />
        </div>
        <div className={styles.field}>
          <label htmlFor="settlement-daily-rate">{t("日结汇率（元 / USDT，正数，最多6位小数）", "Daily settlement rate (CNY per USDT, up to 6 decimals)")}</label>
          <input className={styles.input} id="settlement-daily-rate" name="dailyRate" inputMode="decimal" required
            maxLength={32} value={dailyValue} onChange={event => setDailyValue(event.target.value)} />
        </div>
        <button className={styles.button} type="submit" disabled={busy} aria-busy={busy}>{busy ? t("保存中…", "Saving…") : t("保存结算汇率", "Save settlement rates")}</button>
      </div>
      {state.error && <FeedbackNotice tone="error" message={localizeMessage(state.error, locale)} triggerKey={state.seq} />}
    </form>
  );
}

export function RateScheduleForm({ stationId, dates, inputPrefix, scheduled }: {
  stationId: string;
  dates: string[];
  inputPrefix: string;
  scheduled?: { rate: string; effectiveDate: string; note: string } | null;
}) {
  const { locale, t } = useI18n();
  const [state, action, pending] = useActionState(saveMarketAction, initialMarketState);
  const navPending = useAdminActionRedirect(state);
  const busy = pending || navPending;
  const [rate, setRate] = useState(scheduled?.rate ?? "");
  const [effectiveDate, setEffectiveDate] = useState(scheduled?.effectiveDate ?? dates[1] ?? dates[0]);
  const [note, setNote] = useState(scheduled?.note ?? "");
  return (
    <form action={action}>
      <input type="hidden" name="stationId" value={stationId} />
      <input type="hidden" name="action" value="scheduleRate" />
      <div className={market.inline}>
        <div className={styles.field}>
          <label htmlFor={`${inputPrefix}-rate`}>{t("预告汇率（1 USDT 折合人民币）", "Scheduled rate (CNY per USDT)")}</label>
          <input className={styles.input} id={`${inputPrefix}-rate`} name="rate" inputMode="decimal" required
            maxLength={32} value={rate} onChange={event => setRate(event.target.value)} />
        </div>
        <div className={styles.field}>
          <label htmlFor={`${inputPrefix}-date`}>{t("生效日（北京时间 00:00）", "Effective date (00:00 Beijing time)")}</label>
          <input className={styles.input} id={`${inputPrefix}-date`} name="effectiveDate" type="date" lang={locale}
            required min={dates[0]} max={dates.at(-1)} value={effectiveDate}
            onChange={event => setEffectiveDate(event.target.value)} />
        </div>
        <div className={styles.field}>
          <label htmlFor={`${inputPrefix}-note`}>{t("备注（选填）", "Note (optional)")}</label>
          <input className={styles.input} id={`${inputPrefix}-note`} name="note" maxLength={200}
            value={note} onChange={event => setNote(event.target.value)} />
        </div>
        <button className={styles.button} type="submit" disabled={busy} aria-busy={busy}>
          {busy ? t("发布中…", "Publishing…") : t("发布汇率预告", "Publish rate schedule")}
        </button>
      </div>
      {state.error && <FeedbackNotice tone="error" message={localizeMessage(state.error, locale)} triggerKey={state.seq} />}
    </form>
  );
}

export function CancelRateScheduleForm({ stationId, scheduleId }: { stationId: string; scheduleId: string }) {
  const { locale, t } = useI18n();
  const [state, action, pending] = useActionState(saveMarketAction, initialMarketState);
  const navPending = useAdminActionRedirect(state);
  const busy = pending || navPending;
  return (
    <form action={action}>
      <input type="hidden" name="stationId" value={stationId} />
      <input type="hidden" name="action" value="cancelRateSchedule" />
      <input type="hidden" name="scheduleId" value={scheduleId} />
      {state.error && <FeedbackNotice tone="error" message={localizeMessage(state.error, locale)} triggerKey={state.seq} />}
      <ConfirmSubmitButton className={styles.buttonDanger} disabled={busy}
        confirmMessage={t("确认取消这条汇率预告？", "Cancel this rate schedule?")}>
        {busy ? t("取消中…", "Canceling…") : t("取消预告", "Cancel schedule")}
      </ConfirmSubmitButton>
    </form>
  );
}

export function ClearStationRateForm({ stationId }: { stationId: string }) {
  const { locale, t } = useI18n();
  const [state, action, pending] = useActionState(saveMarketAction, initialMarketState);
  const navPending = useAdminActionRedirect(state);
  const busy = pending || navPending;
  return (
    <form action={action}>
      <input type="hidden" name="stationId" value={stationId} />
      <input type="hidden" name="action" value="clearRate" />
      <button className={styles.buttonSecondary} type="submit" disabled={busy} aria-busy={busy}>
        {busy ? t("恢复中…", "Restoring…") : t("恢复使用全局汇率", "Use global rate")}
      </button>
      {state.error && <FeedbackNotice tone="error" message={localizeMessage(state.error, locale)} triggerKey={state.seq} />}
    </form>
  );
}

interface ScheduleFormProps {
  stationId: string;
  quotes: { label: string; unitText: string; amount: string }[];
  dates: string[];
}

export function ScheduleForm({ stationId, quotes, dates }: ScheduleFormProps) {
  const { locale, t } = useI18n();
  const [state, action, pending] = useActionState(createScheduleAction, initialMarketState);
  const navPending = useAdminActionRedirect(state);
  const busy = pending || navPending;
  const [amount, setAmount] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(dates[1]);
  const [note, setNote] = useState("");
  const tierLabel = t("档位 · 现价", "Tier · current price");
  const tiers = quotes.map(({ label, unitText, amount }) => ({
    value: JSON.stringify([label, unitText]),
    label: `${displayTier(label, locale)} · ¥${price(amount, locale)} / ${displayUnit(unitText, locale)}`,
  }));
  if (!tiers.length) return <p className={styles.muted}>{t("请先添加报价档位。", "Add a quote tier first.")}</p>;
  return (
    <form action={action}>
      <input type="hidden" name="stationId" value={stationId} />
      <div className={styles.field}>
        <label htmlFor="schedule-tier">{tierLabel}</label>
        <SelectDropdown id="schedule-tier" name="tier" options={tiers} defaultValue={tiers[0].value} ariaLabel={tierLabel} required />
      </div>
      <div className={styles.field}>
        <label htmlFor="schedule-amount">{t("预告价（元，最多 4 位小数）", "Preview price (CNY, up to 4 decimal places)")}</label>
        <input className={styles.input} id="schedule-amount" name="amount" inputMode="decimal" maxLength={24} required
          value={amount} onChange={event => setAmount(event.target.value)} />
      </div>
      <div className={styles.field}>
        <label htmlFor="schedule-date">{t("生效日（北京时间 00:00）", "Effective date (00:00 Beijing time)")}</label>
        <input className={styles.input} id="schedule-date" name="effectiveDate" type="date" lang={locale} required
          min={dates[0]} max={dates.at(-1)} value={effectiveDate} onChange={event => setEffectiveDate(event.target.value)} />
      </div>
      <div className={styles.field}>
        <label htmlFor="schedule-note">{t("公开备注（选填，最多 200 个字符）", "Public note (optional, up to 200 characters)")}</label>
        <input className={styles.input} id="schedule-note" name="note" maxLength={200}
          value={note} onChange={event => setNote(event.target.value)} />
      </div>
      {state.error && <FeedbackNotice tone="error" message={localizeMessage(state.error, locale)} triggerKey={state.seq} />}
      <button className={styles.button} type="submit" disabled={busy} aria-busy={busy}>
        {busy ? t("发布中…", "Publishing…") : t("发布预告", "Publish preview")}
      </button>
    </form>
  );
}

export function CancelScheduleForm({ stationId, scheduleId }: { stationId: string; scheduleId: string }) {
  const { locale, t } = useI18n();
  const [state, action, pending] = useActionState(cancelScheduleAction, initialMarketState);
  const navPending = useAdminActionRedirect(state);
  const busy = pending || navPending;
  return (
    <form action={action}>
      <input type="hidden" name="stationId" value={stationId} />
      <input type="hidden" name="scheduleId" value={scheduleId} />
      {state.error && <FeedbackNotice tone="error" message={localizeMessage(state.error, locale)} triggerKey={state.seq} />}
      <ConfirmSubmitButton className={styles.buttonDanger} disabled={busy}
        confirmMessage={t("确认取消这条价格预告？", "Cancel this price preview?")}>
        {busy ? t("取消中…", "Canceling…") : t("取消预告", "Cancel preview")}
      </ConfirmSubmitButton>
    </form>
  );
}

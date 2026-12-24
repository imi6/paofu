"use client";

import { useActionState, useState, type ReactNode } from "react";
import { SelectDropdown } from "@/components/select-dropdown";
import { FeedbackNotice } from "@/components/feedback-popup";
import { displayTier, displayUnit, i18n, localizeMessage, type Locale } from "@/lib/i18n";
import type { MeterChoice } from "@/lib/usage-types";
import { useAdminActionRedirect } from "../admin-action-form";
import styles from "../admin.module.css";
import { usageAction, type UsageActionState } from "./actions";
import css from "./usage.module.css";

const initialUsageState: UsageActionState = { error: "" };

export function UsageForm({ locale, children }: { locale: Locale; children: ReactNode }) {
  const [state, submit, pending] = useActionState(usageAction, initialUsageState);
  const navPending = useAdminActionRedirect(state);
  const busy = pending || navPending;
  const { t } = i18n(locale);
  return (
    <form action={submit} aria-busy={busy} autoComplete="off" onSubmit={event => {
      const button = (event.nativeEvent as SubmitEvent).submitter;
      const message = button?.dataset.confirm;
      if (busy || (message && !window.confirm(message))) event.preventDefault();
    }}>
      <fieldset className={css.controls} disabled={busy}>{children}</fieldset>
      {busy ? <p className={styles.muted} role="status">{t("处理中…", "Processing…")}</p>
        : state.error && <FeedbackNotice tone="error" message={localizeMessage(state.error, locale)} triggerKey={state.seq} />}
    </form>
  );
}

interface BindingProps {
  locale: Locale;
  choices: MeterChoice[];
  autoUnit: string | null;
}

export function BindingForm({ locale, choices, autoUnit }: BindingProps) {
  const { t } = i18n(locale);
  const [source, setSource] = useState("manual");
  const [choice, setChoice] = useState("");
  const manual = source === "manual";
  const available = manual ? choices : choices.filter(q => q.unitText === autoUnit);

  const sourceOptions = [
    { value: "manual", label: t("手工录入 · 北京时间", "Manual · Beijing time") },
    { value: "agentdata", label: t("自动同步 · 每 5 分钟", "Automatic · Every 5 minutes"), disabled: !autoUnit },
  ];

  const choiceOptions = [
    {
      value: "",
      label: available.length ? t("请选择已分配的报价", "Select an assigned quote") : t("暂无单位匹配的报价", "No quotes with matching units"),
      disabled: true,
    },
    ...available.map(q => ({
      value: JSON.stringify([q.memberId, q.stationId, q.quoteId]),
      label: `${q.memberName} · ${q.memberId.slice(0, 8)} · ${q.stationName} · ${displayTier(q.quoteLabel, locale)} · ¥${q.amount}/${displayUnit(q.unitText, locale)}`,
    })),
  ];

  return (
    <UsageForm locale={locale}>
      <input type="hidden" name="action" value="create" />
      <div className={styles.grid}>
        <label className={`${styles.field} ${styles.label}`}>
          {t("读数来源", "Reading source")}
          <SelectDropdown
            name="source"
            ariaLabel={t("读数来源", "Reading source")}
            value={source}
            options={sourceOptions}
            onChange={next => { setSource(next); setChoice(""); }}
          />
        </label>
        <label className={`${styles.field} ${styles.label}`}>
          {t("会员 · 号台 · 报价", "Member · Platform · Quote")}
          <SelectDropdown
            key={source}
            name="choice"
            ariaLabel={t("会员 · 号台 · 报价", "Member · Platform · Quote")}
            required
            value={choice}
            options={choiceOptions}
            onChange={setChoice}
          />
        </label>
        <div>
          <label className={`${styles.field} ${styles.label}`}>
            {manual ? t("本地唯一标识", "Unique local ID") : t("上游账号标识", "Provider account ID")}
            <input key={source} type="password" autoComplete="new-password" className={styles.input} name="accountId" required maxLength={128}
              placeholder={t("仅字母、数字、下划线和短横线", "Letters, digits, _ and - only")} />
          </label>
          {manual ? (
            <label className={`${styles.field} ${styles.label}`}>
              {t("首次读数（当日累计量）", "Initial reading (daily total)")}
              <input className={styles.input} name="initial" inputMode="decimal" maxLength={14} required
                placeholder={t("含 0，最多 4 位小数", "0 or more, up to 4 decimals")} />
            </label>
          ) : <p className={styles.muted}>{t("绑定时自动获取首次读数。请勿填写密码或令牌。", "The first reading is fetched on binding. Do not enter a password or token.")}</p>}
        </div>
        <label className={`${styles.field} ${styles.label}`}>
          {t("阶梯单价（可选，每行 阈值=单价）", "Tier prices (optional, threshold=price per line)")}
          <textarea className={styles.textarea} name="tiers" rows={3} maxLength={1024} placeholder={"100=0.8\n200=0.6"} />
          <span className={styles.muted}>{t("最多 20 行，阈值递增。按当日累计量分段，超过阈值的部分用固定单价，其余用号台报价。", "Up to 20 increasing daily thresholds. Only usage above each threshold uses its fixed price. The base portion uses the platform quote.")}</span>
        </label>
      </div>
      <button className={styles.button} type="submit" disabled={!available.length}>{t("绑定并开始计量", "Bind and start metering")}</button>
    </UsageForm>
  );
}

"use client";

import { useActionState, useCallback, useState } from "react";
import { useI18n } from "@/components/i18n";
import { localizeMessage } from "@/lib/i18n";
import type { ModelItem } from "../../../lib/portal-types";
import { useAdminActionRedirect } from "../admin-action-form";
import { ConfirmSubmitButton } from "../stations/confirm-submit-button";
import styles from "../admin.module.css";
import { saveMarketAction, type SaveMarketState } from "./actions";
import market from "./market.module.css";

const initialMarketState: SaveMarketState = { error: "" };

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
      {state.error && <p role="alert" className={styles.error}>{localizeMessage(state.error, locale)}</p>}
      <button className={styles.button} type="submit" disabled={busy} aria-busy={busy}>{busy ? t("提交中…", "Submitting…") : t("发布公告", "Publish announcement")}</button>
    </form>
  );
}

export function WithdrawForm({ stationId, noticeId }: { stationId: string; noticeId: string }) {
  const { locale, t } = useI18n();
  const [state, action, pending] = useActionState(saveMarketAction, initialMarketState);
  const navPending = useAdminActionRedirect(state);
  const busy = pending || navPending;
  return (
    <form action={action}>
      <input type="hidden" name="stationId" value={stationId} />
      <input type="hidden" name="action" value="withdraw" />
      <input type="hidden" name="noticeId" value={noticeId} />
      {state.error && <p role="alert" className={styles.error}>{localizeMessage(state.error, locale)}</p>}
      <ConfirmSubmitButton className={styles.buttonDanger} disabled={busy}
        confirmMessage={t("确认撤回这条公告？撤回后访客将无法查看。", "Withdraw this announcement? Visitors will no longer be able to see it.")}>
        {busy ? t("撤回中…", "Withdrawing…") : t("撤回公告", "Withdraw announcement")}
      </ConfirmSubmitButton>
    </form>
  );
}

interface ModelFormProps {
  stationId: string;
  models: ModelItem[];
  revision: number;
}

export function ModelForm({ stationId, models, revision }: ModelFormProps) {
  const { locale, t } = useI18n();
  const [state, action, pending] = useActionState(saveMarketAction, initialMarketState);
  const navPending = useAdminActionRedirect(state);
  const busy = pending || navPending;
  const [rows, setRows] = useState(() => models.map(({ name, formats }) => ({ name, formats: formats.join(t("，", ", ")) })));
  function update(index: number, field: "name" | "formats", value: string) {
    setRows((current) => current.map((row, i) => i === index ? { ...row, [field]: value } : row));
  }
  return (
    <form action={action}>
      <input type="hidden" name="stationId" value={stationId} />
      <input type="hidden" name="action" value="models" />
      <input type="hidden" name="revision" value={revision} />
      <input type="hidden" name="count" value={rows.length} />
      {!rows.length && <p className={styles.muted}>{t("目录为空时，前台使用号台的模型标签。", "When the directory is empty, visitors see the platform’s model tags.")}</p>}
      {rows.map((row, index) => (
        <div className={market.model} key={index}>
          <div className={styles.field}>
            <label htmlFor={`model-${index}`}>{t("模型名称", "Model name")} {index + 1}</label>
            <input className={styles.input} id={`model-${index}`} name="name" maxLength={100} required
              value={row.name} onChange={(event) => update(index, "name", event.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor={`formats-${index}`}>{t("接口格式（可多填）", "API formats (comma-separated)")}</label>
            <input className={styles.input} id={`formats-${index}`} name="formats" maxLength={1700}
              placeholder={t("Chat Completions，Responses", "Chat Completions, Responses")} value={row.formats}
              onChange={(event) => update(index, "formats", event.target.value)} />
          </div>
          <button className={styles.buttonDanger} type="button" aria-label={t(`移除第${index + 1}个模型`, `Remove model ${index + 1}`)}
            onClick={() => setRows(rows.filter((_, i) => i !== index))}>{t("移除", "Remove")}</button>
        </div>
      ))}
      {state.error && <p role="alert" className={styles.error}>{localizeMessage(state.error, locale)}</p>}
      <div className={styles.actions}>
        <button className={styles.buttonSecondary} type="button" disabled={busy || rows.length >= 100}
          onClick={() => setRows([...rows, { name: "", formats: "" }])}>{t("添加模型", "Add model")}</button>
        <button className={styles.button} type="submit" disabled={busy} aria-busy={busy}>{busy ? t("保存中…", "Saving…") : t("保存目录", "Save directory")}</button>
      </div>
    </form>
  );
}

export function RateForm({ stationId, rate }: { stationId: string; rate: string }) {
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
          <label htmlFor="reference-rate">{t("1 USDT 折合人民币（元，正数，最多6位小数）", "CNY per USDT (positive number, up to 6 decimal places)")}</label>
          <input className={styles.input} id="reference-rate" name="rate" inputMode="decimal" required
            maxLength={32} value={value} onChange={(event) => setValue(event.target.value)} />
        </div>
        <button className={styles.button} type="submit" disabled={busy} aria-busy={busy}>{busy ? t("保存中…", "Saving…") : t("保存汇率", "Save rate")}</button>
      </div>
      {state.error && <p role="alert" className={styles.error}>{localizeMessage(state.error, locale)}</p>}
    </form>
  );
}

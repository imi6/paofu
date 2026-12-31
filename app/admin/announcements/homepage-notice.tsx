"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { showFeedback } from "@/components/feedback-popup";
import { Icon } from "@/components/portal-icons";
import type { SiteAnnouncement } from "@/lib/db";
import { saveAnnouncementRowAction, deleteAnnouncementRowAction } from "./actions";
import admin from "../admin.module.css";
import styles from "./homepage-notice.module.css";

interface RowDraft {
  key: string;
  id: string | null;
  text: string;
  savedText: string;
  updatedAt: string;
}

function toRows(announcements: SiteAnnouncement[]): RowDraft[] {
  return announcements.map(item => ({
    key: item.id,
    id: item.id,
    text: item.content,
    savedText: item.content,
    updatedAt: item.updatedAt,
  }));
}

export function HomepageNotice({ announcements }: { announcements: SiteAnnouncement[] }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<RowDraft[]>(() => toRows(announcements));
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [pending, transition] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});

  function updateRow(key: string, text: string) {
    setErrors(current => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
    setRows(current => current.map(row => (row.key === key ? { ...row, text } : row)));
  }

  function addRow() {
    setRows(current => [...current, { key: `new-${Date.now()}`, id: null, text: "", savedText: "", updatedAt: "" }]);
  }

  function saveRow(key: string, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const row = rows.find(item => item.key === key);
    if (!row) return;
    if (!row.text.trim()) {
      setErrors(current => ({ ...current, [key]: t("请填写公告内容。", "Enter the announcement text.") }));
      return;
    }
    setPendingKey(key);
    transition(async () => {
      try {
        const result = await saveAnnouncementRowAction(row.id, row.text);
        if (result.error || !result.row) {
          const message = result.error || t("公告保存失败，请稍后重试。", "Could not save the announcement. Try again.");
          setErrors(current => ({ ...current, [key]: message }));
          showFeedback({ tone: "error", message });
          return;
        }
        const saved = result.row;
        setRows(current => current.map(item => (item.key === key
          ? { key: saved.id, id: saved.id, text: saved.content, savedText: saved.content, updatedAt: saved.updatedAt }
          : item)));
        showFeedback({ tone: "success", message: t("公告已保存。", "Announcement saved.") });
      } catch {
        const message = t("未能确认保存结果，请核对后再试。", "Could not confirm the save. Check the announcement and try again.");
        setErrors(current => ({ ...current, [key]: message }));
        showFeedback({ tone: "error", message });
      } finally {
        setPendingKey(null);
      }
    });
  }

  function removeRow(row: RowDraft) {
    if (pending) return;
    if (row.id === null) {
      setRows(current => current.filter(item => item.key !== row.key));
      return;
    }
    if (typeof window !== "undefined" && !window.confirm(t("确认删除这条公告？", "Delete this announcement?"))) return;
    setPendingKey(row.key);
    transition(async () => {
      try {
        const result = await deleteAnnouncementRowAction(row.id as string);
        if (result.error) {
          setErrors(current => ({ ...current, [row.key]: result.error as string }));
          showFeedback({ tone: "error", message: result.error });
          return;
        }
        setRows(current => current.filter(item => item.key !== row.key));
        showFeedback({ tone: "success", message: t("公告已删除。", "Announcement deleted.") });
      } catch {
        const message = t("公告删除失败，请稍后重试。", "Could not delete the announcement. Try again.");
        setErrors(current => ({ ...current, [row.key]: message }));
        showFeedback({ tone: "error", message });
      } finally {
        setPendingKey(null);
      }
    });
  }

  return (
    <section className={admin.card} aria-labelledby="homepage-heading">
      <div className={admin.tableHeading}>
        <div>
          <h2 id="homepage-heading">{t("首页公告", "Homepage announcements")}</h2>
          <p className={admin.muted}>
            {t("可添加多条公告，每条单独保存，首页与通知中心会按顺序逐条展示。", "Add multiple announcements and save each one separately. They appear one by one on the homepage and in notifications.")}
          </p>
        </div>
        <button className={admin.buttonSecondary} type="button" disabled={pending} onClick={addRow}>
          <Icon name="plus" size={14} />{t("添加公告", "Add announcement")}
        </button>
      </div>

      {!rows.length && (
        <p className={admin.muted}>{t("暂无首页公告，点击“添加公告”创建第一条。", "No homepage announcements yet. Click “Add announcement” to create one.")}</p>
      )}

      {rows.map((row, index) => {
        const error = errors[row.key];
        const dirty = row.text !== row.savedText;
        const rowPending = pending && pendingKey === row.key;
        return (
          <form key={row.key} className={styles.row} onSubmit={event => saveRow(row.key, event)} aria-busy={rowPending}>
            <div className={styles.line}>
              <label htmlFor={`announcement-${row.key}`}>
                {t(`公告 ${index + 1}`, `Announcement ${index + 1}`)}
                {row.id && !dirty ? <span className={styles.savedTag}>{t("已保存", "Saved")}</span> : null}
              </label>
              <span>{row.text.length} / 300</span>
            </div>
            <textarea
              className={admin.textarea}
              id={`announcement-${row.key}`}
              name="announcement"
              value={row.text}
              maxLength={300}
              rows={3}
              disabled={rowPending}
              onChange={event => updateRow(row.key, event.target.value)}
              placeholder={t("输入面向所有访客的公告…", "Write a message for all visitors…")}
            />
            {error && <p className={admin.error}>{error}</p>}
            <div className={styles.rowActions}>
              <button className={admin.button} type="submit" disabled={rowPending || !dirty || !row.text.trim()}>
                {rowPending ? t("保存中…", "Saving…") : t("保存", "Save")}
              </button>
              <button className={admin.buttonSecondary} type="button" disabled={rowPending || !dirty} onClick={() => updateRow(row.key, row.savedText)}>
                {t("还原修改", "Discard changes")}
              </button>
              <button className={admin.buttonDanger} type="button" disabled={rowPending} onClick={() => removeRow(row)}>
                {t("删除", "Delete")}
              </button>
            </div>
          </form>
        );
      })}
    </section>
  );
}

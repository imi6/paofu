"use client";

import { useEffect, useState, useTransition, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { showFeedback } from "@/components/feedback-popup";
import { Icon } from "@/components/portal-icons";
import type { SiteAnnouncement } from "@/lib/db";
import { saveAnnouncementRowAction, deleteAnnouncementRowAction } from "./actions";
import admin from "../admin.module.css";
import styles from "./homepage-notice.module.css";

interface EditorState {
  id: string | null;
  title: string;
  content: string;
}

export function HomepageNotice({ announcements }: { announcements: SiteAnnouncement[] }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<SiteAnnouncement[]>(() => announcements);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorError, setEditorError] = useState("");
  const [pending, transition] = useTransition();

  useEffect(() => {
    setRows(announcements);
  }, [announcements]);

  useEffect(() => {
    if (!editor) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !pending) closeEditor();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editor, pending]);

  function openCreate() {
    setEditorError("");
    setEditor({ id: null, title: "", content: "" });
  }

  function openEdit(row: SiteAnnouncement) {
    setEditorError("");
    setEditor({ id: row.id, title: row.title, content: row.content });
  }

  function closeEditor() {
    if (pending) return;
    setEditor(null);
    setEditorError("");
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || pending) return;
    const title = editor.title.trim();
    const content = editor.content.trim();
    if (!title) {
      setEditorError(t("请填写公告标题。", "Enter the announcement title."));
      return;
    }
    if (!content) {
      setEditorError(t("请填写公告内容。", "Enter the announcement text."));
      return;
    }
    const target = editor;
    transition(async () => {
      try {
        const result = await saveAnnouncementRowAction(target.id, title, content);
        if (result.error || !result.row) {
          const message = result.error || t("公告保存失败，请稍后重试。", "Could not save the announcement. Try again.");
          setEditorError(message);
          showFeedback({ tone: "error", message });
          return;
        }
        const saved = result.row;
        setRows(current => {
          if (target.id) {
            return current.map(item => (item.id === target.id
              ? { ...item, title: saved.title, content: saved.content, updatedAt: saved.updatedAt }
              : item));
          }
          return [...current, {
            id: saved.id, title: saved.title, content: saved.content,
            sortOrder: current.length + 1, createdAt: saved.updatedAt, updatedAt: saved.updatedAt,
          }];
        });
        setEditor(null);
        setEditorError("");
        showFeedback({ tone: "success", message: t("公告已保存。", "Announcement saved.") });
      } catch {
        const message = t("未能确认保存结果，请核对后再试。", "Could not confirm the save. Check the announcement and try again.");
        setEditorError(message);
        showFeedback({ tone: "error", message });
      }
    });
  }

  function remove(row: SiteAnnouncement) {
    if (pending) return;
    if (typeof window !== "undefined" && !window.confirm(t("确认删除这条公告？", "Delete this announcement?"))) return;
    transition(async () => {
      try {
        const result = await deleteAnnouncementRowAction(row.id);
        if (result.error) {
          showFeedback({ tone: "error", message: result.error });
          return;
        }
        setRows(current => current.filter(item => item.id !== row.id));
        setEditor(current => (current?.id === row.id ? null : current));
        showFeedback({ tone: "success", message: t("公告已删除。", "Announcement deleted.") });
      } catch {
        showFeedback({ tone: "error", message: t("公告删除失败，请稍后重试。", "Could not delete the announcement. Try again.") });
      }
    });
  }

  return (
    <section className={admin.card} aria-labelledby="homepage-heading">
      <div className={admin.tableHeading}>
        <div>
          <h2 id="homepage-heading">{t("首页公告", "Homepage announcements")}</h2>
          <p className={admin.muted}>
            {t("列表默认展示标题，点击编辑可修改标题与详细内容；首页公告栏以滚动标题展示，点击标题查看详情。", "The list shows titles only. Edit to change the title and content; the homepage ticker scrolls titles and opens details on click.")}
          </p>
        </div>
        <button className={admin.button} type="button" disabled={pending} onClick={openCreate}>
          <Icon name="plus" size={14} />{t("添加公告", "Add announcement")}
        </button>
      </div>

      {!rows.length ? (
        <p className={admin.muted}>{t("暂无首页公告，点击“添加公告”创建第一条。", "No homepage announcements yet. Click “Add announcement” to create one.")}</p>
      ) : (
        <div className={styles.list}>
          {rows.map((row, index) => (
            <div key={row.id} className={styles.item}>
              <span className={styles.index}>{index + 1}</span>
              <div className={styles.itemMain}>
                <strong>{row.title}</strong>
                <span className={styles.savedTag}>{t("已保存", "Saved")}</span>
              </div>
              <div className={styles.itemActions}>
                <button className={admin.smallButton} type="button" disabled={pending} onClick={() => openEdit(row)}>
                  {t("编辑", "Edit")}
                </button>
                <button className={admin.smallButton} type="button" disabled={pending} onClick={() => remove(row)}>
                  {t("删除", "Delete")}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {editor && (
        <div className={styles.backdrop} role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) closeEditor(); }}>
          <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="announcement-editor-title">
            <div className={styles.modalHead}>
              <h3 id="announcement-editor-title">{editor.id ? t("编辑公告", "Edit announcement") : t("添加公告", "Add announcement")}</h3>
              <button className={styles.closeButton} type="button" disabled={pending} onClick={closeEditor} aria-label={t("关闭", "Close")}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <form onSubmit={save} aria-busy={pending}>
              <div className={styles.line}>
                <label htmlFor="announcement-title">{t("公告标题", "Title")}</label>
                <span>{editor.title.length} / 80</span>
              </div>
              <input
                id="announcement-title"
                className={admin.input}
                value={editor.title}
                maxLength={80}
                disabled={pending}
                autoFocus
                onChange={event => setEditor(current => (current ? { ...current, title: event.target.value } : current))}
                placeholder={t("输入公告标题…", "Enter the announcement title…")}
              />
              <div className={`${styles.line} ${styles.contentLine}`}>
                <label htmlFor="announcement-content">{t("公告内容", "Content")}</label>
                <span>{editor.content.length} / 300</span>
              </div>
              <textarea
                id="announcement-content"
                className={admin.textarea}
                value={editor.content}
                maxLength={300}
                rows={5}
                disabled={pending}
                onChange={event => setEditor(current => (current ? { ...current, content: event.target.value } : current))}
                placeholder={t("输入公告详细内容…", "Write the announcement details…")}
              />
              {editorError && <p className={admin.error}>{editorError}</p>}
              <div className={styles.modalActions}>
                <button className={admin.button} type="submit" disabled={pending}>
                  {pending ? t("保存中…", "Saving…") : t("保存公告", "Save announcement")}
                </button>
                <button className={admin.buttonSecondary} type="button" disabled={pending} onClick={closeEditor}>
                  {t("取消", "Cancel")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}

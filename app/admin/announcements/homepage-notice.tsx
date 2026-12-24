"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n";
import { showFeedback } from "@/components/feedback-popup";
import { Icon } from "@/components/portal-icons";
import { saveHomepageNotice } from "./actions";
import admin from "../admin.module.css";
import styles from "./homepage-notice.module.css";

type Notice = { text: string; updatedAt: string };

export function HomepageNotice({ text, updatedAt }: Notice) {
  const { t } = useI18n();
  const router = useRouter();
  const [draft, setDraft] = useState<Notice | null>(null);
  const [pending, transition] = useTransition();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const content = draft?.text ?? text;
  const visible = !!content.trim();

  function edit(value: string) {
    setSaved(false);
    setError("");
    setDraft(value === text ? null : { text: value, updatedAt: draft?.updatedAt ?? updatedAt });
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || pending) return;
    transition(async () => {
      try {
        const result = await saveHomepageNotice(draft.text, draft.updatedAt);
        if (result.redirectTo) return router.replace(result.redirectTo);
        if (result.error) {
          setError(result.error);
          showFeedback({ tone: "error", message: result.error });
          return;
        }
        const published = !!draft.text.trim();
        setDraft(null);
        setSaved(true);
        showFeedback({
          tone: "success",
          message: published
            ? t("首页公告已发布。", "Announcement published.")
            : t("首页公告已下线。", "Announcement removed."),
        });
      } catch {
        const msg = t("未能确认保存结果，请核对后再试。", "Could not confirm the save. Check the announcement and try again.");
        setError(msg);
        showFeedback({ tone: "error", message: msg });
      }
    });
  }

  return (
    <section className={admin.card} aria-labelledby="homepage-heading">
      <div className={admin.tableHeading}>
        <div>
          <h2 id="homepage-heading">{t("首页公告", "Homepage announcement")}</h2>
          <p className={admin.muted}>{t("同步显示在首页和通知中心。清空内容并保存即可下线。", "Shown on the homepage and in notifications. Clear and save to remove it.")}</p>
        </div>
        <span className={text ? admin.statusPillOk : admin.statusPillOff}>
          {text ? t("展示中", "Published") : t("未展示", "Hidden")}
        </span>
      </div>
      <form onSubmit={save} aria-busy={pending}>
        <div className={styles.layout}>
          <div className={styles.editor}>
            <div className={styles.line}>
              <label htmlFor="announcement">{t("公告内容", "Announcement text")}</label>
              <span>{content.length} / 300</span>
            </div>
            <textarea className={admin.textarea} id="announcement" name="announcement" value={content}
              maxLength={300} rows={4} disabled={pending} onChange={event => edit(event.target.value)}
              placeholder={t("输入面向所有访客的公告…", "Write a message for all visitors…")} />
          </div>
          <div className={styles.preview}>
            <strong><Icon name="announce" size={16} />{t("公告预览", "Preview")}</strong>
            <p>{visible ? content.trim() : t("首页不显示公告", "No homepage announcement")}</p>
          </div>
        </div>
        <div className={admin.actions}>
          <button className={admin.button} type="submit" disabled={pending || !draft}>
            {pending ? t("保存中…", "Saving…") : t("保存首页公告", "Save announcement")}
          </button>
          <button className={admin.buttonSecondary} type="button" disabled={pending || !draft} onClick={() => edit(text)}>
            {t("还原修改", "Discard changes")}
          </button>
        </div>
      </form>
    </section>
  );
}

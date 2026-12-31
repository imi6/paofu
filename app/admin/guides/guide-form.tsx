"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n";
import { useAdminActionRedirect } from "../admin-action-form";
import { saveGuideAction, type SaveGuideState } from "./actions";
import type { Guide } from "@/lib/guides";
import styles from "../admin.module.css";

interface StationOption {
  id: string;
  name: string;
  publicationStatus: string;
}

interface GuideFormProps {
  guide: Guide | null;
  stations: StationOption[];
  adminPath: string;
}

interface StepDraft {
  title: string;
  body: string;
  imageUrl: string;
}

export function GuideForm({ guide, stations, adminPath }: GuideFormProps) {
  const { t } = useI18n();
  const [state, formAction, pending] = useActionState<SaveGuideState, FormData>(saveGuideAction, { error: "" });
  const navPending = useAdminActionRedirect(state);
  const [mode, setMode] = useState<Guide["mode"]>(guide?.mode ?? "native");
  const [title, setTitle] = useState(guide?.title ?? "");
  const [platform, setPlatform] = useState(guide?.platform ?? "");
  const [model, setModel] = useState(guide?.model ?? "");
  const [summary, setSummary] = useState(guide?.summary ?? "");
  const [publicationStatus, setPublicationStatus] = useState<Guide["publicationStatus"]>(guide?.publicationStatus ?? "published");
  const [stationId, setStationId] = useState(guide?.stationId ?? "");
  const [sortOrder, setSortOrder] = useState(String(guide?.sortOrder ?? 0));
  const [externalUrl, setExternalUrl] = useState(guide?.externalUrl ?? "");
  const [content, setContent] = useState(guide?.content ?? "");
  const [steps, setSteps] = useState<StepDraft[]>(
    guide?.steps.length
      ? guide.steps.map(step => ({ title: step.title, body: step.body, imageUrl: step.imageUrl }))
      : [{ title: "", body: "", imageUrl: "" }],
  );
  const busy = pending || navPending;

  function updateStep(index: number, key: keyof StepDraft, value: string) {
    setSteps(current => current.map((step, i) => (i === index ? { ...step, [key]: value } : step)));
  }

  function moveStep(index: number, offset: number) {
    setSteps(current => {
      const target = index + offset;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  return (
    <form action={formAction} className={styles.card}>
      {guide && <input type="hidden" name="id" value={guide.id} />}
      {guide && <input type="hidden" name="version" value={guide.version} />}
      {state.error && <p className={styles.error} role="alert">{state.error}</p>}
      <div className={styles.grid}>
        <div className={styles.field}>
          <label htmlFor="guide-title">{t("教程标题", "Title")}</label>
          <input id="guide-title" name="title" className={styles.input} value={title} onChange={event => setTitle(event.target.value)} maxLength={160} />
        </div>
        <div className={styles.field}>
          <label htmlFor="guide-platform">{t("平台标识（用于分组，如 cloud / g1 / p8088）", "Platform key (for grouping, e.g. cloud / g1 / p8088)")}</label>
          <input id="guide-platform" name="platform" className={styles.input} value={platform} onChange={event => setPlatform(event.target.value)} maxLength={64} placeholder="p8088" />
        </div>
        <div className={styles.field}>
          <label htmlFor="guide-model">{t("模型名称（可选，如 Gemini / GCP300）", "Model name (optional, e.g. Gemini / GCP300)")}</label>
          <input id="guide-model" name="model" className={styles.input} value={model} onChange={event => setModel(event.target.value)} maxLength={64} />
        </div>
        <div className={styles.field}>
          <label htmlFor="guide-summary">{t("教程简介", "Summary")}</label>
          <input id="guide-summary" name="summary" className={styles.input} value={summary} onChange={event => setSummary(event.target.value)} maxLength={500} />
        </div>
        <div className={styles.field}>
          <label htmlFor="guide-mode">{t("教程类型", "Type")}</label>
          <select id="guide-mode" name="mode" className={styles.select} value={mode} onChange={event => setMode(event.target.value as Guide["mode"])}>
            <option value="native">{t("站内图文教程", "Built-in tutorial")}</option>
            <option value="link">{t("外部链接教程", "External link")}</option>
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor="guide-status">{t("发布状态", "Status")}</label>
          <select id="guide-status" name="publicationStatus" className={styles.select} value={publicationStatus} onChange={event => setPublicationStatus(event.target.value as Guide["publicationStatus"])}>
            <option value="published">{t("已发布", "Published")}</option>
            <option value="draft">{t("草稿", "Draft")}</option>
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor="guide-station">{t("绑定号台（保存即绑定）", "Bind to platform (saved on submit)")}</label>
          <select id="guide-station" name="stationId" className={styles.select} value={stationId} onChange={event => setStationId(event.target.value)}>
            <option value="">{t("不绑定号台（公开展示）", "No platform (shown publicly)")}</option>
            {stations.map(station => (
              <option key={station.id} value={station.id}>
                {station.name || station.id}{station.publicationStatus !== "published" ? t("（未上线）", " (unpublished)") : ""}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor="guide-sort">{t("排序（数字越小越靠前）", "Sort order (smaller first)")}</label>
          <input id="guide-sort" name="sortOrder" className={styles.input} type="number" value={sortOrder} onChange={event => setSortOrder(event.target.value)} />
        </div>
      </div>

      {mode === "link" ? (
        <div className={styles.field}>
          <label htmlFor="guide-url">{t("外部教程链接", "External tutorial URL")}</label>
          <input id="guide-url" name="externalUrl" className={styles.input} type="url" value={externalUrl} onChange={event => setExternalUrl(event.target.value)} maxLength={1024} placeholder="https://" />
        </div>
      ) : (
        <div className={styles.field}>
          <label htmlFor="guide-content">{t("教程正文（可选，显示在步骤前）", "Intro text (optional, shown before steps)")}</label>
          <textarea id="guide-content" name="content" className={styles.textarea} value={content} onChange={event => setContent(event.target.value)} rows={4} maxLength={20000} />
        </div>
      )}

      {mode === "native" && (
        <div>
          <div className={styles.tableHeading}>
            <h3>{t("图文步骤", "Steps")}</h3>
            <button type="button" className={styles.smallButton} onClick={() => setSteps(current => [...current, { title: "", body: "", imageUrl: "" }])}>
              {t("添加步骤", "Add step")}
            </button>
          </div>
          {steps.map((step, index) => (
            <div key={index} className={styles.card}>
              <div className={styles.tableHeading}>
                <strong>{t(`第 ${index + 1} 步`, `Step ${index + 1}`)}</strong>
                <span>
                  <button type="button" className={styles.smallButton} disabled={index === 0} onClick={() => moveStep(index, -1)}>{t("上移", "Up")}</button>{" "}
                  <button type="button" className={styles.smallButton} disabled={index === steps.length - 1} onClick={() => moveStep(index, 1)}>{t("下移", "Down")}</button>{" "}
                  <button type="button" className={styles.smallButton} disabled={steps.length <= 1} onClick={() => setSteps(current => current.filter((_, i) => i !== index))}>{t("删除", "Remove")}</button>
                </span>
              </div>
              <div className={styles.field}>
                <label>{t("步骤标题", "Step title")}</label>
                <input name="stepTitle" className={styles.input} value={step.title} onChange={event => updateStep(index, "title", event.target.value)} maxLength={200} />
              </div>
              <div className={styles.field}>
                <label>{t("步骤正文", "Step body")}</label>
                <textarea name="stepBody" className={styles.textarea} value={step.body} onChange={event => updateStep(index, "body", event.target.value)} rows={3} maxLength={5000} />
              </div>
              <div className={styles.field}>
                <label>{t("图片地址（可选，http/https 或站内 / 路径）", "Image URL (optional, http/https or site / path)")}</label>
                <input name="stepImageUrl" className={styles.input} value={step.imageUrl} onChange={event => updateStep(index, "imageUrl", event.target.value)} maxLength={1024} />
              </div>
            </div>
          ))}
        </div>
      )}

      <div className={styles.actions}>
        <button className={styles.button} type="submit" disabled={busy}>
          {busy ? t("保存中…", "Saving…") : guide ? t("保存教程", "Save tutorial") : t("创建教程", "Create tutorial")}
        </button>
        <Link className={styles.buttonSecondary} href={`${adminPath}/guides`}>{t("返回列表", "Back to list")}</Link>
      </div>
    </form>
  );
}

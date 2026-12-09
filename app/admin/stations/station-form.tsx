"use client";

import { useActionState, useState } from "react";
import type { AdminStation } from "../../../lib/db";
import { stripPackagePlatformName } from "../../../lib/station-package";
import { saveStationAction } from "./actions";
import styles from "../admin.module.css";

interface StationFormProps {
  station: AdminStation | null;
  error?: string;
  adminPath: string;
}

const emptyQuote = () => ({ label: "", amount: "", unitText: "刀", note: "" });
const accountTagOptions: Record<"Claude" | "Gemini" | "OpenAI", string[]> = {
  Claude: ["pro", "max", "team", "5x", "20x"],
  Gemini: ["pro", "ultra", "team", "5x", "20x"],
  OpenAI: ["plus", "pro", "team", "5x", "20x"],
};

const parseAccountTags = (value: string) => value
  .split(/[，,\n]+/)
  .map((tag) => tag.trim())
  .filter(Boolean);

export function StationForm({ station, error, adminPath }: StationFormProps) {
  const [saveState, formAction, isSaving] = useActionState(saveStationAction, { error: "" });
  const [platformTags, setPlatformTags] = useState(station?.platformTags ?? []);
  const [accountTagsText, setAccountTagsText] = useState(station?.accountTags.join(", ") ?? "");
  const [modelTagsText, setModelTagsText] = useState(() => {
    if (station?.platformTags.includes("Gemini") && station.modelTags.length === 0) {
      return "Gemini全模型";
    }
    return station?.modelTags.join(", ") ?? "";
  });
  const [quotes, setQuotes] = useState(
    station?.quotes.length
      ? station.quotes.map(({ label, amount, unitText, note }) => ({ label, amount, unitText, note }))
      : [emptyQuote()],
  );
  const availableAccountTags = Array.from(new Set(
    platformTags.flatMap((platform) => accountTagOptions[platform]),
  ));

  return (
    <section className={styles.card} id="station-editor">
      <h2>{station ? `编辑${station.name}` : "新增号台"}</h2>
      {(saveState.error || error) && (
        <p className={styles.error} role="alert">{saveState.error || error}</p>
      )}
      <form action={formAction}>
        <input type="hidden" name="id" value={station?.id ?? ""} />
        <input type="hidden" name="version" value={station?.version ?? ""} />

        <fieldset className={styles.field}>
          <legend className={styles.label}>平台分组</legend>
          <div className={styles.checkGroup}>
            {(["Claude", "Gemini", "OpenAI"] as const).map((platform) => (
              <label className={styles.check} key={platform}>
                <input
                  type="checkbox"
                  name="platformTags"
                  value={platform}
                  checked={platformTags.includes(platform)}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    setPlatformTags((current) => checked
                      ? [...current, platform]
                      : current.filter((item) => item !== platform));

                    if (platform === "Gemini" && checked) {
                      setModelTagsText("Gemini全模型");
                    }
                  }}
                />
                {platform}
              </label>
            ))}
          </div>
          <span className={styles.muted}>可多选，访客可按平台分组筛选。</span>
        </fieldset>

        <div className={styles.grid}>
          <div className={styles.field}>
            <label htmlFor="station-name">展示名称</label>
            <input className={styles.input} id="station-name" name="name" maxLength={40} defaultValue={station?.name ?? ""} placeholder="例如：号台11" />
          </div>
          <div className={styles.field}>
            <label htmlFor="station-order">排序值</label>
            <input className={styles.input} id="station-order" name="sortOrder" type="number" min="0" max="100000" defaultValue={station?.sortOrder ?? 0} />
          </div>
        </div>

        <div className={styles.field}>
          <label htmlFor="station-website">访问网址（选填）</label>
          <input className={styles.input} id="station-website" name="websiteUrl" type="url" maxLength={500} defaultValue={station?.websiteUrl ?? ""} placeholder="https://example.com" />
          <span className={styles.muted}>填写后会在公开号台卡片和详情页显示。</span>
        </div>

        <fieldset className={styles.field}>
          <legend className={styles.label}>业务类型</legend>
          <div className={styles.checkGroup}>
            <label className={styles.check}><input type="checkbox" name="serviceTypes" value="coding" defaultChecked={station?.serviceTypes.includes("coding")} />Coding</label>
            <label className={styles.check}><input type="checkbox" name="serviceTypes" value="distillation" defaultChecked={station?.serviceTypes.includes("distillation")} />蒸馏</label>
          </div>
        </fieldset>

        <div className={styles.field}>
          <label htmlFor="model-description">模型说明</label>
          <textarea className={styles.textarea} id="model-description" name="modelDescription" maxLength={300} defaultValue={station?.modelDescription ?? ""} placeholder="保留主次、系列和数量说明" />
        </div>
        <div className={styles.field}>
          <label htmlFor="model-tags">模型筛选标签</label>
          <input className={styles.input} id="model-tags" name="modelTags" value={modelTagsText} onChange={(event) => setModelTagsText(event.currentTarget.value)} placeholder="OP, F5" />
          <span className={styles.muted}>用逗号分开，仅填写已核对的标签。</span>
        </div>
        <div className={styles.field}>
          <label htmlFor="account-tags">套餐标签（选填）</label>
          <input
            className={styles.input}
            id="account-tags"
            name="accountTags"
            value={accountTagsText}
            onChange={(event) => setAccountTagsText(event.currentTarget.value)}
            placeholder="点击套餐快捷项，或手动输入标签"
          />
          <div className={styles.accountTagOptions} role="group" aria-label="套餐快捷选择">
            {availableAccountTags.length > 0 ? (
              <div className={styles.accountTagPlatform}>
                <span>快捷选择</span>
                {availableAccountTags.map((tag) => {
                  const selected = parseAccountTags(accountTagsText)
                    .some((item) => item.toLowerCase() === tag.toLowerCase());
                  return (
                    <button
                      className={styles.accountTagButton}
                      type="button"
                      key={tag}
                      aria-pressed={selected}
                      onClick={() => {
                        const tags = parseAccountTags(accountTagsText);
                        const matchingTag = tags.find((item) => item.toLowerCase() === tag.toLowerCase());
                        setAccountTagsText(matchingTag
                          ? tags.filter((item) => item !== matchingTag).join(", ")
                          : [...tags, tag].join(", "));
                      }}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            ) : <span className={styles.muted}>先选择平台分组，显示对应套餐快捷项。</span>}
          </div>
          <span className={styles.muted}>可点选套餐简称，也可手动输入；多个标签用逗号分隔。</span>
        </div>
        <div className={styles.field}>
          <label htmlFor="requirements">套餐（选填）</label>
          <textarea className={styles.textarea} id="requirements" name="requirementText" maxLength={300} defaultValue={station ? stripPackagePlatformName(station) : ""} placeholder="可填写套餐说明，套餐说明和标签都留空时显示全模型" />
        </div>

        <div className={styles.field}>
          <span className={styles.label}>报价</span>
          {quotes.map((quote, index) => (
            <div className={styles.quoteEditor} key={`quote-${index}`}>
              <div className={styles.field}>
                <label htmlFor={`quote-label-${index}`}>报价名称</label>
                <input className={styles.input} id={`quote-label-${index}`} name="quoteLabel" maxLength={40} defaultValue={quote.label} placeholder="单价或F、O" />
              </div>
              <div className={styles.field}>
                <label htmlFor={`quote-amount-${index}`}>金额</label>
                <div className={styles.quoteAmountField}>
                  <input className={styles.input} id={`quote-amount-${index}`} name="quoteAmount" inputMode="decimal" defaultValue={quote.amount} placeholder="1.9" />
                  <span>/ {quote.unitText || "刀"}</span>
                </div>
              </div>
              <div className={styles.field}>
                <label htmlFor={`quote-note-${index}`}>报价说明</label>
                <input className={styles.input} id={`quote-note-${index}`} name="quoteNote" maxLength={200} defaultValue={quote.note} placeholder="可选" />
              </div>
              <button
                className={styles.buttonDanger}
                type="button"
                onClick={() => setQuotes((current) => current.length > 1 ? current.filter((_, itemIndex) => itemIndex !== index) : current)}
                aria-label={`删除第${index + 1}条报价`}
              >删除</button>
            </div>
          ))}
          <button className={styles.buttonSecondary} type="button" onClick={() => setQuotes((current) => current.length < 20 ? [...current, emptyQuote()] : current)}>增加一条报价</button>
        </div>

        <div className={styles.grid}>
          <fieldset className={`${styles.field} ${styles.choiceField}`}>
            <legend className={styles.label}>当前收量状态</legend>
            <div className={styles.choiceGroup}>
              {[
                ["unknown", "待确认"],
                ["collecting", "收量中"],
                ["paused", "暂停"],
                ["full", "已满"],
              ].map(([value, label]) => (
                <label className={styles.choiceOption} key={value}>
                  <input
                    type="radio"
                    name="collectionStatus"
                    value={value}
                    defaultChecked={(station?.collectionStatus ?? "unknown") === value}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className={`${styles.field} ${styles.choiceField}`}>
            <legend className={styles.label}>发布状态</legend>
            <div className={styles.choiceGroup}>
              {[
                ["draft", "草稿"],
                ["published", "已发布"],
                ["archived", "已归档"],
              ].map(([value, label]) => (
                <label className={styles.choiceOption} key={value}>
                  <input
                    type="radio"
                    name="publicationStatus"
                    value={value}
                    defaultChecked={(station?.publicationStatus ?? "draft") === value}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>

        <div className={styles.field}>
          <label htmlFor="public-note">公开备注</label>
          <textarea className={styles.textarea} id="public-note" name="publicNote" maxLength={500} defaultValue={station?.publicNote ?? ""} placeholder="访客可见的补充说明" />
        </div>
        <label className={styles.check}>
          <input type="checkbox" name="isPinned" defaultChecked={station?.isPinned ?? false} />在同状态号台中置顶
        </label>

        <p className={styles.muted}>发布需要填写模型筛选标签和有效报价，并确认当前收量状态。套餐说明和套餐标签均可留空；两者都留空时前台显示“全模型”。</p>
        <div className={styles.actions}>
          <button className={styles.button} type="submit" disabled={isSaving}>
            {isSaving ? "保存中…" : "保存号台"}
          </button>
          <a className={styles.buttonSecondary} href={adminPath + "/stations"}>返回列表</a>
        </div>
      </form>
    </section>
  );
}

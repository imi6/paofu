"use client";

import { useActionState, useState } from "react";
import { useI18n } from "@/components/i18n";
import { serviceLabel, statusLabel } from "@/lib/catalog";
import { displayUnit, localizeMessage } from "@/lib/i18n";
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
  const { locale, t } = useI18n();
  const [saveState, formAction, isSaving] = useActionState(saveStationAction, { error: "" });
  const message = saveState.error || error;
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
      <h2>{station ? t(`编辑${station.name}`, `Edit ${station.name}`) : t("新增号台", "Add platform")}</h2>
      {message && (
        <p className={styles.error} role="alert">{localizeMessage(message, locale)}</p>
      )}
      <form action={formAction}>
        <input type="hidden" name="id" value={station?.id ?? ""} />
        <input type="hidden" name="version" value={station?.version ?? ""} />

        <fieldset className={styles.field}>
          <legend className={styles.label}>{t("平台分组", "Platform groups")}</legend>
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
          <span className={styles.muted}>{t("可多选，访客可按平台分组筛选。", "Select one or more groups. Visitors can filter by platform group.")}</span>
        </fieldset>

        <div className={styles.grid}>
          <div className={styles.field}>
            <label htmlFor="station-name">{t("展示名称", "Display name")}</label>
            <input className={styles.input} id="station-name" name="name" maxLength={40} defaultValue={station?.name ?? ""} placeholder={t("例如：号台11", "e.g. Platform 11")} />
          </div>
          <div className={styles.field}>
            <label htmlFor="station-order">{t("排序值", "Sort order")}</label>
            <input className={styles.input} id="station-order" name="sortOrder" type="number" min="0" max="100000" defaultValue={station?.sortOrder ?? 0} />
          </div>
        </div>

        <div className={styles.field}>
          <label htmlFor="station-website">{t("访问网址（选填）", "Website URL (optional)")}</label>
          <input className={styles.input} id="station-website" name="websiteUrl" type="url" maxLength={500} defaultValue={station?.websiteUrl ?? ""} placeholder="https://example.com" />
          <span className={styles.muted}>{t("填写后会在公开号台卡片和详情页显示。", "The link will appear on the public platform card and details page.")}</span>
        </div>

        <fieldset className={styles.field}>
          <legend className={styles.label}>{t("业务类型", "Service type")}</legend>
          <div className={styles.checkGroup}>
            <label className={styles.check}><input type="checkbox" name="serviceTypes" value="coding" defaultChecked={station?.serviceTypes.includes("coding")} />{serviceLabel("coding", locale)}</label>
            <label className={styles.check}><input type="checkbox" name="serviceTypes" value="distillation" defaultChecked={station?.serviceTypes.includes("distillation")} />{serviceLabel("distillation", locale)}</label>
          </div>
        </fieldset>

        <div className={styles.field}>
          <label htmlFor="model-tags">{t("模型筛选标签", "Model filter tags")}</label>
          <input className={styles.input} id="model-tags" name="modelTags" value={modelTagsText} onChange={(event) => setModelTagsText(event.currentTarget.value)} placeholder="OP, F5" />
          <span className={styles.muted}>{t("用逗号分开，仅填写已核对的标签。", "Enter only verified tags, separated by commas.")}</span>
        </div>
        <div className={styles.field}>
          <label htmlFor="account-tags">{t("套餐标签（选填）", "Plan tags (optional)")}</label>
          <input
            className={styles.input}
            id="account-tags"
            name="accountTags"
            value={accountTagsText}
            onChange={(event) => setAccountTagsText(event.currentTarget.value)}
            placeholder={t("点击套餐快捷项，或手动输入标签", "Choose a preset or enter tags manually")}
          />
          <div className={styles.accountTagOptions} role="group" aria-label={t("套餐快捷选择", "Plan tag presets")}>
            {availableAccountTags.length > 0 ? (
              <div className={styles.accountTagPlatform}>
                <span>{t("快捷选择", "Presets")}</span>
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
            ) : <span className={styles.muted}>{t("先选择平台分组，显示对应套餐快捷项。", "Select a platform group to see its plan presets.")}</span>}
          </div>
          <span className={styles.muted}>{t("可点选套餐简称，也可手动输入；多个标签用逗号分隔。", "Select a plan abbreviation or enter your own tags, separated by commas.")}</span>
        </div>
        <div className={styles.field}>
          <label htmlFor="requirements">{t("套餐（选填）", "Plan (optional)")}</label>
          <textarea className={styles.textarea} id="requirements" name="requirementText" maxLength={300} defaultValue={station ? stripPackagePlatformName(station) : ""} placeholder={t("可填写套餐说明，套餐说明和标签都留空时显示全模型", "Describe the plan or leave both description and tags blank to show “All models”.")} />
        </div>

        <div className={styles.field}>
          <span className={styles.label}>{t("报价", "Quotes")}</span>
          {quotes.map((quote, index) => (
            <div className={styles.quoteEditor} key={`quote-${index}`}>
              <div className={styles.field}>
                <label htmlFor={`quote-label-${index}`}>{t("报价名称", "Quote name")}</label>
                <input className={styles.input} id={`quote-label-${index}`} name="quoteLabel" maxLength={40} defaultValue={quote.label} placeholder={t("单价或F、O", "Unit price, F or O")} />
              </div>
              <div className={styles.field}>
                <label htmlFor={`quote-amount-${index}`}>{t("金额", "Amount")}</label>
                <div className={styles.quoteAmountField}>
                  <input className={styles.input} id={`quote-amount-${index}`} name="quoteAmount" inputMode="decimal" defaultValue={quote.amount} placeholder="1.9" />
                  <span>/ {displayUnit(quote.unitText || "刀", locale)}</span>
                </div>
              </div>
              <div className={styles.field}>
                <label htmlFor={`quote-note-${index}`}>{t("报价说明", "Quote notes")}</label>
                <input className={styles.input} id={`quote-note-${index}`} name="quoteNote" maxLength={200} defaultValue={quote.note} placeholder={t("可选", "Optional")} />
              </div>
              <button
                className={styles.buttonDanger}
                type="button"
                onClick={() => setQuotes((current) => current.length > 1 ? current.filter((_, itemIndex) => itemIndex !== index) : current)}
                aria-label={t(`删除第${index + 1}条报价`, `Delete quote ${index + 1}`)}
              >{t("删除", "Delete")}</button>
            </div>
          ))}
          <button className={styles.buttonSecondary} type="button" onClick={() => setQuotes((current) => current.length < 20 ? [...current, emptyQuote()] : current)}>{t("增加一条报价", "Add quote")}</button>
          <label className={styles.check}>
            <input type="checkbox" name="instantSettlement" defaultChecked={station?.instantSettlement ?? false} />
            {t("在报价右侧显示“随时结算”", "Show “Instant settlement” next to quotes")}
          </label>
        </div>

        <div className={styles.grid}>
          <fieldset className={`${styles.field} ${styles.choiceField}`}>
            <legend className={styles.label}>{t("当前收量状态", "Current intake status")}</legend>
            <div className={styles.choiceGroup}>
              {(["unknown", "collecting", "paused", "full"] as const).map((value) => (
                <label className={styles.choiceOption} key={value}>
                  <input
                    type="radio"
                    name="collectionStatus"
                    value={value}
                    defaultChecked={(station?.collectionStatus ?? "unknown") === value}
                  />
                  <span>{statusLabel(value, locale)}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className={`${styles.field} ${styles.choiceField}`}>
            <legend className={styles.label}>{t("发布状态", "Publication status")}</legend>
            <div className={styles.choiceGroup}>
              {[
                ["draft", t("草稿", "Draft")],
                ["published", t("已发布", "Published")],
                ["archived", t("已归档", "Archived")],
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
          <label htmlFor="public-note">{t("公开备注", "Public notes")}</label>
          <textarea className={styles.textarea} id="public-note" name="publicNote" maxLength={500} defaultValue={station?.publicNote ?? ""} placeholder={t("访客可见的补充说明", "Additional information for visitors")} />
        </div>
        <label className={styles.check}>
          <input type="checkbox" name="isPinned" defaultChecked={station?.isPinned ?? false} />{t("在同状态号台中置顶", "Pin above other platforms with the same status")}
        </label>

        <p className={styles.muted}>{t(
          "发布需要填写模型筛选标签和有效报价，并确认当前收量状态。套餐说明和套餐标签均可留空；两者都留空时前台显示“全模型”。",
          "To publish, enter model filter tags and a valid quote, then confirm the current intake status. The plan description and tags are optional. If both are blank, visitors will see “All models”.",
        )}</p>
        <div className={styles.actions}>
          <button className={styles.button} type="submit" disabled={isSaving}>
            {isSaving ? t("保存中…", "Saving…") : t("保存号台", "Save platform")}
          </button>
          <a className={styles.buttonSecondary} href={adminPath + "/stations"}>{t("返回列表", "Back to list")}</a>
        </div>
      </form>
    </section>
  );
}

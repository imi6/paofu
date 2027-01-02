"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n";
import { FeedbackNotice } from "@/components/feedback-popup";
import { ICON_ACCEPT, prepareIcon } from "@/components/prepare-icon";
import { StationMark } from "@/components/station-mark";
import { serviceLabel, statusLabel } from "@/lib/catalog";
import { displayUnit, localizeMessage } from "@/lib/i18n";
import type { AdminStation } from "../../../lib/db";
import type { StationIconSource } from "@/lib/station-icons";
import type { PlatformGroupPreset } from "@/lib/types";
import type { PriceMeter } from "@/lib/usage-meters";
import { stripPackagePlatformName } from "../../../lib/station-package";
import { useAdminActionRedirect } from "../admin-action-form";
import { saveStationAction, saveStationIconAction, type SaveStationState } from "./actions";
import styles from "../admin.module.css";

interface StationFormProps {
  station: AdminStation | null;
  meters: PriceMeter[];
  platformGroupPresets: PlatformGroupPreset[];
  error?: string;
  adminPath: string;
}

const emptyQuote = () => ({ id: "", label: "", amount: "", unitText: "刀", note: "" });
function priceKey(value: string) {
  const [whole, decimal = ""] = value.trim().split(".");
  return `${whole.replace(/^0+(?=\d)/, "")}.${decimal.padEnd(4, "0")}`;
}

const parseAccountTags = (value: string) => value
  .split(/[，,\n]+/)
  .map((tag) => tag.trim())
  .filter(Boolean);

export function StationForm({ station, meters, platformGroupPresets, error, adminPath }: StationFormProps) {
  const { locale, t } = useI18n();
  const [saveState, formAction, isSaving] = useActionState<SaveStationState, FormData>(saveStationAction, { error: "" });
  const navPending = useAdminActionRedirect(saveState);
  const busy = isSaving || navPending;
  const message = saveState.error || error;
  const [platformTags, setPlatformTags] = useState(station?.platformTags ?? []);
  const [nameText, setNameText] = useState(station?.name ?? "");
  const [websiteUrlText, setWebsiteUrlText] = useState(station?.websiteUrl ?? "");
  const [iconUrl, setIconUrl] = useState<string | null>(station?.iconUrl ?? null);
  const [iconSource, setIconSource] = useState<StationIconSource | null>(station?.iconSource ?? null);
  const [iconSourceUrl, setIconSourceUrl] = useState(station?.iconSourceUrl ?? "");
  const [iconUrlText, setIconUrlText] = useState(station?.iconSourceUrl ?? "");
  const [pendingIconFile, setPendingIconFile] = useState<File | null>(null);
  const [pendingIconUrl, setPendingIconUrl] = useState<string | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [iconNotice, setIconNotice] = useState("");
  const [iconError, setIconError] = useState("");
  const [iconBusy, startIconTransition] = useTransition();
  const [saveSubmitting, startSaveTransition] = useTransition();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [accountTagsText, setAccountTagsText] = useState(station?.accountTags.join(", ") ?? "");

  useEffect(() => {
    return () => {
      if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    };
  }, [pendingPreviewUrl]);

  async function handleIconUpload(file: File) {
    setIconError("");
    setIconNotice("");
    let prepared: File;
    try {
      prepared = await prepareIcon(file);
    } catch (err) {
      setIconError(err instanceof Error ? err.message : t("无法读取图标文件。", "Could not read icon file."));
      return;
    }

    if (!station?.id) {
      if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
      const preview = URL.createObjectURL(prepared);
      setPendingIconFile(prepared);
      setPendingIconUrl(null);
      setPendingPreviewUrl(preview);
      setIconSource("custom");
      setIconSourceUrl("");
      setIconNotice(t("已选择自定义图标，保存号台后生效。", "Custom icon selected. Save the platform to apply it."));
      return;
    }

    startIconTransition(async () => {
      const payload = new FormData();
      payload.set("stationId", station.id);
      payload.set("mode", "custom");
      payload.set("image", prepared);
      const result = await saveStationIconAction(payload);
      if (result.redirectTo) {
        window.location.assign(result.redirectTo);
        return;
      }
      if (result.error) {
        setIconError(localizeMessage(result.error, locale));
        return;
      }
      setIconUrl(result.url ?? null);
      setIconSource(result.source ?? "custom");
      setIconSourceUrl("");
      setIconUrlText("");
      setIconNotice(localizeMessage(result.message ?? "已保存自定义图标。", locale));
    });
  }

  function handleCustomIconUrl() {
    setIconError("");
    setIconNotice("");
    const targetUrl = iconUrlText.trim();
    if (!targetUrl) {
      setIconError(t("请填写图标图片网址。", "Enter an icon image URL."));
      return;
    }
    if (!station?.id) {
      if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
      setPendingIconFile(null);
      setPendingPreviewUrl(null);
      setPendingIconUrl(targetUrl);
      setIconSource("custom");
      setIconSourceUrl(targetUrl);
      setIconNotice(t("已填写自定义图标网址，保存号台后抓取并生效。", "Custom icon URL saved. It will be fetched and applied when you save the platform."));
      return;
    }
    startIconTransition(async () => {
      const payload = new FormData();
      payload.set("stationId", station.id);
      payload.set("mode", "customUrl");
      payload.set("iconUrl", targetUrl);
      const result = await saveStationIconAction(payload);
      if (result.redirectTo) {
        window.location.assign(result.redirectTo);
        return;
      }
      if (result.error) {
        setIconError(localizeMessage(result.error, locale));
        return;
      }
      setIconUrl(result.url ?? null);
      setIconSource(result.source ?? "custom");
      setIconSourceUrl(targetUrl);
      setIconNotice(localizeMessage(result.message ?? "已从图标网址保存自定义图标。", locale));
    });
  }

  function handleAutoFetchIcon() {
    setIconError("");
    setIconNotice("");
    const targetUrl = websiteUrlText.trim();
    if (!targetUrl) {
      setIconError(t("请先在上方填写访问网址后再自动抓取图标。", "Enter a website URL above before auto-fetching."));
      return;
    }
    if (!station?.id) {
      if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
      setPendingIconFile(null);
      setPendingIconUrl(null);
      setPendingPreviewUrl(null);
      setIconSource(null);
      setIconSourceUrl("");
      setIconNotice(t("保存号台时将自动从访问网址抓取官网图标。", "The icon will be fetched from the website URL when you save."));
      return;
    }
    startIconTransition(async () => {
      const payload = new FormData();
      payload.set("stationId", station.id);
      payload.set("mode", "auto");
      payload.set("websiteUrl", targetUrl);
      const result = await saveStationIconAction(payload);
      if (result.redirectTo) {
        window.location.assign(result.redirectTo);
        return;
      }
      if (result.error) {
        setIconError(localizeMessage(result.error, locale));
        return;
      }
      setIconUrl(result.url ?? null);
      setIconSource(result.source ?? "auto");
      setIconSourceUrl(targetUrl);
      setIconUrlText("");
      setIconNotice(localizeMessage(result.message ?? "已自动抓取官网图标。", locale));
    });
  }

  function handleResetIcon() {
    setIconError("");
    setIconNotice("");
    if (!station?.id) {
      if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
      setPendingIconFile(null);
      setPendingIconUrl(null);
      setPendingPreviewUrl(null);
      setIconSource(null);
      setIconSourceUrl("");
      setIconUrlText("");
      setIconNotice(t("已清除待上传图标。", "Cleared selected icon."));
      return;
    }
    startIconTransition(async () => {
      const payload = new FormData();
      payload.set("stationId", station.id);
      payload.set("mode", "reset");
      const result = await saveStationIconAction(payload);
      if (result.redirectTo) {
        window.location.assign(result.redirectTo);
        return;
      }
      if (result.error) {
        setIconError(localizeMessage(result.error, locale));
        return;
      }
      setIconUrl(null);
      setIconSource(null);
      setIconSourceUrl("");
      setIconUrlText("");
      setIconNotice(localizeMessage(result.message ?? "已恢复默认图标。", locale));
    });
  }

  const effectivePreviewUrl = pendingPreviewUrl ?? pendingIconUrl ?? iconUrl;
  const formBusy = busy || saveSubmitting;
  const [modelTagsText, setModelTagsText] = useState(() => {
    if (station?.platformTags.includes("Gemini") && station.modelTags.length === 0) {
      return "Gemini全模型";
    }
    return station?.modelTags.join(", ") ?? "";
  });
  const [quotes, setQuotes] = useState(
    station?.quotes.length
      ? station.quotes.map(({ id, label, amount, unitText, note }) => ({ id, label, amount, unitText, note }))
      : [emptyQuote()],
  );
  const presetTagsByName = new Map(platformGroupPresets.map(group => [group.name, group.tags]));
  const platformOptions = Array.from(new Set([
    ...platformGroupPresets.map(group => group.name),
    ...(station?.platformTags ?? []),
  ]));
  const availableAccountTags = Array.from(new Set(
    platformTags.flatMap((platform) => presetTagsByName.get(platform) ?? []),
  ));

  return (
    <section className={styles.card} id="station-editor">
      <h2>{station ? t(`编辑${station.name}`, `Edit ${station.name}`) : t("新增号台", "Add platform")}</h2>
      {message && (
        <FeedbackNotice tone="error" message={localizeMessage(message, locale)} triggerKey={saveState.seq} />
      )}
      <form
        action={(fd) => {
          if (!station?.id && pendingIconFile) {
            fd.set("iconAction", "custom");
            fd.set("iconImage", pendingIconFile);
          } else if (!station?.id && pendingIconUrl) {
            fd.set("iconAction", "customUrl");
            fd.set("iconUrl", pendingIconUrl);
          }
          startSaveTransition(() => {
            formAction(fd);
          });
        }}
      >
        <input type="hidden" name="id" value={station?.id ?? ""} />
        <input type="hidden" name="version" value={station?.version ?? ""} />
        <input type="hidden" name="aliasesRevision" value={station?.aliasesRevision ?? 0} />

        <fieldset className={styles.field}>
          <legend className={styles.label}>{t("平台分组", "Platform groups")}</legend>
          <div className={styles.checkGroup}>
            {platformOptions.map((platform) => (
              <label className={styles.check} key={platform}>
                <input
                  type="radio"
                  name="platformTags"
                  value={platform}
                  checked={platformTags[0] === platform}
                  onChange={(event) => {
                    setPlatformTags([platform]);
                    if (platform === "Gemini") {
                      setModelTagsText("Gemini全模型");
                    }
                  }}
                />
                {platform}
              </label>
            ))}
          </div>
          <span className={styles.muted}>
            {t("每个号台选择一个分组，访客可按分组筛选。", "Choose one group per platform. Visitors can filter by group.")}{" "}
            <Link href={`${adminPath}/settings?tab=platformGroups`}>{t("管理平台分组", "Manage platform groups")}</Link>
          </span>
        </fieldset>

        <div className={styles.grid}>
          <div className={styles.field}>
            <label htmlFor="station-name">{t("展示名称", "Display name")}</label>
            <input className={styles.input} id="station-name" name="name" maxLength={40} value={nameText} onChange={e => setNameText(e.currentTarget.value)} placeholder={t("例如：号台11", "e.g. Platform 11")} />
          </div>
          <div className={styles.field}>
            <label htmlFor="station-order">{t("排序值", "Sort order")}</label>
            <input className={styles.input} id="station-order" name="sortOrder" type="number" min="0" max="100000" defaultValue={station?.sortOrder ?? 0} />
          </div>
        </div>

        <div className={styles.field}>
          <label htmlFor="station-aliases">{t("搜索别名", "Search aliases")}</label>
          <textarea className={styles.textarea} id="station-aliases" name="aliases" rows={2} defaultValue={station?.aliases.join(", ") ?? ""} />
          <span className={styles.muted}>{t("别名会公开用于搜索。用逗号或换行分隔，最多 20 个，每个不超过 40 个字符。", "Aliases are public and searchable. Separate them with commas or line breaks. Add up to 20 aliases, 40 characters each.")}</span>
        </div>

        <div className={styles.field}>
          <label htmlFor="station-website">{t("访问网址（选填）", "Website URL (optional)")}</label>
          <input className={styles.input} id="station-website" name="websiteUrl" type="url" maxLength={500} value={websiteUrlText} onChange={e => setWebsiteUrlText(e.currentTarget.value)} placeholder="https://example.com" />
          <span className={styles.muted}>{t("填写后会在公开号台卡片和详情页显示，保存时如未上传自定义图标会自动抓取官网图标。", "Displayed on public platform cards and details. If no custom icon is uploaded, the site favicon is fetched automatically on save.")}</span>
        </div>

        <div className={styles.field}>
          <span className={styles.label}>{t("号台图标（支持自定义或自动抓取）", "Platform icon (custom or auto-fetch)")}</span>
          <div className={styles.stationIconBox}>
            <StationMark
              name={nameText || station?.name || "P"}
              platform={platformTags[0]}
              iconUrl={effectivePreviewUrl}
              size={44}
            />
            <div className={styles.stationIconMeta}>
              <div className={styles.stationIconHeader}>
                <strong>
                  {iconSource === "custom"
                    ? iconSourceUrl ? t("自定义图标（网址）", "Custom icon (URL)") : t("自定义图标", "Custom icon")
                    : iconSource === "auto"
                      ? t("自动抓取自官网", "Auto-fetched from website")
                      : t("默认分组图标", "Default group icon")}
                </strong>
                <span className={styles.muted}>
                  {t("支持 PNG / JPEG / WebP / ICO / SVG，自动裁剪为 256×256 PNG，全站统一显示。", "PNG, JPEG, WebP, ICO or SVG normalized to 256×256 PNG and shown wherever this platform appears.")}
                </span>
                {iconSource === "custom" && iconSourceUrl && (
                  <span className={styles.muted}>{t("图标来源：", "Icon source: ")}{iconSourceUrl}</span>
                )}
              </div>
              <div className={styles.stationIconUrlRow}>
                <input
                  className={styles.input}
                  type="url"
                  inputMode="url"
                  maxLength={500}
                  aria-label={t("自定义图标网址", "Custom icon URL")}
                  placeholder={t("自定义图标图片网址，例如 https://example.com/icon.png", "Custom icon image URL, e.g. https://example.com/icon.png")}
                  value={iconUrlText}
                  onChange={(event) => setIconUrlText(event.currentTarget.value)}
                  disabled={iconBusy || formBusy}
                />
                <button
                  type="button"
                  className={styles.smallButton}
                  disabled={iconBusy || formBusy || !iconUrlText.trim()}
                  onClick={handleCustomIconUrl}
                >
                  {t("使用图标网址", "Use icon URL")}
                </button>
              </div>
              <div className={styles.stationIconButtons}>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ICON_ACCEPT}
                  className={styles.hiddenFileInput}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    if (file) void handleIconUpload(file);
                  }}
                />
                <button
                  type="button"
                  className={styles.smallButton}
                  disabled={iconBusy || formBusy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {iconBusy ? t("处理中…", "Working…") : t("上传自定义图标", "Upload custom icon")}
                </button>
                <button
                  type="button"
                  className={styles.smallButton}
                  disabled={iconBusy || formBusy || !websiteUrlText.trim()}
                  onClick={handleAutoFetchIcon}
                >
                  {t("自动抓取官网图标", "Auto-fetch favicon")}
                </button>
                {(effectivePreviewUrl || iconSource) && (
                  <button
                    type="button"
                    className={styles.smallButton}
                    disabled={iconBusy || formBusy}
                    onClick={handleResetIcon}
                  >
                    {t("恢复默认", "Reset to default")}
                  </button>
                )}
              </div>
              {iconNotice && <FeedbackNotice tone="success" message={iconNotice} />}
              {iconError && <FeedbackNotice tone="error" message={iconError} />}
            </div>
          </div>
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
          <span className={styles.muted}>{t("以“刀”为单位的报价同时作为会员结算单价（人民币 / 1 USD 额度），调价时会按会员当前总额记录分界。", "Quotes in 刀 (USD) also set the member settlement price (CNY per 1 USD quota); price changes record boundaries at each member's current total.")}</span>
          {quotes.map((quote, index) => (
            <div className={styles.quoteEditor} key={`quote-${index}`}>
              <input type="hidden" name="quoteId" value={quote.id}/>
              <div className={styles.field}>
                <label htmlFor={`quote-label-${index}`}>{t("报价名称", "Quote name")}</label>
                <input className={styles.input} id={`quote-label-${index}`} name="quoteLabel" maxLength={40} value={quote.label} onChange={e => setQuotes(items => items.map((q, i) => i === index ? { ...q, label: e.target.value } : q))} placeholder={t("单价或F、O", "Unit price, F or O")} />
              </div>
              <div className={styles.field}>
                <label htmlFor={`quote-amount-${index}`}>{t("金额", "Amount")}</label>
                <div className={styles.quoteAmountField}>
                  <input className={styles.input} id={`quote-amount-${index}`} name="quoteAmount" inputMode="decimal" value={quote.amount} onChange={e => setQuotes(items => items.map((q, i) => i === index ? { ...q, amount: e.target.value } : q))} placeholder="1.9" />
                  <span>/ {displayUnit(quote.unitText || "刀", locale)}</span>
                </div>
              </div>
              <div className={styles.field}>
                <label htmlFor={`quote-note-${index}`}>{t("报价说明", "Quote notes")}</label>
                <input className={styles.input} id={`quote-note-${index}`} name="quoteNote" maxLength={200} value={quote.note} onChange={e => setQuotes(items => items.map((q, i) => i === index ? { ...q, note: e.target.value } : q))} placeholder={t("可选", "Optional")} />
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
          {meters.length > 0 && <fieldset className={styles.field}>
            <legend className={styles.label}>{t("调价分界读数", "Price change readings")}</legend>
            <p className={styles.muted}>{t("调价前自动读取累计量；手工表请填写调价时的实际累计量。分界前按原价，之后按新价。待核或缺少读数时不调价。", "Automatic meters refresh before repricing. Enter the actual cumulative reading for each affected manual meter. Unresolved readings block the price change.")}</p>
            {meters.map(meter => {
              const quote = quotes.find(q => q.label.trim() === meter.quoteLabel && q.unitText === meter.unitText);
              if (!quote || priceKey(quote.amount) === priceKey(meter.amount)) return null;
              return <label className={styles.field} key={meter.id}>
                <span>{meter.memberName} · {meter.quoteLabel || t("默认报价", "Default quote")} · ¥{meter.amount} → ¥{quote.amount}</span>
                <span className={styles.muted}>{t("上次累计", "Last total")} {meter.last} {displayUnit(meter.unitText, locale)} · {meter.day}</span>
                {meter.source === "manual" ? <>
                  <input type="hidden" name={`usage-revision:${meter.id}`} value={meter.revision}/>
                  <input className={styles.input} name={`usage:${meter.id}`} required inputMode="decimal" maxLength={14} autoComplete="off" placeholder={t("此刻累计量，不是增量", "Current total, not the delta")} />
                </> :
                  <span>{t("保存时自动采样", "Read automatically on save")}</span>}
              </label>;
            })}
            <a className={styles.buttonSecondary} href={`${adminPath}/usage`}>{t("管理跑量", "Manage usage")}</a>
          </fieldset>}
          <label className={styles.check}>
            <input type="checkbox" name="instantSettlement" defaultChecked={station?.instantSettlement ?? false} />
            {t("在报价右侧显示“随时结算”", "Show “Instant settlement” next to quotes")}
          </label>
        </div>

        <fieldset className={`${styles.field} ${styles.choiceField}`}>
          <legend className={styles.label}>{t("结算周期（必填）", "Settlement cycle (required)")}</legend>
          <div className={styles.choiceGroup}>
            {([
              ["d0", t("D+0（当日结算）", "D+0 (same day)")],
              ["t1", t("T+1（次日结算）", "T+1 (next day)")],
            ] as const).map(([value, label]) => (
              <label className={styles.choiceOption} key={value}>
                <input
                  type="radio"
                  name="settlementCycle"
                  value={value}
                  required
                  defaultChecked={(station?.settlementCycle ?? "d0") === value}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>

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
          <button className={styles.button} type="submit" disabled={formBusy || iconBusy} aria-busy={formBusy}>
            {formBusy ? t("保存中…", "Saving…") : t("保存号台", "Save platform")}
          </button>
          <Link className={styles.buttonSecondary} href={adminPath + "/stations"}>{t("返回列表", "Back to list")}</Link>
        </div>
      </form>
    </section>
  );
}

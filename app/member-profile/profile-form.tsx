"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { InlineIcon } from "@/components/portal-icons";
import { useI18n } from "@/components/i18n";
import { localizeMessage } from "@/lib/i18n";
import type { QrChannel, SettlementInfo } from "@/lib/settlement-profile";
import type { ProfileResult } from "./actions";
import styles from "@/components/settlement-profile.module.css";

type FormProps = {
  profile: SettlementInfo;
  onboarding: boolean;
  maxBytes: number;
  saveAction: (previous: ProfileResult, form: FormData) => Promise<ProfileResult>;
};

const bscPattern = /^0x[0-9a-fA-F]{40}$/;
const tronPattern = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;

function QrField({ channel, profile, maxBytes }: Pick<FormProps, "profile" | "maxBytes"> & { channel: QrChannel }) {
  const { t } = useI18n();
  const label = channel === "alipay" ? t("支付宝收款码", "Alipay QR code") : t("微信收款码", "WeChat Pay QR code");
  const errors = {
    "": "",
    invalid: t("请选择有效的 PNG 或 JPEG 图片。", "Select a valid PNG or JPEG image."),
    size: t(`图片不能超过 ${maxBytes / 1024} KB。`, `The image must not exceed ${maxBytes / 1024} KB.`),
  };
  const file = useRef<HTMLInputElement>(null);
  const [remove, setRemove] = useState(false);
  const [error, setError] = useState<keyof typeof errors>("");
  const [preview, setPreview] = useState<{ url: string; name: string } | null>(null);
  const message = errors[error];
  useEffect(() => { file.current?.setCustomValidity(message); }, [message]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  function pickImage(input: HTMLInputElement) {
    const image = input.files?.[0];
    const error = !image ? "" : !["image/png", "image/jpeg"].includes(image.type) || !image.size
      ? "invalid" : image.size > maxBytes ? "size" : "";
    if (error) input.value = "";
    input.setCustomValidity(errors[error]);
    setPreview(image && !error ? { url: URL.createObjectURL(image), name: image.name } : null);
    setError(error);
  }

  const stored = profile[channel] ? `/member-profile/image?channel=${channel}&v=${profile.revision}` : "";
  const src = remove ? "" : preview?.url || stored;
  const alt = preview ? t(`${label}本地预览`, `Local preview of ${label}`) : t(`${label}预览`, `Preview of ${label}`);
  return (
    <div className={styles.upload}>
      <label htmlFor={`qr-${channel}`}>{label}</label>
      {src ? (
        // Use the private endpoint directly; never send the QR through an image optimizer.
        <img className={styles.preview} src={src} alt={alt} referrerPolicy="no-referrer" />
      ) : <div className={styles.placeholder}>{remove ? t("保存后删除", "Will be removed on save") : t("尚未上传", "Not uploaded yet")}</div>}
      <div className={styles.picker}>
        <input
          ref={file} id={`qr-${channel}`} type="file" name={channel} disabled={remove}
          accept="image/png,image/jpeg" onChange={(event) => pickImage(event.currentTarget)}
          aria-describedby={error ? `qr-${channel}-error` : undefined}
        />
        <span aria-hidden="true">{t("选择文件", "Choose file")}</span>
        <span aria-hidden="true">{preview?.name || t("未选择文件", "No file selected")}</span>
      </div>
      {error && <span id={`qr-${channel}-error`} role="alert" className={styles.error}>{message}</span>}
      {(preview || error) && <button className={styles.cancel} type="button" onClick={() => {
        if (file.current) {
          file.current.value = "";
          pickImage(file.current);
        }
      }}>{t("取消选择", "Clear selection")}</button>}
      {stored && !preview && (
        <label className={styles.remove}>
          <input type="checkbox" name={`remove-${channel}`} value="1" checked={remove} onChange={(event) => setRemove(event.target.checked)} />
          {t(`删除${label}`, `Remove ${label}`)}
        </label>
      )}
    </div>
  );
}

export function ProfileForm({ profile, onboarding, maxBytes, saveAction }: FormProps) {
  const { locale, t } = useI18n();
  const [result, action, pending] = useActionState(saveAction, null);
  const bsc = useRef<HTMLInputElement>(null);
  const tron = useRef<HTMLInputElement>(null);
  const [missingAddress, setMissingAddress] = useState(false);
  const [bscDraft, setBscDraft] = useState(profile.bscAddress);
  const [tronDraft, setTronDraft] = useState(profile.tronAddress);
  const description = missingAddress ? "address-error" : "address-requirement";

  useEffect(() => {
    setBscDraft(profile.bscAddress);
    setTronDraft(profile.tronAddress);
  }, [profile.revision, profile.bscAddress, profile.tronAddress]);

  const bscTrim = bscDraft.trim();
  const tronTrim = tronDraft.trim();
  const bscValid = bscTrim.length > 0 && bscPattern.test(bscTrim);
  const tronValid = tronTrim.length > 0 && tronPattern.test(tronTrim);

  return (
    <form action={action} autoComplete="off" aria-busy={pending} onReset={(event) => event.preventDefault()}
      onSubmit={(event) => {
        if (pending) {
          event.preventDefault();
        } else if (!bsc.current?.value.trim() && !tron.current?.value.trim()) {
          event.preventDefault();
          setMissingAddress(true);
          bsc.current?.focus();
        }
      }}>
      {/* Remount only after a successful write; failed submissions keep the draft and files. */}
      <fieldset key={profile.revision} className={styles.fields} disabled={pending}>
        <input type="hidden" name="revision" value={profile.revision} />
        {onboarding && <input type="hidden" name="binanceUid" value={profile.binanceUid} />}
        <label>
          <span className={styles.labelRow}>
            <span>{t("BSC 收款地址", "BSC payout address")}</span>
            {bscValid ? (
              <em className={styles.validBadge}><InlineIcon name="check" /> {t("格式有效", "Valid")}</em>
            ) : bscTrim.length > 0 ? (
              <em className={styles.hintBadge}>{t(`0x 开头 42 位（${bscTrim.length}/42）`, `42 chars from 0x (${bscTrim.length}/42)`)}</em>
            ) : (
              <em className={styles.chainBadge}>BEP-20</em>
            )}
          </span>
          <input ref={bsc} name="bscAddress" defaultValue={profile.bscAddress} maxLength={80} autoCapitalize="none" spellCheck={false}
            aria-describedby={description} aria-invalid={missingAddress}
            onInput={(e) => { setMissingAddress(false); setBscDraft(e.currentTarget.value); }}
            pattern="0x[0-9a-fA-F]{40}" title={t("请输入 0x 开头的 42 位 BSC 地址", "Enter a 42-character BSC address starting with 0x")} placeholder={t("0x 开头的 42 位地址", "42 characters starting with 0x")} />
        </label>
        {onboarding && <span className={styles.or} aria-hidden="true">{t("或同时填写", "or")}</span>}
        <label>
          <span className={styles.labelRow}>
            <span>{t("Tron 收款地址", "Tron payout address")}</span>
            {tronValid ? (
              <em className={styles.validBadge}><InlineIcon name="check" /> {t("格式有效", "Valid")}</em>
            ) : tronTrim.length > 0 ? (
              <em className={styles.hintBadge}>{t(`T 开头 34 位（${tronTrim.length}/34）`, `34 chars from T (${tronTrim.length}/34)`)}</em>
            ) : (
              <em className={styles.chainBadge}>TRC-20</em>
            )}
          </span>
          <input ref={tron} name="tronAddress" defaultValue={profile.tronAddress} maxLength={80} autoCapitalize="none" spellCheck={false}
            aria-describedby={description} aria-invalid={missingAddress}
            onInput={(e) => { setMissingAddress(false); setTronDraft(e.currentTarget.value); }}
            pattern="T[1-9A-HJ-NP-Za-km-z]{33}" title={t("请输入 T 开头的 34 位 Tron 地址", "Enter a 34-character Tron address starting with T")} placeholder={t("T 开头的 34 位地址", "34 characters starting with T")} />
        </label>
        {missingAddress && <span id="address-error" role="alert" className={styles.error}>
          {t("请至少填写一个 BSC 或 Tron 收款地址。", "Enter at least one BSC or Tron payout address.")}
        </span>}
        {!onboarding && <>
          <h3 className={styles.optional}>{t("其他收款信息（选填）", "Additional payout details (optional)")}</h3>
          <label>{t("币安 UID", "Binance UID")}
            <input name="binanceUid" defaultValue={profile.binanceUid} inputMode="numeric" maxLength={80}
              pattern="[1-9][0-9]{0,19}" title={t("请填写 1 至 20 位正整数", "Enter a positive integer with 1 to 20 digits")} placeholder={t("仅填写数字 UID", "Numeric UID only")} />
          </label>
          <p>{t(
            `仅支持 PNG、JPEG，每张不超过 ${maxBytes / 1024} KB。新图可预览，替换或删除将在保存后生效。`,
            `PNG or JPEG only, up to ${maxBytes / 1024} KB each. You can preview new images. Replacements and removals take effect when you save.`,
          )}</p>
          <div className={styles.uploads}>
            <QrField channel="alipay" profile={profile} maxBytes={maxBytes} />
            <QrField channel="wechat" profile={profile} maxBytes={maxBytes} />
          </div>
        </>}
      </fieldset>
      <div className={styles.footer}>
        <button type="submit" disabled={pending}>
          {pending ? t("保存中…", "Saving…") : onboarding ? t("绑定并继续", "Link and continue") : t("保存收款信息", "Save payout details")}
        </button>
        {!pending && !missingAddress && result && <span role={result.ok ? "status" : "alert"} className={result.ok ? styles.success : styles.error}>{localizeMessage(result.message, locale)}</span>}
      </div>
    </form>
  );
}

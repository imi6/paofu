"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/portal-icons";
import { FeedbackNotice } from "@/components/feedback-popup";
import { useI18n } from "@/components/i18n";
import { localizeMessage } from "@/lib/i18n";
import { payoutPatterns, type PayoutMethod } from "@/lib/payout-method";
import type { QrChannel, SettlementInfo } from "@/lib/settlement-profile";
import type { ProfileResult } from "./actions";
import styles from "@/components/settlement-profile.module.css";

type FormProps = {
  profile: SettlementInfo;
  onboarding: boolean;
  maxBytes: number;
  allowAlipay: boolean;
  allowWechat: boolean;
  saveAction: (previous: ProfileResult, form: FormData) => Promise<ProfileResult>;
};

type PayoutFieldProps = {
  name: keyof typeof payoutPatterns;
  value: string;
  onChange: (value: string) => void;
  missingAddress?: string;
  label: string;
  badge: string;
  placeholder: string;
  hint: (value: string) => string;
};

function PayoutField({ name, value, onChange, missingAddress, label, badge, placeholder, hint }: PayoutFieldProps) {
  const { t } = useI18n();
  const pattern = payoutPatterns[name];
  const valid = !!value && pattern.test(value);
  const error = value && !valid ? hint(value) : "";
  const numeric = name === "binanceUid" || name === "okxId";
  const required = numeric || name === "binanceUsername";
  const address = name === "bscAddress" || name === "tronAddress";

  return (
    <label>
      <span className={styles.labelRow}>
        <span id={`${name}-label`}>{label}</span>
        <em id={`${name}-format`} aria-live="polite"
          className={valid ? styles.validBadge : error ? styles.hintBadge : styles.chainBadge}>
          {valid ? <><Icon name="check" size={14} />{t("格式有效", "Valid format")}</> : error || badge}
        </em>
      </span>
      <input
        ref={input => { input?.setCustomValidity(error || missingAddress || ""); }}
        name={name} type="text" required={required} inputMode={numeric ? "numeric" : "text"}
        value={value} onChange={({ currentTarget }) => onChange(name === "okxUsername" ? currentTarget.value : currentTarget.value.trim())}
        maxLength={name === "binanceUsername" || name === "okxUsername" ? 64 : undefined}
        autoCapitalize="none" spellCheck={false}
        pattern={pattern.source} title={error || undefined} placeholder={placeholder}
        aria-labelledby={`${name}-label`} aria-describedby={address ? `payout-requirement ${name}-format` : `${name}-format`}
        aria-invalid={!!error || undefined}
      />
    </label>
  );
}

function PayoutFields({ profile, onboarding, method, setMethod }: Pick<FormProps, "profile" | "onboarding"> & {
  method: SettlementInfo["payoutMethod"];
  setMethod: (method: PayoutMethod) => void;
}) {
  const { t } = useI18n();
  // Keep drafts across switches, but mount only the fields that belong in FormData.
  const [draft, setDraft] = useState({
    bscAddress: profile.bscAddress,
    tronAddress: profile.tronAddress,
    binanceUid: profile.binanceUid,
    binanceUsername: profile.binanceUsername,
    okxId: profile.okxId,
    okxUsername: profile.okxUsername,
  });
  const [walletChain, setWalletChain] = useState<"bsc" | "tron">(() =>
    profile.bscAddress ? "bsc" : profile.tronAddress ? "tron" : "bsc");
  function field(name: keyof typeof draft) {
    return {
      name, value: draft[name],
      onChange: (value: string) => setDraft(current => ({ ...current, [name]: value })),
    };
  }

  const walletHint = t("请选择 BSC 或 Tron 链，并填写该链的地址。", "Choose BSC or Tron and enter an address for that network.");
  const idFormat = {
    badge: t("1–20 位数字", "1–20 digits"),
    hint: () => t("1–20 位正整数，不能以 0 开头", "1–20 digits, no leading zero"),
  };

  return <>
    <fieldset className={styles.methodGroup} aria-describedby={onboarding ? undefined : "payout-replacement"}>
      <legend>{t("请选择一种收款方式", "Choose a payout method")}</legend>
      <div className={styles.methods}>
        {([
          ["wallet", t("冷钱包", "Cold wallet"), t("选择 BSC 或 Tron 链，填写一个地址", "Choose BSC or Tron and enter one address")],
          ["binance", t("币安 ID", "Binance ID"), t("币安 UID + 用户名（均必填）", "Binance UID + username (both required)")],
          ["okx", t("欧易 ID", "OKX ID"), t("欧易 ID（1–20 位数字），用户名选填", "OKX ID (1–20 digits), optional username")],
        ] as const).map(([value, label, details]) => (
          <label key={value}>
            <input type="radio" name="payoutMethod" value={value} required
              aria-labelledby={`${value}-title`} aria-describedby={`${value}-details`}
              checked={method === value} onChange={() => setMethod(value)} />
            <span><strong id={`${value}-title`}>{label}</strong><small id={`${value}-details`}>{details}</small></span>
          </label>
        ))}
      </div>
      {method === "wallet" && <p id="payout-requirement">{walletHint}</p>}
    </fieldset>
    {method === "wallet" && <>
      <fieldset className={styles.chainGroup}>
        <legend>{t("收款链", "Payout network")}</legend>
        <div className={styles.chainOptions}>
          {([
            ["bsc", "BSC（BEP-20）"],
            ["tron", "Tron（TRC-20）"],
          ] as const).map(([value, label]) => (
            <label key={value}>
              <input type="radio" value={value} checked={walletChain === value}
                onChange={() => setWalletChain(value)} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {walletChain === "bsc" && <PayoutField {...field("bscAddress")}
        missingAddress={!draft.bscAddress ? walletHint : undefined}
        label={t("BSC 地址（BEP-20）", "BSC address (BEP-20)")} badge={t("42 位", "42 characters")}
        placeholder={t("0x 开头的 42 位地址", "42 characters starting with 0x")}
        hint={(value) => value.length === 42
          ? t("请输入 0x 开头的非零十六进制地址", "Enter a nonzero hex address starting with 0x")
          : t(`0x 开头（${value.length}/42）`, `Starts with 0x (${value.length}/42)`)} />}
      {walletChain === "tron" && <PayoutField {...field("tronAddress")}
        missingAddress={!draft.tronAddress ? walletHint : undefined}
        label={t("Tron 地址（TRC-20）", "Tron address (TRC-20)")} badge={t("34 位", "34 characters")}
        placeholder={t("T 开头的 34 位地址", "34 characters starting with T")}
        hint={(value) => value.length === 34
          ? t("请核对 T 开头的 Tron 地址", "Check the Tron address starting with T")
          : t(`T 开头（${value.length}/34）`, `Starts with T (${value.length}/34)`)} />}
    </>}
    {method === "binance" && <PayoutField {...field("binanceUid")} {...idFormat}
      label={t("币安 UID（必填）", "Binance UID (required)")}
      placeholder={t("请输入币安 UID", "Enter your Binance UID")} />}
    {method === "binance" && <PayoutField {...field("binanceUsername")}
      badge={t("1–64 个字符", "1–64 characters")}
      label={t("币安用户名（必填）", "Binance username (required)")}
      placeholder={t("请输入币安用户名", "Enter your Binance username")}
      hint={() => t("1–64 个字符，不能包含空白或控制字符", "Use 1–64 characters without whitespace or control characters")} />}
    {method === "okx" && <>
      <PayoutField {...field("okxId")} {...idFormat}
        label={t("欧易 ID（必填）", "OKX ID (required)")}
        placeholder={t("请输入欧易（OKX）ID", "Enter your OKX ID")} />
      <PayoutField {...field("okxUsername")}
        label={t("欧易用户名（选填）", "OKX username (optional)")} badge={t("1–64 个字符", "1–64 characters")}
        placeholder={t("不含空白或控制符", "No whitespace or control characters")}
        hint={() => t("1–64 个字符，不含空白或控制符", "1–64 characters, no whitespace or control characters")} />
    </>}
  </>;
}

const qrTypes = ["image/png", "image/jpeg", "image/webp"];

function qrText(channel: QrChannel, maxBytes: number, t: ReturnType<typeof useI18n>["t"]) {
  const label = channel === "alipay" ? t("支付宝收款码", "Alipay QR code") : t("微信收款码", "WeChat Pay QR code");
  const limit = maxBytes / 1024 / 1024;
  return {
    label,
    invalid: t(`${label}无效，请选用清晰、完整的 PNG、JPG 或 WebP 静态图片。`, `Invalid ${label}. Choose a clear, complete, non-animated PNG, JPG or WebP image.`),
    size: t(`${label}不能超过 ${limit} MB。`, `The ${label} must not exceed ${limit} MB.`),
  };
}

function checkQr(image: File, maxBytes: number) {
  if (!qrTypes.includes(image.type) || !image.size) return "invalid";
  return image.size > maxBytes ? "size" : "";
}

// Next limits the whole Server Action (including both files) to 1 MiB. Only
// downsize when necessary and leave room for form fields and multipart headers.
async function compactQr(file: File, budget: number) {
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) return null;
    for (const edge of [1600, 1280, 960, 720, 512]) {
      const scale = Math.min(1, edge / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (blob && blob.size <= budget) return blob;
    }
    return null;
  } finally {
    image.close();
  }
}

function QrField({ channel, profile, maxBytes, onEdit }: Pick<FormProps, "profile" | "maxBytes"> & {
  channel: QrChannel;
  onEdit: (channel: QrChannel) => void;
}) {
  const { t } = useI18n();
  const { label, ...errors } = qrText(channel, maxBytes, t);
  const dialog = useRef<HTMLDialogElement>(null);
  const [zoomed, setZoomed] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [remove, setRemove] = useState(false);
  const [error, setError] = useState<keyof typeof errors | "">("");
  const [preview, setPreview] = useState<{ url: string; name: string } | null>(null);
  const message = error ? errors[error] : "";
  useEffect(() => { file.current?.setCustomValidity(message); }, [message]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  function pickImage(input: HTMLInputElement) {
    onEdit(channel);
    const image = input.files?.[0];
    const error = image ? checkQr(image, maxBytes) : "";
    if (error) input.value = "";
    input.setCustomValidity(error ? errors[error] : "");
    setPreview(image && !error ? { url: URL.createObjectURL(image), name: image.name } : null);
    setError(error);
  }

  const stored = profile[channel] ? `/member-profile/image?channel=${channel}&v=${profile.revision}` : "";
  const src = remove ? "" : preview?.url || stored;
  const alt = preview ? t(`${label}本地预览`, `Local preview of ${label}`) : t(`${label}预览`, `Preview of ${label}`);
  return (
    <div className={styles.upload}>
      <label htmlFor={`qr-${channel}`}>{label}</label>
      {src ? <>
        {/* Use the private endpoint directly; never send the QR through an image optimizer. */}
        <button type="button" className={styles.preview} aria-haspopup="dialog"
          aria-label={t(`放大查看${label}`, `Enlarge ${label}`)}
          onClick={() => { setZoomed(true); dialog.current?.showModal(); }}>
          <img src={src} alt={alt} referrerPolicy="no-referrer" />
        </button>
        <dialog ref={dialog} className={styles.lightbox} aria-label={alt} onClose={() => setZoomed(false)}
          onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
          <header>
            <strong>{label}</strong>
            <button type="button" className={styles.cancel} onClick={() => dialog.current?.close()}>{t("关闭", "Close")}</button>
          </header>
          {zoomed && <img src={src} alt={alt} referrerPolicy="no-referrer" />}
        </dialog>
      </> : <div className={styles.placeholder}>{remove ? t("保存后删除", "Will be removed on save") : t("尚未上传", "Not uploaded yet")}</div>}
      <div className={styles.picker}>
        <input
          ref={file} id={`qr-${channel}`} type="file" name={channel} disabled={remove}
          accept={qrTypes.join(",")} onChange={(event) => pickImage(event.currentTarget)} aria-invalid={!!error}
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
          <input type="checkbox" name={`remove-${channel}`} value="1" checked={remove}
            onChange={(event) => { onEdit(channel); setRemove(event.target.checked); }} />
          {t(`删除${label}`, `Remove ${label}`)}
        </label>
      )}
    </div>
  );
}

export function ProfileForm({ profile, onboarding, maxBytes, allowAlipay, allowWechat, saveAction }: FormProps) {
  const { t } = useI18n();
  async function saveWithQr(previous: ProfileResult, form: FormData): Promise<ProfileResult> {
    const channels = (["alipay", "wechat"] as const).filter(channel =>
      channel === "alipay" ? allowAlipay : allowWechat);
    const uploads = channels.flatMap(channel => {
      const file = form.get(channel);
      return file instanceof File && file.size ? [{ channel, file }] : [];
    });
    let budget = 900 * 1024;
    // Give any unused space from the smaller file to the larger one.
    uploads.sort((a, b) => a.file.size - b.file.size);
    for (const [index, { channel, file }] of uploads.entries()) {
      const error = checkQr(file, maxBytes);
      if (error) return { ok: false, message: qrText(channel, maxBytes, t)[error], qrError: { channel, reason: error } };
      const share = budget / (uploads.length - index);
      if (file.size <= share) {
        budget -= file.size;
        continue;
      }
      const compressed = await compactQr(file, share).catch(() => null);
      if (!compressed) return { ok: false, message: qrText(channel, maxBytes, t).invalid, qrError: { channel, reason: "invalid" } };
      form.set(channel, compressed, `${channel}.jpg`);
      budget -= compressed.size;
    }
    return saveAction(previous, form);
  }

  const [result, action, pending] = useActionState(onboarding ? saveAction : saveWithQr, null);
  // Reset the choice, drafts and files together only when the saved revision changes.
  return <ProfileEditor key={profile.revision} profile={profile} onboarding={onboarding} maxBytes={maxBytes}
    allowAlipay={allowAlipay} allowWechat={allowWechat} action={action} pending={pending} result={result} />;
}

function ProfileEditor({ profile, onboarding, maxBytes, allowAlipay, allowWechat, action, pending, result }: Omit<FormProps, "saveAction"> & {
  action: (form: FormData) => void;
  pending: boolean;
  result: ProfileResult;
}) {
  const { locale, t } = useI18n();
  const hasQrFields = allowAlipay || allowWechat;
  const [method, setMethod] = useState<SettlementInfo["payoutMethod"]>(() => {
    if (onboarding) return "";
    if (profile.payoutMethod) return profile.payoutMethod;
    if (payoutPatterns.binanceUid.test(profile.binanceUid)) return "binance";
    return profile.bscAddress || profile.tronAddress ? "wallet" : "";
  });
  const [dismissed, setDismissed] = useState(false);
  function editQr(channel: QrChannel) {
    if (result?.qrError?.channel === channel) setDismissed(true);
  }

  return (
    <form action={action} autoComplete="off" aria-busy={pending} onReset={(event) => event.preventDefault()}
      onChange={() => { if (result?.ok) setDismissed(true); }}
      onSubmit={(event) => {
        if (pending || !method) event.preventDefault();
        else setDismissed(false);
      }}>
      <fieldset className={styles.fields} disabled={pending}>
        <input type="hidden" name="revision" value={profile.revision} />
        <PayoutFields profile={profile} onboarding={onboarding} method={method} setMethod={setMethod} />
        {!onboarding && method && hasQrFields && <>
          <h3 className={styles.optional}>{t("收款码（选填）", "Payout QR codes (optional)")}</h3>
          <p>{t(
            `PNG、JPG、WebP，≤${maxBytes / 1024 / 1024} MB。点击图片可放大，较大的图片会自动压缩。替换或删除将在保存后生效。`,
            `PNG, JPG or WebP, up to ${maxBytes / 1024 / 1024} MB each. Select an image to enlarge it. Large images are compressed automatically. Replacements and removals take effect when you save.`,
          )}</p>
          <div className={styles.uploads}>
            {allowAlipay && <QrField channel="alipay" profile={profile} maxBytes={maxBytes} onEdit={editQr} />}
            {allowWechat && <QrField channel="wechat" profile={profile} maxBytes={maxBytes} onEdit={editQr} />}
          </div>
        </>}
      </fieldset>
      <div className={styles.footer}>
        <button type="submit" disabled={pending || !method}>
          {pending ? t("保存中…", "Saving…") : onboarding ? t("绑定并继续", "Link and continue") : t("保存收款信息", "Save payout details")}
        </button>
        {!pending && !dismissed && result && (
          <FeedbackNotice
            tone={result.ok ? "success" : "error"}
            message={result.qrError ? qrText(result.qrError.channel, maxBytes, t)[result.qrError.reason] : localizeMessage(result.message, locale)}
          />
        )}
      </div>
    </form>
  );
}

"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/portal-icons";
import { FeedbackNotice } from "@/components/feedback-popup";
import {
  BinanceIcon,
  OkxIcon,
  PayoutFaqCard,
  PayoutGuideModal,
  PayoutGuidesCard,
  UsdtBadge,
  WalletIcon,
  type GuideKind,
} from "@/components/payout-guides";
import { useI18n } from "@/components/i18n";
import { localizeMessage } from "@/lib/i18n";
import { payoutPatterns, type PayoutMethod } from "@/lib/payout-method";
import type { QrChannel, SettlementInfo } from "@/lib/settlement-profile";
import type { ProfileResult } from "./actions";
import styles from "@/components/settlement-profile.module.css";

type FormProps = {
  profile: SettlementInfo;
  summary: string;
  bound: boolean;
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
  badge?: string;
  placeholder: string;
  hint: (value: string) => string;
  helpButton?: { label: string; onClick: () => void };
};

function PayoutField({
  name,
  value,
  onChange,
  missingAddress,
  label,
  badge,
  placeholder,
  hint,
  helpButton,
}: PayoutFieldProps) {
  const { t } = useI18n();
  const pattern = payoutPatterns[name];
  const valid = !!value && pattern.test(value);
  const error = value && !valid ? hint(value) : "";
  const numeric = name === "binanceUid" || name === "okxId";
  const required = numeric || name === "binanceUsername";
  const address = name === "bscAddress" || name === "tronAddress";

  return (
    <div className={styles.fieldBlock}>
      <div className={styles.labelRow}>
        <label htmlFor={`field-${name}`} id={`${name}-label`} className={styles.fieldLabel}>
          <span>{label}</span>
          {valid && (
            <em id={`${name}-format`} aria-live="polite" className={styles.validBadge}>
              <Icon name="check" size={12} />
              {t("格式有效", "Valid")}
            </em>
          )}
          {!valid && error && (
            <em id={`${name}-format`} aria-live="polite" className={styles.hintBadge}>
              {error}
            </em>
          )}
          {!valid && !error && badge && (
            <em id={`${name}-format`} aria-live="polite" className={styles.chainBadge}>
              {badge}
            </em>
          )}
        </label>
        {helpButton && (
          <button type="button" className={styles.uidHelpBtn} onClick={helpButton.onClick}>
            <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9.5" />
              <path d="M9.5 9.2a2.6 2.6 0 1 1 4.1 2.1c-.8.6-1.6 1.1-1.6 2.2" />
              <circle cx="12" cy="16.8" r="0.9" fill="currentColor" stroke="none" />
            </svg>
            <span>{helpButton.label}</span>
          </button>
        )}
      </div>
      <input
        id={`field-${name}`}
        ref={(input) => {
          input?.setCustomValidity(error || missingAddress || "");
        }}
        className={styles.textInput}
        name={name}
        type="text"
        required={required}
        inputMode={numeric ? "numeric" : "text"}
        value={value}
        onChange={({ currentTarget }) =>
          onChange(name === "okxUsername" ? currentTarget.value : currentTarget.value.trim())
        }
        maxLength={name === "binanceUsername" || name === "okxUsername" ? 64 : undefined}
        autoCapitalize="none"
        spellCheck={false}
        pattern={pattern.source}
        title={error || undefined}
        placeholder={placeholder}
        aria-labelledby={`${name}-label`}
        aria-describedby={address ? `payout-requirement ${name}-format` : badge || valid || error ? `${name}-format` : undefined}
        aria-invalid={!!error || undefined}
      />
    </div>
  );
}

function PayoutFields({
  profile,
  onboarding,
  method,
  setMethod,
  onOpenGuide,
}: Pick<FormProps, "profile" | "onboarding"> & {
  method: PayoutMethod;
  setMethod: (method: PayoutMethod) => void;
  onOpenGuide: (kind: GuideKind) => void;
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
    profile.bscAddress ? "bsc" : profile.tronAddress ? "tron" : "bsc",
  );

  function field(name: keyof typeof draft) {
    return {
      name,
      value: draft[name],
      onChange: (value: string) => setDraft((current) => ({ ...current, [name]: value })),
    };
  }

  const walletHint = t("请选择 BSC 或 Tron 网络，并填写本人该链的 USDT 收款地址。", "Choose BSC or Tron and enter your USDT address on that network.");
  const idFormat = {
    hint: () => t("请输入正整数数字 UID（不能以 0 开头）", "Digits only, no leading zero"),
  };

  const methodCards: {
    value: PayoutMethod;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
  }[] = [
    {
      value: "binance",
      title: t("币安", "Binance"),
      subtitle: "Binance",
      icon: <BinanceIcon size={38} />,
    },
    {
      value: "okx",
      title: t("欧易", "OKX"),
      subtitle: "OKX",
      icon: <OkxIcon size={38} />,
    },
    {
      value: "wallet",
      title: t("钱包地址", "Wallet"),
      subtitle: t("链上收款", "On-chain"),
      icon: <WalletIcon size={38} />,
    },
  ];

  return (
    <>
      <fieldset className={styles.methodGroup} aria-describedby={onboarding ? undefined : "payout-replacement"}>
        <legend className={styles.srOnly}>{t("选择收款方式", "Choose a payout method")}</legend>
        <div className={styles.methods}>
          {methodCards.map(({ value, title, subtitle, icon }) => {
            const active = method === value;
            return (
              <label key={value} className={styles.methodCard} data-active={active ? "true" : "false"}>
                <input
                  type="radio"
                  name="payoutMethod"
                  value={value}
                  required
                  className={styles.srRadio}
                  aria-labelledby={`${value}-title`}
                  aria-describedby={`${value}-details`}
                  checked={active}
                  onChange={() => setMethod(value)}
                />
                {icon}
                <span className={styles.methodMeta}>
                  <strong id={`${value}-title`}>{title}</strong>
                  <small id={`${value}-details`}>{subtitle}</small>
                </span>
                <span className={styles.methodRadioMark} data-checked={active ? "true" : "false"} aria-hidden="true">
                  {active && (
                    <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
                      <path d="M3.5 8.3 6.7 11.4 12.6 5.2" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {method === "binance" && (
        <div className={styles.inputGroup}>
          <PayoutField
            {...field("binanceUid")}
            {...idFormat}
            label={t("币安 UID", "Binance UID")}
            placeholder={t("输入 6 至 20 位币安数字 UID", "Enter your numeric Binance UID")}
            helpButton={{
              label: t("在哪里查看 UID?", "Where to find UID?"),
              onClick: () => onOpenGuide("binance-uid"),
            }}
          />
          <PayoutField
            {...field("binanceUsername")}
            label={t("币安用户名", "Binance username")}
            placeholder={t("输入本人币安昵称 / 用户名（必填，不含空格）", "Enter your Binance nickname / username (required)")}
            hint={() => t("1–64 个字符，不能包含空格", "1–64 characters without spaces")}
          />
          <p className={styles.fieldCaption}>
            {t("请填写本人币安账户的数字 UID 与用户名，无需提供手机号、密码或验证码。", "Enter only your public Binance numeric UID and username. Never share passwords or verification codes.")}
          </p>
        </div>
      )}

      {method === "okx" && (
        <div className={styles.inputGroup}>
          <PayoutField
            {...field("okxId")}
            {...idFormat}
            label={t("欧易 UID", "OKX UID")}
            placeholder={t("输入 6 至 20 位欧易数字 UID", "Enter your numeric OKX UID")}
            helpButton={{
              label: t("在哪里查看 UID?", "Where to find UID?"),
              onClick: () => onOpenGuide("okx-uid"),
            }}
          />
          <PayoutField
            {...field("okxUsername")}
            label={t("欧易用户名（选填）", "OKX username (optional)")}
            placeholder={t("选填，输入欧易昵称（不含空格）", "Optional OKX nickname (no spaces)")}
            hint={() => t("1–64 个字符，不能包含空格", "1–64 characters without spaces")}
          />
          <p className={styles.fieldCaption}>
            {t("请填写本人欧易账户的数字 UID，无需提供手机号、密码或验证码。", "Enter only your public OKX numeric UID. Never share passwords or verification codes.")}
          </p>
        </div>
      )}

      {method === "wallet" && (
        <div className={styles.inputGroup}>
          <fieldset className={styles.chainGroup}>
            <legend>{t("收款网络", "Payout network")}</legend>
            <div className={styles.chainOptions}>
              {([
                ["bsc", "BSC · BEP-20", t("0x 开头 42 位", "0x · 42 chars")],
                ["tron", "Tron · TRC-20", t("T 开头 34 位", "T · 34 chars")],
              ] as const).map(([value, label, sub]) => {
                const active = walletChain === value;
                return (
                  <label key={value} className={styles.chainChip} data-active={active ? "true" : "false"}>
                    <input
                      type="radio"
                      className={styles.srRadio}
                      value={value}
                      checked={active}
                      onChange={() => setWalletChain(value)}
                    />
                    <strong>{label}</strong>
                    <small>{sub}</small>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {walletChain === "bsc" && (
            <PayoutField
              {...field("bscAddress")}
              missingAddress={!draft.bscAddress ? walletHint : undefined}
              label={t("BSC 钱包地址（BEP-20）", "BSC wallet address (BEP-20)")}
              badge={t("42 位地址", "42 characters")}
              placeholder={t("输入 0x 开头的 42 位 BSC 收款地址", "42-character address starting with 0x")}
              hint={(value) =>
                value.length === 42
                  ? t("请输入 0x 开头的有效十六进制地址", "Enter a valid nonzero hex address starting with 0x")
                  : t(`0x 开头（${value.length}/42）`, `Starts with 0x (${value.length}/42)`)
              }
            />
          )}

          {walletChain === "tron" && (
            <PayoutField
              {...field("tronAddress")}
              missingAddress={!draft.tronAddress ? walletHint : undefined}
              label={t("Tron 钱包地址（TRC-20）", "Tron wallet address (TRC-20)")}
              badge={t("34 位地址", "34 characters")}
              placeholder={t("输入 T 开头的 34 位 Tron 收款地址", "34-character address starting with T")}
              hint={(value) =>
                value.length === 34
                  ? t("请核对 T 开头的 Tron 地址校验位", "Check the Tron address starting with T")
                  : t(`T 开头（${value.length}/34）`, `Starts with T (${value.length}/34)`)
              }
            />
          )}

          <p id="payout-requirement" className={styles.fieldCaption}>
            {t("请仔细核对所选网络与本人链上 USDT 地址一致，切勿提交私钥或助记词。", "Verify your network and public USDT wallet address carefully. Never enter a private key or seed phrase.")}
          </p>
        </div>
      )}
    </>
  );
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
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (blob && blob.size <= budget) return blob;
    }
    return null;
  } finally {
    image.close();
  }
}

function QrField({
  channel,
  profile,
  maxBytes,
  onEdit,
}: Pick<FormProps, "profile" | "maxBytes"> & {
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
  useEffect(() => {
    file.current?.setCustomValidity(message);
  }, [message]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  function pickImage(input: HTMLInputElement) {
    onEdit(channel);
    const image = input.files?.[0];
    const nextError = image ? checkQr(image, maxBytes) : "";
    if (nextError) input.value = "";
    input.setCustomValidity(nextError ? errors[nextError] : "");
    setPreview(image && !nextError ? { url: URL.createObjectURL(image), name: image.name } : null);
    setError(nextError);
  }

  const stored = profile[channel] ? `/member-profile/image?channel=${channel}&v=${profile.revision}` : "";
  const src = remove ? "" : preview?.url || stored;
  const alt = preview ? t(`${label}本地预览`, `Local preview of ${label}`) : t(`${label}预览`, `Preview of ${label}`);
  return (
    <div className={styles.upload}>
      <label htmlFor={`qr-${channel}`}>{label}</label>
      {src ? (
        <>
          {/* Use the private endpoint directly; never send the QR through an image optimizer. */}
          <button
            type="button"
            className={styles.preview}
            aria-haspopup="dialog"
            aria-label={t(`放大查看${label}`, `Enlarge ${label}`)}
            onClick={() => {
              setZoomed(true);
              dialog.current?.showModal();
            }}
          >
            <img src={src} alt={alt} referrerPolicy="no-referrer" />
          </button>
          <dialog
            ref={dialog}
            className={styles.lightbox}
            aria-label={alt}
            onClose={() => setZoomed(false)}
            onClick={(event) => {
              if (event.target === event.currentTarget) event.currentTarget.close();
            }}
          >
            <header>
              <strong>{label}</strong>
              <button type="button" className={styles.cancel} onClick={() => dialog.current?.close()}>
                {t("关闭", "Close")}
              </button>
            </header>
            {zoomed && <img src={src} alt={alt} referrerPolicy="no-referrer" />}
          </dialog>
        </>
      ) : (
        <div className={styles.placeholder}>
          {remove ? t("保存后删除", "Will be removed on save") : t("尚未上传", "Not uploaded yet")}
        </div>
      )}
      <div className={styles.picker}>
        <input
          ref={file}
          id={`qr-${channel}`}
          type="file"
          name={channel}
          disabled={remove}
          accept={qrTypes.join(",")}
          onChange={(event) => pickImage(event.currentTarget)}
          aria-invalid={!!error}
          aria-describedby={error ? `qr-${channel}-error` : undefined}
        />
        <span aria-hidden="true">{t("选择文件", "Choose file")}</span>
        <span aria-hidden="true">{preview?.name || t("未选择文件", "No file selected")}</span>
      </div>
      {error && (
        <span id={`qr-${channel}-error`} role="alert" className={styles.error}>
          {message}
        </span>
      )}
      {(preview || error) && (
        <button
          className={styles.cancel}
          type="button"
          onClick={() => {
            if (file.current) {
              file.current.value = "";
              pickImage(file.current);
            }
          }}
        >
          {t("取消选择", "Clear selection")}
        </button>
      )}
      {stored && !preview && (
        <label className={styles.remove}>
          <input
            type="checkbox"
            name={`remove-${channel}`}
            value="1"
            checked={remove}
            onChange={(event) => {
              onEdit(channel);
              setRemove(event.target.checked);
            }}
          />
          {t(`删除${label}`, `Remove ${label}`)}
        </label>
      )}
    </div>
  );
}

export function ProfileForm({
  profile,
  summary,
  bound,
  onboarding,
  maxBytes,
  allowAlipay,
  allowWechat,
  saveAction,
}: FormProps) {
  const { t } = useI18n();
  async function saveWithQr(previous: ProfileResult, form: FormData): Promise<ProfileResult> {
    const channels = (["alipay", "wechat"] as const).filter((channel) =>
      channel === "alipay" ? allowAlipay : allowWechat,
    );
    const uploads = channels.flatMap((channel) => {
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
  return (
    <ProfileEditor
      key={profile.revision}
      profile={profile}
      summary={summary}
      bound={bound}
      onboarding={onboarding}
      maxBytes={maxBytes}
      allowAlipay={allowAlipay}
      allowWechat={allowWechat}
      action={action}
      pending={pending}
      result={result}
    />
  );
}

function ProfileEditor({
  profile,
  summary,
  bound,
  onboarding,
  maxBytes,
  allowAlipay,
  allowWechat,
  action,
  pending,
  result,
}: Omit<FormProps, "saveAction"> & {
  action: (form: FormData) => void;
  pending: boolean;
  result: ProfileResult;
}) {
  const { locale, t } = useI18n();
  const hasQrFields = allowAlipay || allowWechat;
  const [method, setMethod] = useState<PayoutMethod>(() => {
    if (profile.payoutMethod) return profile.payoutMethod;
    if (payoutPatterns.okxId.test(profile.okxId)) return "okx";
    if (profile.bscAddress || profile.tronAddress) return "wallet";
    return "binance";
  });
  const [dismissed, setDismissed] = useState(false);
  const [submitSeq, setSubmitSeq] = useState(0);
  const [activeGuide, setActiveGuide] = useState<GuideKind | null>(null);

  function editQr(channel: QrChannel) {
    if (result?.qrError?.channel === channel) setDismissed(true);
  }

  const HeadingTag = onboarding ? "h1" : "h2";

  return (
    <div className={styles.bentoGrid}>
      <div className={styles.mainPanel}>
        <div className={styles.mainHead}>
          <div className={styles.mainTitleGroup}>
            <HeadingTag id="settlement-heading">
              {t("选择收款方式", "Choose payout method")}
            </HeadingTag>
            {summary && (
              <span className={styles.currentStatusPill} data-bound={bound ? "true" : "false"} role="status">
                <span className={styles.currentStatusDot} aria-hidden="true" />
                {summary}
              </span>
            )}
          </div>
          <UsdtBadge />
        </div>

        {!onboarding && (
          <p id="payout-replacement" className={styles.srOnly}>
            {t("切换并保存后，新收款方式将替换原方式。", "Saving a different payout method replaces the current one.")}
          </p>
        )}

        <form
          action={action}
          autoComplete="off"
          aria-busy={pending}
          onReset={(event) => event.preventDefault()}
          onChange={() => {
            if (result?.ok) setDismissed(true);
          }}
          onSubmit={(event) => {
            if (pending || !method) {
              event.preventDefault();
            } else {
              setDismissed(false);
              setSubmitSeq((n) => n + 1);
            }
          }}
        >
          <fieldset className={styles.fields} disabled={pending}>
            <input type="hidden" name="revision" value={profile.revision} />
            <PayoutFields
              profile={profile}
              onboarding={onboarding}
              method={method}
              setMethod={setMethod}
              onOpenGuide={setActiveGuide}
            />

            {!onboarding && method && hasQrFields && (
              <div className={styles.qrBlock}>
                <h3 className={styles.optional}>{t("收款码（选填）", "Payout QR codes (optional)")}</h3>
                <p className={styles.qrDesc}>
                  {t(
                    `PNG、JPG、WebP，≤${maxBytes / 1024 / 1024} MB。点击图片可放大，较大的图片会自动压缩。替换或删除将在保存后生效。`,
                    `PNG, JPG or WebP, up to ${maxBytes / 1024 / 1024} MB each. Select an image to enlarge it. Large images are compressed automatically. Replacements and removals take effect when you save.`,
                  )}
                </p>
                <div className={styles.uploads}>
                  {allowAlipay && <QrField channel="alipay" profile={profile} maxBytes={maxBytes} onEdit={editQr} />}
                  {allowWechat && <QrField channel="wechat" profile={profile} maxBytes={maxBytes} onEdit={editQr} />}
                </div>
              </div>
            )}
          </fieldset>

          <div className={styles.footer}>
            <button type="submit" className={styles.submitBtn} disabled={pending || !method}>
              <span>
                {pending
                  ? t("正在核对并保存…", "Verifying & saving…")
                  : onboarding
                    ? t("核对并继续", "Verify and continue")
                    : t("核对并保存", "Verify and save")}
              </span>
              {!pending && (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12h14m-5-5 5 5-5 5" />
                </svg>
              )}
            </button>

            {!pending && !dismissed && result && (
              <FeedbackNotice
                tone={result.ok ? "success" : "error"}
                triggerKey={submitSeq}
                message={
                  result.qrError
                    ? qrText(result.qrError.channel, maxBytes, t)[result.qrError.reason]
                    : localizeMessage(result.message, locale)
                }
              />
            )}
          </div>
        </form>
      </div>

      <PayoutGuidesCard onOpenGuide={setActiveGuide} />

      <PayoutFaqCard />

      <PayoutGuideModal
        kind={activeGuide}
        onClose={() => setActiveGuide(null)}
        onSelectMethod={(nextMethod) => setMethod(nextMethod)}
      />
    </div>
  );
}

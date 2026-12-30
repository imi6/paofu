"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/portal-icons";
import { showFeedback } from "@/components/feedback-popup";
import { useI18n } from "@/components/i18n";
import { localizeMessage } from "@/lib/i18n";
import { claimAction } from "./actions";
import css from "./seats.module.css";

export type SeatDisplayDetails = { websiteUrl?: string; note?: string; plan?: string; quotes?: string[]; billsHref?: string };

function billLink(details?: SeatDisplayDetails) {
  return details?.billsHref ?? "/bills";
}

function PasswordVisibilityIcon({ hidden }: { hidden: boolean }) {
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {hidden ? <>
      <path d="m3 3 18 18M10.6 6.2A10.8 10.8 0 0 1 12 6c6.5 0 10 6 10 6a16 16 0 0 1-3.1 3.7M6.2 6.3C3.5 8 2 12 2 12s3.5 6 10 6a10.8 10.8 0 0 0 3.2-.5M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </> : <>
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
      <circle cx="12" cy="12" r="3.5" />
    </>}
  </svg>;
}

export function SeatActions({ details }: { details?: SeatDisplayDetails }) {
  const { t } = useI18n();
  return <div className={css.seatActions}>
    {details?.websiteUrl && <a className="pf-btn" href={details.websiteUrl} target="_blank" rel="noopener noreferrer"><Icon name="upRight" size={16}/>{t("打开工作台", "Open platform")}</a>}
    <a className="pf-btn pf-secondary" href={billLink(details)}><Icon name="bill" size={16}/>{t("查看账单", "View bills")}</a>
  </div>;
}

export function CopySeat({code, credentials, details, stationId, provider, variant = "claim", hideActions = false}: {
  code: string;
  credentials?: { username: string; password?: string };
  details?: SeatDisplayDetails;
  stationId?: string;
  provider?: string | null;
  variant?: "claim" | "claimed";
  hideActions?: boolean;
}) {
  const { t } = useI18n();
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [copyState, setCopyState] = useState<{ field: "username" | "password" | "code"; result: "copied" | "manual" } | null>(null);
  async function copy(field: "username" | "password" | "code", value: string) {
    try { await navigator.clipboard.writeText(value); setCopyState({ field, result: "copied" }); }
    catch {
      if (field === "password") setPasswordVisible(true);
      setCopyState({ field, result: "manual" });
    }
  }

  if (!credentials) return <div className={css.code}>
    <code>{code}</code>
    <button type="button" className="pf-textlink" onClick={() => copy("code", code)}>
      <Icon name="copy" size={16}/><span aria-live="polite">{copyState?.field === "code" && copyState.result === "copied" ? t("已复制", "Copied")
        : copyState?.field === "code" ? t("请选中编号复制", "Select the seat ID to copy") : t("复制编号", "Copy seat ID")}</span>
    </button>
  </div>;

  const password = typeof credentials.password === "string" && credentials.password ? credentials.password : undefined;
  const tab = provider && provider !== "bykey" ? provider : "apihub";
  const verifyHref = stationId
    ? `/unsettled?station=${encodeURIComponent(stationId)}&tab=${tab}#${tab}`
    : `/unsettled?tab=${tab}#${tab}`;
  const copyLabel = (field: "username" | "password", name: string) => copyState?.field === field
    ? copyState.result === "copied" ? t("已复制", "Copied") : t("请选中内容复制", "Select the value to copy")
    : t(`复制${name}`, `Copy ${name.toLowerCase()}`);
  const passwordMissing = <p className={`${css.accountNote} ${css.credentialMissing}`}>
    {t("绑定时未保存密码。请重新验证同一个 APIHub 账号，密码会加密保存并显示在这里。",
      "No password was saved when linking. Verify the same APIHub account again to save it encrypted and show it here.")}
    {" "}<a className="pf-textlink" href={verifyHref}>{t("重新验证并保存密码", "Verify again to save password")}</a>
  </p>;
  const passwordField = password ? <div className={css.credentialField} data-password="true">
    <span className={css.credentialLabel}>{t("密码", "Password")}</span>
    <code className={css.credentialValue}>{passwordVisible ? password : variant === "claimed" ? "••••••••" : "••••••••••••"}</code>
    <button type="button" className={css.credentialIconButton} onClick={() => setPasswordVisible(value => !value)}
      aria-label={passwordVisible ? t("隐藏密码", "Hide password") : t("显示密码", "Show password")}
      aria-pressed={passwordVisible} title={passwordVisible ? t("隐藏密码", "Hide password") : t("显示密码", "Show password")}>
      <PasswordVisibilityIcon hidden={!passwordVisible}/>
    </button>
    <button type="button" className={css.credentialButton} onClick={() => copy("password", password)} aria-label={t("复制密码", "Copy password")}>
      <Icon name="copy" size={16}/><span aria-live="polite">{copyLabel("password", t("密码", "Password"))}</span>
    </button>
  </div> : <div className={css.credentialField} data-password="missing">
    <span className={css.credentialLabel}>{t("密码", "Password")}</span>
    <span className={css.credentialValueMissing}>{t("未保存", "Not saved")}</span>
  </div>;
  const usernameField = <div className={css.credentialField}>
    <span className={css.credentialLabel}>{t("账号", "Username")}</span>
    <code className={css.credentialValue}>{credentials.username}</code>
    <button type="button" className={css.credentialButton} onClick={() => copy("username", credentials.username)} aria-label={t("复制账号", "Copy username")}>
      <Icon name="copy" size={16}/><span aria-live="polite">{copyLabel("username", t("账号", "Username"))}</span>
    </button>
  </div>;
  if (variant === "claimed") return <section className={`${css.credentialCard} ${css.claimedDetails}`} aria-label={t("已领取账号信息", "Claimed account details")}>
    <div className={`${css.credentialFields} ${css.claimedCredentialFields}`}>
      {usernameField}
      {passwordField}
    </div>
    {!password && passwordMissing}
    {details?.note && <p className={css.accountNote}>{details.note}</p>}
    {details && (details.plan || details.quotes?.length) && <div className={`${css.credentialRates} ${css.claimedCredentialRates}`}>
      {details.plan && <p><strong>{t("套餐", "Plan")}</strong>{details.plan}</p>}
      {!!details.quotes?.length && <div><strong>{t("当前报价", "Current rates")}</strong><ul>{details.quotes.map((quote, index) => <li key={`${index}-${quote}`}>{quote}</li>)}</ul></div>}
    </div>}
  </section>;
  return <section className={css.credentialCard} aria-label={t("已领取账号信息", "Claimed account details")}>
    <p className={css.credentialNotice}><Icon name="check" size={17}/>{t("账号已自动绑定到本站会员账号", "The account is linked to your site account.")}</p>
    <div className={css.credentialFields}>
      {usernameField}
      {passwordField}
    </div>
    {!password && passwordMissing}
    {details && (details.plan || details.quotes?.length) && <div className={css.credentialRates}>
      {details.plan && <p><strong>{t("套餐", "Plan")}</strong>{details.plan}</p>}
      {!!details.quotes?.length && <div><strong>{t("报价", "Rates")}</strong><ul>{details.quotes.map((quote, index) => <li key={`${index}-${quote}`}>{quote}</li>)}</ul></div>}
    </div>}
    {!hideActions && <div className={css.credentialActions}>
      {details?.websiteUrl && <a className="pf-btn" href={details.websiteUrl} target="_blank" rel="noopener noreferrer"><Icon name="upRight" size={16}/>{t("打开工作台", "Open platform")}</a>}
      <a className="pf-btn pf-secondary" href={billLink(details)}><Icon name="bill" size={16}/>{t("查看账单", "View bills")}</a>
    </div>}
  </section>;
}

export function RefreshSeats() {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  return <button type="button" disabled={busy} className="pf-btn pf-secondary" onClick={() => start(() => router.refresh())}>
    <Icon name="refresh" size={16}/>{busy ? t("刷新中", "Refreshing") : t("刷新库存", "Refresh availability")}
  </button>;
}

export function ClaimButton({id, name, memberId, memberName, details, provider}: {id:string;name:string;memberId:string;memberName:string;details?: SeatDisplayDetails;provider?: string | null}) {
  const { locale, t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const checkResult = useRef<HTMLButtonElement>(null);
  const [busy, start] = useTransition();
  const [code, setCode] = useState("");
  const [credentials, setCredentials] = useState<{ username: string; password: string }>();
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);
  useEffect(() => {
    if (uncertain && !busy) checkResult.current?.focus();
  }, [uncertain, busy]);
  if (code) return <CopySeat code={code} credentials={credentials} details={details} stationId={id} provider={provider}/>;
  return <>
    <button type="button" className="pf-btn" disabled={!ready || busy} onClick={() => {setError("");dialog.current?.showModal();}}>{uncertain ? t("查看领取结果", "Check claim result") : t("领取账号", "Claim seat")}<Icon name="arrow" size={16}/></button>
    <dialog className={`pf-dialog ${css.dialog}`} ref={dialog} aria-label={uncertain ? t("查看领取结果", "Check claim result") : t("确认领取账号", "Confirm seat claim")} onCancel={e => {if (busy) e.preventDefault();}}>
      <h2>{uncertain ? t(`「${name}」领取结果待确认`, `Claim pending verification: ${name}`) : t(`确认领取「${name}」？`, `Claim a seat on ${name}?`)}</h2>
      {uncertain ? <p className={css.error} role="alert">{t("网络异常，暂时无法确认是否领取成功。刷新后查看该号台是否显示编号，不会再次提交领取。", "A network error prevented us from confirming your claim. Refresh to check for a seat ID on this platform. This won’t submit another claim.")}</p>
        : <p>{t("编号将绑定到会员 ", "This seat ID will be linked to ")}<strong>{memberName}</strong>{t("。每人每个号台限领一次，确认后不能自行更换。", ". You can claim only one seat per platform and cannot change it yourself after confirming.")}</p>}
      {error && <p className={css.error} role="alert">{error}</p>}
      <div className={css.buttons}>
        <button type="button" className="pf-btn pf-secondary" disabled={busy} onClick={() => dialog.current?.close()}>{uncertain ? t("关闭", "Close") : t("取消", "Cancel")}</button>
        {uncertain ? <button type="button" ref={checkResult} className="pf-btn" disabled={busy} onClick={() => {
          // Force a fresh GET even if this platform is already selected.
          window.location.replace(`/claim?station=${encodeURIComponent(id)}&check=${Date.now()}#claim-selected`);
        }}>{t("刷新并查看结果", "Refresh and check result")}</button>
        : <button type="button" className="pf-btn" disabled={busy} onClick={() => start(async () => {
          setError("");
          try {
            const result = await claimAction(id, memberId);
            if (result.code) {
              dialog.current?.close();
              setCode(result.code);
              setCredentials(result.credentials);
              showFeedback({
                tone: "success",
                message: t(`「${name}」账号领取成功，编号 ${result.code} 已自动绑定到你的会员账号。`, `Seat ${result.code} on ${name} claimed and linked to your account.`),
              });
            } else {
              const msg = result.error ? localizeMessage(result.error, locale) : t("请刷新后重试。", "Refresh and try again.");
              setError(msg);
              showFeedback({ tone: "error", message: msg });
            }
          } catch {
            setUncertain(true);
            showFeedback({
              tone: "warning",
              message: t("网络异常，暂时无法确认是否领取成功。请刷新查看该号台是否已显示编号，不会重复提交。", "A network error prevented confirming your claim. Refresh to check for a seat ID on this platform."),
            });
          }
        })}>{busy ? t("正在分配…", "Assigning…") : t("确认领取", "Confirm claim")}</button>}
      </div>
    </dialog>
  </>;
}

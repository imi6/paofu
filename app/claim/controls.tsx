"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/portal-icons";
import { useI18n } from "@/components/i18n";
import { localizeMessage } from "@/lib/i18n";
import { claimAction } from "./actions";
import css from "./seats.module.css";

export function CopySeat({code}: {code: string}) {
  const { t } = useI18n();
  const [hint, setHint] = useState<"copied" | "manual" | null>(null);
  return <div className={css.code}>
    <code>{code}</code>
    <button type="button" className="pf-textlink" onClick={async () => {
      try { await navigator.clipboard.writeText(code); setHint("copied"); }
      catch { setHint("manual"); }
    }}><Icon name="copy" size={16}/><span aria-live="polite">{hint === "copied" ? t("已复制", "Copied")
      : hint === "manual" ? t("请长按或选中编号复制", "Press and hold or select the ID to copy it") : t("复制编号", "Copy seat ID")}</span></button>
  </div>;
}

export function RefreshSeats() {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  return <button type="button" disabled={busy} className="pf-btn pf-secondary" onClick={() => start(() => router.refresh())}>
    <Icon name="refresh" size={16}/>{busy ? t("刷新中", "Refreshing") : t("刷新库存", "Refresh availability")}
  </button>;
}

export function ClaimButton({id, name, memberId, memberName}: {id:string;name:string;memberId:string;memberName:string}) {
  const { locale, t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const [code, setCode] = useState("");
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);
  if (code) return <CopySeat code={code}/>;
  return <>
    <button type="button" className="pf-btn" disabled={!ready || busy} onClick={() => {setError("");dialog.current?.showModal();}}>{t("领取席位", "Claim seat")}<Icon name="arrow" size={16}/></button>
    <dialog className={`pf-dialog ${css.dialog}`} ref={dialog} aria-label={t("确认领取席位", "Confirm seat claim")} onCancel={e => {if (busy) e.preventDefault();}}>
      <h2>{t(`确认领取「${name}」？`, `Claim a seat on ${name}?`)}</h2>
      <p>{t("编号将绑定到会员 ", "This seat ID will be linked to ")}<strong>{memberName}</strong>{t("。每人每个号台限领一次，确认后不能自行更换。", ". You can claim only one seat per platform and cannot change it yourself after confirming.")}</p>
      {error && <p className={css.error} role="alert">{error}</p>}
      <div className={css.buttons}>
        <button className="pf-btn pf-secondary" disabled={busy} onClick={() => dialog.current?.close()}>{t("取消", "Cancel")}</button>
        <button className="pf-btn" disabled={busy} onClick={() => start(async () => {
          try {
            const result = await claimAction(id, memberId);
            if (result.code) { dialog.current?.close(); setCode(result.code); }
            else setError(result.error ? localizeMessage(result.error, locale) : t("请刷新后重试。", "Refresh and try again."));
          } catch { setError(t("网络异常。请刷新库存查看是否已经领取，重试不会重复分配。", "Network error. Refresh availability to see if you received a seat. Retrying won't assign a second seat.")); }
        })}>{busy ? t("正在分配…", "Assigning…") : t("确认领取", "Confirm claim")}</button>
      </div>
    </dialog>
  </>;
}

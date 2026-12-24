"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n";
import { FeedbackNotice } from "@/components/feedback-popup";
import { telegramAction, type TelegramCommand, type TelegramView } from "./telegram-actions";
import css from "../claim/seats.module.css";
import styles from "./telegram.module.css";

function TelegramId({ value }: { value: string }) {
  const { t } = useI18n();
  const [feedback, setFeedback] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 2500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback("copied");
    } catch {
      setFeedback("failed");
    }
  }

  return <div className={styles.identity}>
    <span>{t("Telegram ID：", "Telegram ID: ")}<strong>{value}</strong></span>
    <button type="button" className="pf-textlink" onClick={copy} aria-live="polite">
      {feedback === "copied" ? t("已复制", "Copied") : t("复制", "Copy")}
    </button>
    {feedback === "failed" && <span className={styles.error} role="alert">{t("复制失败，请手动复制。", "Could not copy. Please copy the ID manually.")}</span>}
  </div>;
}

// Only the response that starts a request includes the private chat URL.
function mergeView(old: TelegramView, next: TelegramView): TelegramView {
  if (next.kind === "pending" && old.kind === "pending" && old.ref === next.ref && !next.telegramId && !next.url) {
    return { ...next, url: old.url };
  }
  return next;
}

export function TelegramPanel({ memberId, initial }: { memberId: string; initial: TelegramView }) {
  const { t } = useI18n();
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [running, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = running || refreshing;
  const [error, setError] = useState<TelegramCommand["action"] | null>(null);
  const active = useRef<TelegramCommand | null>(null);
  const pending = view.kind === "pending" ? view : null;
  const ref = pending?.ref;

  useEffect(() => {
    if (active.current) return;
    setView(old => mergeView(old, initial));
    setError(null);
  }, [initial]);

  const run = useCallback(async (command: TelegramCommand) => {
    // A delayed poll must not replace the result of an explicit user action.
    const poll = command.action === "status";
    if (active.current && (poll || active.current.action !== "status")) return;
    active.current = command;
    if (!poll) {
      setBusy(true);
      setError(null);
    }
    try {
      const next = await telegramAction(memberId, command);
      if (active.current !== command) return;
      if (next.kind === "failed") {
        setError(command.action);
        return;
      }
      setError(old => poll && next.kind === "pending" && old !== "status" ? old : null);
      setView(old => mergeView(old, next));
      if (command.action === "unlink" && next.kind === "pending") {
        router.replace("/me?bind=1#telegram");
        router.refresh();
      }
      if (next.kind === "linked" && command.action !== "notifications") router.refresh();
    } catch {
      if (active.current === command) setError(command.action);
    } finally {
      if (active.current === command) {
        active.current = null;
        setBusy(false);
      }
    }
  }, [memberId, router]);

  useEffect(() => {
    if (!ref) return;
    const refresh = () => {
      if (!document.hidden) void run({ action: "status", ref });
    };
    const timer = window.setInterval(refresh, 4000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [ref, run]);

  const readyId = pending?.confirmed && pending.telegramId;
  return <section id="telegram" className={`${css.panel} ${styles.panel}`} aria-labelledby="telegram-title" aria-busy={busy}>
    <h2 id="telegram-title">Telegram <span>{view.kind === "linked" ? t("已绑定", "Linked") : t("账号绑定", "Account linking")}</span></h2>
    {view.kind === "session" && <p role="alert">{t("登录已失效或账号已切换。", "Your session expired or your account changed.")} <a href="/me?bind=1#telegram" className="pf-textlink">{t("重新登录", "Sign in again")}</a></p>}
    {view.kind === "disabled" && <p>{t("本站尚未启用 Telegram 绑定。", "Telegram linking is not enabled on this site.")}</p>}
    {view.kind === "failed" && <button type="button" className="pf-btn pf-secondary" onClick={() => run({action:"status"})}>{t("重新加载", "Reload")}</button>}
    {(view.kind === "idle" || view.kind === "expired" || view.kind === "cancelled") && <>
      {view.kind === "expired" && <FeedbackNotice tone="warning" message={t("请求已过期、被拒绝或已失效，请重新发起绑定。", "This request expired, was declined or is no longer valid. Start again.")} />}
      {view.kind === "cancelled" && <FeedbackNotice tone="info" message={t("已取消绑定请求。", "Link request cancelled.")} />}
      <p>{t("绑定自己的 Telegram 账号后，即可管理实时通知。无需提供密码或登录码。", "Link your own Telegram account to manage real-time notifications. No passwords or sign-in codes are needed.")}</p>
      <div className={css.buttons}><button type="button" className="pf-btn" disabled={busy} onClick={() => run({action:"start"})}>
        {view.kind === "idle" ? t("绑定 Telegram", "Link Telegram") : t("重新发起绑定", "Start again")}
      </button></div>
    </>}
    {pending && <>
      <div className={styles.reference}>
        <div>{t("核对码", "Reference code")} <code>{pending.ref}</code></div>
        <small>{t("到期时间（北京）", "Expires (Beijing time)")} {new Date(pending.expiresAt + 8 * 3600000).toISOString().slice(11, 19)}</small>
      </div>
      <div role="status" aria-atomic="true">
        {pending.telegramId && <TelegramId key={pending.telegramId} value={pending.telegramId} />}
        <p>{readyId ? t("Telegram 已确认。请再核对私聊中的 ID 和核对码，确认是本人后在此完成绑定。不一致请取消。", "Confirmed in Telegram. Check the ID and reference code against the private chat. Finish here only if both match your account. Otherwise, cancel.") :
          pending.telegramId ? t("请核对私聊中的 ID 和核对码，在 Telegram 确认后切回此页。", "Check the ID and reference code in the private chat, confirm in Telegram, then return here.") :
          pending.url ? t("用本人的 Telegram 打开私聊，点击「开始」，核对上方核对码并确认，再切回此页。请勿分享链接。", "Open the private chat with your own Telegram account. Tap Start, check the reference code, confirm, then return here. Do not share the link.") :
          t("请在已打开的私聊中核对并确认。若没有保留链接，请取消后重新发起。", "Check and confirm in the private chat you opened. If you lost the link, cancel and start again.")}</p>
      </div>
      <div className={css.buttons}>
        {pending.url && !pending.telegramId && !busy && <a href={pending.url} target="_blank" rel="noopener noreferrer" className="pf-btn">{t("打开 Telegram 私聊", "Open Telegram chat")}</a>}
        {readyId && <button type="button" className="pf-btn" disabled={busy} onClick={() => run({ action:"finish", ref:pending.ref, telegramId:readyId })}>{t("已核对 ID，完成绑定", "ID verified — finish linking")}</button>}
        <button type="button" className="pf-btn pf-secondary" disabled={busy} onClick={() => run({ action:"status", ref:pending.ref })}>{t("刷新状态", "Check status")}</button>
        <button type="button" className="pf-textlink" disabled={busy} onClick={() => run({ action:"cancel", ref:pending.ref })}>{t("取消绑定请求", "Cancel request")}</button>
      </div>
    </>}
    {view.kind === "linked" && <>
      <TelegramId key={view.telegramId} value={view.telegramId} />
      <div className={css.buttons}>
        <button type="button" className="pf-btn pf-secondary" disabled={busy} onClick={() => startRefresh(() => router.refresh())}>
          {refreshing ? t("刷新中…", "Refreshing…") : t("刷新资料", "Refresh profile")}
        </button>
        {!view.switchBlocked && <button type="button" className="pf-btn pf-secondary" disabled={busy} onClick={() => {
          if (window.confirm(t(
            `确定解绑 Telegram ID ${view.telegramId} 并切换账号？旧账号将无法再用于登录或接收通知。`,
            `Unlink Telegram ID ${view.telegramId} and switch accounts? The old account will no longer be able to sign in or receive notifications.`,
          ))) void run({ action: "unlink", telegramId: view.telegramId });
        }}>{t("切换 TG 账号", "Switch Telegram account")}</button>}
      </div>
      {view.switchBlocked === "native" && <p>{t("Telegram 是此会员唯一的登录方式，无法切换。", "You cannot switch accounts because Telegram is your only sign-in method.")}</p>}
      {view.switchBlocked === "disabled" && <p>{t("本站尚未启用 Telegram 绑定，暂时无法切换。", "You cannot switch accounts while Telegram linking is disabled.")}</p>}
      {view.notifications === null ? <p>{t("本站尚未启用 Telegram 实时通知。", "Real-time Telegram notifications are not enabled on this site.")}</p> :
        <label className={styles.toggle}>
          <input type="checkbox" role="switch" checked={view.notifications} disabled={busy} onChange={e => run({action:"notifications", enabled:e.currentTarget.checked})}/>
          {t("接收 Telegram 实时通知", "Receive real-time Telegram notifications")}
        </label>}
    </>}
    {(view.kind === "failed" || error) && <FeedbackNotice tone="error" message={error === "finish" ?
      t("绑定未完成。请检查该 Telegram 账号是否已绑定其他会员，或取消后重试。", "Could not finish linking. Check whether this Telegram account is already linked to another member, or cancel and retry.") :
      error === "unlink" ? t("切换未完成，请刷新资料后重试。", "Could not switch accounts. Refresh your profile and try again.") :
      t("暂时无法完成操作，请重试。", "Could not complete the request. Please try again.")} />}
  </section>;
}

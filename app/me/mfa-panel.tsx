"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { FeedbackNotice } from "@/components/feedback-popup";
import { Icon } from "@/components/portal-icons";
import { SiteIcon } from "@/components/icon-provider";
import { mfaAction, type MfaCommand, type MfaView } from "./mfa-actions";
import css from "../claim/seats.module.css";
import styles from "./mfa.module.css";

export function MfaPanel({ memberId, initial }: { memberId: string; initial: MfaView }) {
  const { t } = useI18n();
  const [view, setView] = useState(initial);
  const [disabling, setDisabling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<"secret" | "codes" | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const ready = view.kind === "ready" ? view : null;
  const setup = view.kind === "setup" ? view : null;
  const done = view.kind === "enabled" || view.kind === "disabled";

  useEffect(() => {
    if (!copiedTarget) return;
    const timer = window.setTimeout(() => setCopiedTarget(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedTarget]);

  useEffect(() => {
    if (!setup || busy) return;
    const timer = window.setTimeout(() => {
      setFailed(false);
      setView({ kind: "expired" });
    }, Math.max(0, setup.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [setup, busy]);

  useEffect(() => {
    // Don't show setup or recovery data again on a back/forward cache restore.
    const forget = () => {
      if (input.current) input.current.value = "";
      setView({ kind: "session" });
    };
    window.addEventListener("pagehide", forget);
    return () => window.removeEventListener("pagehide", forget);
  }, []);

  async function copyText(text: string, target: "secret" | "codes") {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(target);
    } catch { /* ignore clipboard refusal */ }
  }

  async function run(command: MfaCommand) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const result = await mfaAction(memberId, command);
      if (result.kind === "failed") setFailed(true);
      else setView(result);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !input.current) return;
    const code = input.current.value.trim();
    input.current.value = "";
    if (setup) void run({ action: "confirm", ref: setup.ref, expiresAt: setup.expiresAt, code });
    else if (ready?.enabled && disabling) void run({ action: "disable", ref: ready.ref, code });
  }

  return <section id="mfa" className={`${css.panel} ${styles.panel}`} aria-labelledby="mfa-title" aria-busy={busy}>
    <h2 id="mfa-title">{t("双重验证 (2FA)", "Two-factor authentication (2FA)")}
      {ready && <span data-enabled={ready.enabled ? "true" : "false"}>{ready.enabled ? t("已开启", "On") : t("未开启", "Off")}</span>}
    </h2>
    {ready && !disabling && <>
      <p>{ready.enabled ? t("每次登录时，需要提供验证器动态码或一次性恢复码。", "Each sign-in requires an authenticator code or a single-use recovery code.") :
        t("使用验证器应用为账号增加一层保护。开启后，所有设备都需重新登录。", "Protect your account with an authenticator app. Enabling 2FA signs you out on all devices.")}</p>
      <div className={css.buttons}>
        {ready.enabled ? <button type="button" className="pf-btn pf-secondary" onClick={() => setDisabling(true)}>{t("关闭双重验证", "Turn off 2FA")}</button> :
          <button type="button" className="pf-btn" disabled={busy} onClick={() => run({ action: "begin", ref: ready.ref })}>{t("开启双重验证", "Set up 2FA")}</button>}
      </div>
    </>}
    {setup && <>
      <p>{t("使用验证器应用扫描二维码，或手动输入下方密钥。请勿分享二维码或密钥。", "Scan the QR code with your authenticator app or enter the setup key below. Keep both private.")}</p>
      <img className={styles.qr} src={setup.qr} alt={t("验证器设置二维码", "Authenticator setup QR code")} width="256" height="256" draggable={false}/>
      <details className={styles.key}>
        <summary>
          <SiteIcon iconKey="chevronDown" size={14} className="pf-disclosure" />
          {t("手动输入密钥", "Manual setup key")}
        </summary>
        <div className={styles.secretRow}>
          <code dir="ltr">{setup.secret}</code>
          <button type="button" className={styles.copyBtn} data-copied={copiedTarget === "secret" ? "true" : "false"} onClick={() => void copyText(setup.secret, "secret")}>
            <Icon name={copiedTarget === "secret" ? "check" : "copy"} size={13} />
            {copiedTarget === "secret" ? t("已复制", "Copied") : t("复制密钥", "Copy key")}
          </button>
        </div>
      </details>
      <p>{t("请在此时间前完成验证（北京时间）：", "Verify before (Beijing time): ")}{new Date(setup.expiresAt + 8 * 3600000).toISOString().slice(11, 19)}</p>
    </>}
    {(setup || (ready?.enabled && disabling)) && <form method="post" onSubmit={submit} autoComplete="off">
      {!setup && <p>{t("关闭后，现有恢复码将作废，所有设备都需重新登录。", "Turning off 2FA invalidates all recovery codes and signs you out on every device.")}</p>}
      <label className={styles.field}>
        {setup ? t("验证器的 6 位动态码", "6-digit authenticator code") : t("动态码或恢复码", "Authenticator or recovery code")}
        <input ref={input} required type="text" inputMode={setup ? "numeric" : "text"} pattern={setup ? "[0-9]{6}" : undefined}
          maxLength={setup ? 6 : 128} autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={busy}/>
      </label>
      <div className={css.buttons}>
        <button className="pf-btn" type="submit" disabled={busy}>{setup ? t("验证并开启", "Verify and enable") : t("确认关闭", "Confirm and disable")}</button>
        <button className="pf-textlink" type="button" disabled={busy} onClick={() => {
          setFailed(false);
          setDisabling(false);
          setView(initial);
        }}>{t("取消", "Cancel")}</button>
      </div>
    </form>}
    {failed && <FeedbackNotice tone="error" message={setup || disabling ?
      t("验证未完成。请检查验证码，或稍后使用新码重试。", "Verification failed. Check your code or try a new one later.") :
      t("暂时无法开启双重验证，请稍后重试。", "Could not start setup. Please try again later.")} />}
    {view.kind === "expired" && <>
      <FeedbackNotice tone="warning" message={t("设置已过期，请重新开启。", "Setup expired. Please start again.")} />
      <div className={css.buttons}><button type="button" className="pf-btn" onClick={() => setView(initial)}>{t("返回设置", "Back to settings")}</button></div>
    </>}
    {view.kind === "reauth" && <>
      <p role="alert">{t("为保护账号，请先退出并重新登录，再开启双重验证。", "For your security, sign out and sign back in before enabling 2FA.")}</p>
      <form className={css.buttons} action="/member-auth" method="post">
        <button type="submit" name="action" value="logout" className="pf-btn">{t("退出并重新登录", "Sign out and sign in again")}</button>
      </form>
    </>}
    {(view.kind === "session" || view.kind === "failed") && <>
      <p role="alert">{view.kind === "session" ? t("登录已失效或账号已切换，请刷新并确认当前账号。", "Your session expired or changed. Reload and check your account.") :
        t("暂时无法读取双重验证状态。", "Could not load your 2FA settings.")}</p>
      <div className={css.buttons}><button type="button" className="pf-btn pf-secondary" onClick={() => window.location.reload()}>{t("重新加载", "Reload")}</button></div>
    </>}
    {done && <>
      <FeedbackNotice tone="success" message={view.kind === "enabled" ? t("双重验证已开启。所有设备已退出，请使用新的动态码重新登录。", "2FA is on. All devices have been signed out. Use a new authenticator code to sign in again.") :
        t("双重验证已关闭。所有设备已退出，请重新登录。", "2FA is off. All devices have been signed out. Sign in again.")} />
      <p>{view.kind === "enabled" ? t("双重验证已开启。所有设备已退出，请使用新的动态码重新登录。", "2FA is on. All devices have been signed out. Use a new authenticator code to sign in again.") :
        t("双重验证已关闭。所有设备已退出，请重新登录。", "2FA is off. All devices have been signed out. Sign in again.")}</p>
      {view.kind === "enabled" && <>
        <div className={styles.codesHeader}>
          <p><strong>{t("恢复码仅显示这一次。", "Recovery codes are shown only once.")}</strong> {t("请立即离线保管。每个恢复码只能使用一次。", "Save them securely offline now. Each code works only once.")}</p>
          <button type="button" className={styles.copyBtn} data-copied={copiedTarget === "codes" ? "true" : "false"} onClick={() => void copyText(view.codes.join("\n"), "codes")}>
            <Icon name={copiedTarget === "codes" ? "check" : "copy"} size={13} />
            {copiedTarget === "codes" ? t("已复制全部", "Copied all") : t("复制全部恢复码", "Copy all codes")}
          </button>
        </div>
        <ul className={styles.codes} dir="ltr">{view.codes.map((code, index) => <li key={index}><code>{code}</code></li>)}</ul>
      </>}
      <div className={css.buttons}><button type="button" className="pf-btn" onClick={() => {
        setView({ kind: "session" });
        window.location.replace("/me");
      }}>{view.kind === "enabled" ? t("已保存恢复码，重新登录", "Codes saved — sign in again") : t("重新登录", "Sign in again")}</button></div>
    </>}
  </section>;
}

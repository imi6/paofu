"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { FeedbackNotice } from "@/components/feedback-popup";
import { Turnstile } from "@/components/turnstile";
import { localizeMessage } from "@/lib/i18n";
import styles from "@/components/member-login.module.css";

export function PasswordResetForm({ siteKey, onBack, onDone }: {
  siteKey?: string | null;
  onBack: () => void;
  onDone: () => void;
}) {
  const { locale, t } = useI18n();
  const [turnstileToken, setTurnstileToken] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const [busy, setBusy] = useState<"code" | "reset" | null>(null);
  const [error, setError] = useState("");
  const [errorSeq, setErrorSeq] = useState(0);
  const [sent, setSent] = useState<{ email: string; ref: string } | null>(null);
  const [notice, setNotice] = useState("");
  const emailInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const passwordHelp = useId();
  const needsToken = !!siteKey && !turnstileToken;

  function fail(message: string) {
    setError(message);
    setErrorSeq(n => n + 1);
  }

  async function post(fields: Record<string, string>) {
    const response = await fetch("/member-auth", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...fields, turnstileToken }),
    });
    const result = await response.json();
    return { response, result };
  }

  function consumeToken() {
    if (siteKey) {
      setTurnstileToken("");
      setResetKey(k => k + 1);
    }
  }

  async function sendCode() {
    const input = emailInput.current;
    if (busy || needsToken || !input?.reportValidity()) return;
    setBusy("code");
    setError("");
    setNotice("");
    const email = input.value;
    consumeToken();
    try {
      const { response, result } = await post({ action: "passwordResetCode", email });
      if (result.error) return fail(result.error);
      if (!response.ok || result.state !== "emailSent" || typeof result.emailRef !== "string" || !result.emailRef) {
        return fail(t("验证码发送失败，请稍后重试。", "Could not send the code. Try again later."));
      }
      setSent({ email, ref: result.emailRef });
      setNotice(t("如果该邮箱已注册本站账号，验证码已发送，请查看邮箱。", "If this email is registered, a code has been sent. Check your inbox."));
      window.setTimeout(() => codeInput.current?.focus(), 0);
    } catch {
      fail(t("暂时无法连接，请重试。", "Unable to connect. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || needsToken) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email") ?? "");
    const emailCode = String(data.get("emailCode") ?? "").trim();
    const password = String(data.get("password") ?? "");
    const confirm = String(data.get("confirm") ?? "");
    if (!sent || sent.email !== email) return fail(t("请先获取邮箱验证码。", "Request an email code first."));
    if (password !== confirm) return fail(t("两次输入的密码不一致。", "The passwords do not match."));
    setBusy("reset");
    setError("");
    consumeToken();
    try {
      const { response, result } = await post({
        action: "passwordReset", email, emailRef: sent.ref, emailCode, password,
      });
      if (result.error) return fail(result.error);
      if (!response.ok || result.state !== "passwordReset") {
        return fail(t("密码重置失败，请稍后重试。", "Could not reset the password. Try again later."));
      }
      setNotice(t("密码已重置，请使用新密码登录。", "Password reset. Sign in with your new password."));
      form.reset();
      onDone();
    } catch {
      fail(t("暂时无法连接，请重试。", "Unable to connect. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={styles.stack}>
      <header className={styles.authHeader}>
        <div className={styles.authTitleGroup}>
          <div>
            <h2>{t("找回密码", "Reset password")}</h2>
            <p>{t("通过注册邮箱验证码重置本站登录密码。", "Reset your site password with a code sent to your registered email.")}</p>
          </div>
        </div>
      </header>
      <form className={styles.stack} onSubmit={onSubmit} autoComplete="off">
        <label className={styles.fieldLabel}>
          <span>{t("注册邮箱", "Registered email")}</span>
          <input
            ref={emailInput}
            type="email"
            name="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={254}
            required
            readOnly={!!busy}
            placeholder="name@example.com"
          />
        </label>
        <button className={styles.secondary} type="button" onClick={sendCode} disabled={!!busy || needsToken}>
          {busy === "code" ? t("发送中…", "Sending…") : sent ? t("重新发送验证码", "Resend code") : t("获取邮箱验证码", "Send email code")}
        </button>
        {sent && (
          <>
            <label className={styles.fieldLabel}>
              <span>{t("6 位邮箱验证码", "6-digit email code")}</span>
              <input
                ref={codeInput}
                name="emailCode"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                readOnly={!!busy}
                placeholder="000000"
              />
            </label>
            <label className={styles.fieldLabel}>
              <span>{t("新密码（15–128 位）", "New password (15–128 chars)")}</span>
              <input
                type="password"
                name="password"
                autoComplete="new-password"
                minLength={15}
                maxLength={128}
                required
                readOnly={!!busy}
                aria-describedby={passwordHelp}
                placeholder={t("请设置至少 15 位独立密码", "At least 15 characters")}
              />
            </label>
            <label className={styles.fieldLabel}>
              <span>{t("确认新密码", "Confirm new password")}</span>
              <input
                type="password"
                name="confirm"
                autoComplete="new-password"
                minLength={15}
                maxLength={128}
                required
                readOnly={!!busy}
                placeholder={t("再次输入新密码", "Repeat the new password")}
              />
            </label>
            <p id={passwordHelp} className={styles.help}>
              {t("仅限本站独立密码，切勿复用交易所或外部平台密码。重置后所有已登录设备会被退出。", "Use a dedicated site password, never reuse external passwords. All signed-in devices will be signed out.")}
            </p>
          </>
        )}
        {siteKey && (
          <div className={styles.verification}>
            <Turnstile key={`${locale}:${siteKey}`} siteKey={siteKey} action="member_auth" onToken={setTurnstileToken} resetKey={resetKey} />
            {needsToken && !busy && (
              <p className={styles.help} role="status">{t("请先完成上方人机验证再继续。", "Complete the security check above to continue.")}</p>
            )}
          </div>
        )}
        {notice && <FeedbackNotice tone="success" message={notice} triggerKey={notice} />}
        {error && <FeedbackNotice tone="error" message={localizeMessage(error, locale)} triggerKey={errorSeq} />}
        {sent && (
          <button className={styles.primary} disabled={!!busy || needsToken}>
            <span>{busy === "reset" ? t("正在重置…", "Resetting…") : t("重置密码", "Reset password")}</span>
          </button>
        )}
      </form>
      <button className={styles.link} type="button" disabled={!!busy} onClick={onBack}>
        {t("返回登录", "Back to sign in")}
      </button>
    </div>
  );
}

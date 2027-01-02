"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { FeedbackNotice } from "@/components/feedback-popup";
import { BrandMark, Icon, InlineIcon } from "@/components/portal-icons";
import { Turnstile } from "@/components/turnstile";
import { localizeMessage } from "@/lib/i18n";
import type { PublicRegistration } from "@/lib/registration-types";
import styles from "@/components/member-login.module.css";
import { PasswordResetForm } from "./password-reset-form";
import { emailView, recordSend, type EmailProgress } from "./email-progress";

const steps = [
  { state: "waiting", zh: "打开机器人", en: "Open bot" },
  { state: "code", zh: "填 8 位本站码", en: "Enter 8-digit code" },
  { state: "confirm", zh: "确认登录", en: "Confirm" },
] as const;

const expired = "本次登录已失效，请重新发起登录并使用新的核对码。";
const pollError = "暂时无法获取登录状态，正在重试…";
const networkError = "暂时无法连接，请重试。";
const cancelError = "未能确认取消，请勿继续使用原链接。可重新发起登录。";
const cancelMfaError = "未能确认取消两步验证，请重新登录。";

const clientErrors = new Map([
  [expired, "This sign-in request has expired. Start again and use the new reference code."],
  [pollError, "Unable to check your sign-in status. Retrying…"],
  [networkError, "Unable to connect. Please try again."],
  [cancelError, "We couldn’t confirm cancellation. Do not use the original link. You can start a new sign-in request."],
  [cancelMfaError, "We couldn’t confirm cancellation of two-step verification. Please sign in again."],
]);

type Challenge = {
  ref: string;
  url: string;
  expiresAt: number;
  state: (typeof steps)[number]["state"];
  telegramId?: string;
};

type Action = "login" | "register" | "emailCode" | "start" | "status" | "cancel" | "mfa" | "cancelMfa";

type LoginProps = {
  next: string;
  bot?: string;
  local: boolean;
  siteKey?: string | null;
  registration?: PublicRegistration;
  initialRegister?: boolean;
  compact?: boolean;
};

function remaining(expiresAt: number) {
  return Math.max(0, Math.min(300, Math.ceil((expiresAt - Date.now()) / 1000)));
}

function TelegramGlyph({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M20.7 4.3a1.2 1.2 0 0 0-1.26-.2L3.56 10.42c-.9.36-.88 1.64.03 1.97l4.06 1.46 1.56 4.86c.26.8 1.28 1.02 1.85.4l2.35-2.55 4.2 3.1c.75.55 1.82.14 2.01-.78l2.24-13.2a1.2 1.2 0 0 0-1.16-1.38ZM9.1 13.3l8.36-5.22-6.64 6.62-.26 2.86-1.46-4.26Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function LoginForm({
  next,
  bot,
  local,
  siteKey,
  registration,
  initialRegister = false,
  compact = false,
}: LoginProps) {
  const { locale, t } = useI18n();
  const canRegister = local && !!registration?.localEnabled && registration.registrationOpen;
  const [wantsRegister, setRegister] = useState(canRegister && initialRegister);
  const [resetMode, setResetMode] = useState(false);
  const register = canRegister && wantsRegister;
  const verifyEmail = register && registration.emailMode === "verified";
  const emailInput = useRef<HTMLInputElement>(null);
  const emailCodeInput = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<EmailProgress[]>([]);
  const [emailValue, setEmailValue] = useState("");
  const [emailNow, setEmailNow] = useState(0);
  const focusAfterSend = useRef(false);
  const { emailProof, resendSeconds } = emailView(progress, emailValue, emailNow);
  const emailHelp = useId();
  const minPasswordLength = register ? 15 : 10;
  const [turnstileToken, setTurnstileToken] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const needsToken = !!siteKey && !turnstileToken;
  const [factor, setFactor] = useState<"totp" | "recovery" | null>(null);
  const recovery = factor === "recovery";
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [opened, setOpened] = useState(false);
  const [retry, setRetry] = useState(false);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const [errorSeq, setErrorSeq] = useState(0);
  const pending = useRef<{ controller: AbortController; poll: boolean } | null>(null);
  const stopPolling = useRef<(() => void) | null>(null);
  const passwordHelp = useId();
  const factorTitle = useId();
  const codeHelp = useId();
  const ref = challenge?.ref;
  const state = challenge?.state;
  const expiresAt = challenge?.expiresAt;

  const recordError = useCallback((msg: string) => {
    setError(msg);
    if (msg) setErrorSeq((n) => n + 1);
  }, []);

  const stopRequest = useCallback(() => {
    pending.current?.controller.abort();
    pending.current = null;
  }, []);
  useEffect(() => stopRequest, [stopRequest]);
  useEffect(() => {
    setTurnstileToken("");
  }, [locale, siteKey]);

  useEffect(() => {
    if (!progress.length) return;
    const tick = () => {
      const now = Date.now();
      setEmailNow(now);
      if (progress.some((item) => item.expiresAt <= now)) {
        setProgress((items) => items.filter((item) => item.expiresAt > now));
      }
    };
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [progress]);

  useEffect(() => {
    if (emailProof && focusAfterSend.current) emailCodeInput.current?.focus();
    focusAfterSend.current = false;
  }, [emailProof]);

  const finish = useCallback(
    (message: string) => {
      stopPolling.current?.();
      stopRequest();
      setBusy(null);
      setChallenge(null);
      setFactor(null);
      setRetry(!factor && Boolean(message));
      recordError(message);
    },
    [factor, recordError, stopRequest],
  );

  const submit = useCallback(
    async (action: Action, fields: Record<string, string> = {}) => {
      const initial = action === "login" || action === "register" || action === "emailCode" || action === "start";
      if (initial && needsToken) return;
      const poll = action === "status" && !fields.code;
      // A user action may replace a background check, never the other way around.
      if (pending.current) {
        if (poll || !pending.current.poll) return;
        stopRequest();
      }
      if (expiresAt && !remaining(expiresAt)) return finish(expired);
      const request = { controller: new AbortController(), poll };
      pending.current = request;
      // Consume the captured token now. A late response must not reset a newer widget.
      if (initial && siteKey) {
        setTurnstileToken("");
        setResetKey((key) => key + 1);
      }
      if (!poll) {
        setBusy(action);
        if (action === "login" || action === "register") setRetry(false);
        setError("");
      }
      const failed = () => {
        if (pending.current !== request) return;
        if (action === "cancel") return finish(cancelError);
        if (action === "cancelMfa") return finish(cancelMfaError);
        stopRequest();
        setBusy(null);
        recordError(poll && state !== "code" ? pollError : networkError);
      };
      const timeoutMs = action === "emailCode" ? 40_000 : 12_000;
      const started = Date.now();
      const deadline = started + timeoutMs;
      const timeout = window.setTimeout(failed, timeoutMs);
      try {
        const response = await fetch("/member-auth", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(initial ? { action, ...fields, turnstileToken } : { action, ...fields }),
          signal: request.controller.signal,
        });
        const result = await response.json();
        if (pending.current !== request) return;
        if (Date.now() >= deadline) return failed();
        if (action === "emailCode") {
          if (emailInput.current?.value !== fields.email) return;
          if (result.error) return recordError(result.error);
          if (!response.ok || result.state !== "emailSent" || typeof result.emailRef !== "string" || !result.emailRef) return failed();
          const delay = Number.isInteger(result.retryAfter) && result.retryAfter > 0 ? result.retryAfter : 60;
          const now = Date.now();
          focusAfterSend.current = true;
          setEmailValue(fields.email);
          setEmailNow(now);
          setProgress((items) => recordSend(items, fields.email, result.emailRef, delay, started, now));
          return;
        }
        if (action === "cancelMfa") return finish(result.error || "");
        if (result.state === "mfa") {
          // Detach timers and focus listeners before React commits the next screen.
          stopPolling.current?.();
          setChallenge(null);
          setRegister(false);
          setRetry(false);
          setFactor((current) => current ?? "totp");
          recordError(result.hint ?? "");
          return;
        }
        if (expiresAt && !remaining(expiresAt)) return finish(expired);
        if (result.error) {
          if (fields.ref || action === "mfa") return finish(result.error);
          recordError(result.error);
        } else if (result.state === "cancelled") {
          finish("");
        } else if (result.state === "done") {
          stopPolling.current?.();
          setChallenge(null);
          window.location.replace(next);
        } else if (action === "start") {
          if (!result.ref || !result.url?.startsWith(`https://t.me/${bot}?start=`) || !Number.isFinite(result.expiresAt)) return failed();
          const left = remaining(result.expiresAt);
          if (!left) return finish(expired);
          setSeconds(left);
          setOpened(false);
          setRetry(false);
          setChallenge({ ref: result.ref, url: result.url, expiresAt: result.expiresAt, state: "waiting" });
        } else if (result.state === "waiting" || result.state === "code" || result.state === "confirm") {
          setError((old) => (poll && state === "code" && result.state === "code" && old !== networkError ? old : result.hint ?? ""));
          setChallenge((old) => old && { ...old, state: result.state, telegramId: result.telegramId });
        } else {
          failed();
        }
      } catch {
        failed();
      } finally {
        window.clearTimeout(timeout);
        if (pending.current === request) {
          pending.current = null;
          if (!poll) setBusy(null);
        }
      }
    },
    [bot, expiresAt, finish, needsToken, next, recordError, siteKey, state, stopRequest, turnstileToken],
  );

  useEffect(() => {
    if (!ref || !expiresAt) return;
    const tick = () => {
      const left = remaining(expiresAt);
      if (left) setSeconds(left);
      else finish(expired);
      return left;
    };
    const refresh = () => {
      if (!document.hidden && tick()) void submit("status", { ref });
    };
    const clock = window.setInterval(tick, 1000);
    // A denial in chat must reach the original page even while the user is typing.
    const timer = window.setInterval(refresh, state === "code" ? 5000 : 2500);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    const stop = () => {
      window.clearInterval(clock);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      stopPolling.current = null;
    };
    stopPolling.current = stop;
    return stop;
  }, [expiresAt, finish, ref, state, submit]);

  function switchMode(toRegister: boolean) {
    if (busy || register === toRegister) return;
    setRegister(toRegister);
    setProgress([]);
    setEmailValue("");
    setError("");
    setRetry(false);
  }

  function sendEmailCode() {
    const input = emailInput.current;
    if (!verifyEmail || busy || needsToken || !input?.reportValidity()) return;
    if (emailView(progress, input.value, Date.now()).resendSeconds) return;
    void submit("emailCode", { email: input.value });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    if (factor) {
      void submit("mfa", { code: String(data.get("code")).trim() });
    } else if (challenge) {
      void submit("status", { ref: challenge.ref, code: String(data.get("code")) });
    } else {
      if (needsToken) return;
      const credentials = { name: String(data.get("name")), password: String(data.get("password")) };
      if (register) {
        const raw = String(data.get("email") ?? "");
        const email = verifyEmail ? raw : raw.trim();
        const now = Date.now();
        if (verifyEmail && (!emailProof || emailView(progress, email, now).emailProof !== emailProof)) {
          setEmailValue(email);
          setEmailNow(now);
          return;
        }
        void submit("register", {
          ...credentials,
          email,
          emailRef: verifyEmail ? emailProof?.ref ?? "" : "",
          emailCode: String(data.get("emailCode") ?? ""),
        });
      } else {
        void submit("login", credentials);
      }
    }
    const secretField = form.querySelector<HTMLInputElement>("input[name=password],input[name=code]");
    if (secretField) secretField.value = "";
  }

  // Keep the original message in state for polling and translate it on each locale change.
  const clientError = clientErrors.get(error);
  const message = clientError ? t(error, clientError) : localizeMessage(error, locale);
  const current = steps.findIndex((step) => state === step.state);
  const time = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

  const verification = siteKey ? (
    <div className={styles.verification}>
      <Turnstile key={`${locale}:${siteKey}`} siteKey={siteKey} action="member_auth" onToken={setTurnstileToken} resetKey={resetKey} />
      {needsToken && !busy && (
        <p className={styles.help} role="status">
          {t("请先完成上方人机验证再继续。", "Complete the security check above to continue.")}
        </p>
      )}
    </div>
  ) : null;

  return (
    <div className={styles.formBody}>
      {!compact && (
        <header className={styles.authHeader}>
          <div className={styles.authTitleGroup}>
            <BrandMark size={36} />
            <div>
              <h2>
                {factor
                  ? t("两步安全验证", "Two-step verification")
                  : register
                    ? t("注册新会员账号", "Create member account")
                    : t("会员登录", "Member sign-in")}
              </h2>
              <p>
                {register
                  ? t("创建本站专属账号，绑定收款方式后即可领号与结算", "Create your site account to claim seats and settle payouts")
                  : t("登录后查看已领号台、维护收款方式并申请 D+0 提现", "Sign in to manage claimed seats, payout settings and D+0 bills")}
              </p>
            </div>
          </div>
          <span className={styles.secureBadge}>
            <Icon name="shield" size={13} />
            <span>{t("加密保护", "Encrypted")}</span>
          </span>
        </header>
      )}

      {canRegister && !factor && !challenge && !resetMode && (
        <div className={styles.modes} role="group" aria-label={t("会员账号模式", "Account mode")}>
          <button type="button" aria-pressed={!register} disabled={!!busy} onClick={() => switchMode(false)}>
            <Icon name="user" size={14} />
            <span>{t("会员登录", "Sign in")}</span>
          </button>
          <button type="button" aria-pressed={register} disabled={!!busy} onClick={() => switchMode(true)}>
            <Icon name="plus" size={14} />
            <span>{t("新用户注册", "New user")}</span>
          </button>
        </div>
      )}

      {resetMode && !factor && !challenge ? (
        <PasswordResetForm siteKey={siteKey} onBack={() => { setResetMode(false); setError(""); setRetry(false); }} onDone={() => { setResetMode(false); setError(""); setRetry(false); }} />
      ) : factor ? (
        <form
          className={styles.stack}
          action="/member-auth"
          method="post"
          onSubmit={onSubmit}
          aria-labelledby={factorTitle}
          autoComplete="off"
        >
          <h3 id={factorTitle} className={styles.factorTitle}>
            {recovery ? t("使用一次性恢复码验证", "Verify with recovery code") : t("输入双重验证动态码", "Enter authenticator code")}
          </h3>
          <p id={codeHelp} className={styles.help}>
            {recovery
              ? t("输入为本站保存的一个未使用的恢复码。每个恢复码仅可使用一次。", "Enter an unused recovery code you saved for this site. Each code works only once.")
              : t("打开验证器应用，输入本站账号当前的 6 位动态码。请勿向他人或机器人发送此码。", "Enter the current 6-digit code for this site from your authenticator app. Never send it to anyone or to a bot.")}
          </p>
          <label className={styles.fieldLabel}>
            <span>{recovery ? t("一次性恢复码", "One-time recovery code") : t("6 位动态码", "6-digit authenticator code")}</span>
            <input
              key={factor}
              name="code"
              type={recovery ? "password" : "text"}
              aria-describedby={codeHelp}
              autoComplete={recovery ? "off" : "one-time-code"}
              inputMode={recovery ? "text" : "numeric"}
              autoCapitalize="none"
              spellCheck={false}
              pattern={recovery ? undefined : "[0-9]{6}"}
              maxLength={recovery ? 128 : 6}
              required
              autoFocus
              readOnly={!!busy}
            />
          </label>
          {error && <FeedbackNotice tone="error" message={message} triggerKey={errorSeq} />}
          <button className={styles.primary} disabled={!!busy}>
            <span>{busy === "mfa" ? t("正在验证…", "Verifying…") : t("验证并登录", "Verify and sign in")}</span>
            {!busy && <InlineIcon name="arrow" />}
          </button>
          <button
            className={styles.secondary}
            type="button"
            disabled={!!busy}
            onClick={() => {
              setFactor(recovery ? "totp" : "recovery");
              setError("");
            }}
          >
            {recovery ? t("改用 6 位动态码", "Use authenticator code") : t("改用一次性恢复码", "Use recovery code")}
          </button>
          <button className={styles.link} type="button" disabled={!!busy} onClick={() => submit("cancelMfa")}>
            {busy === "cancelMfa" ? t("正在取消…", "Canceling…") : t("取消验证，返回登录", "Cancel and return to sign-in")}
          </button>
        </form>
      ) : challenge ? (
        <div className={styles.stack}>
          {bot && (
            <ol className={styles.steps} aria-label={t("Telegram 登录步骤", "Telegram sign-in steps")}>
              {steps.map((step, index) => (
                <li key={step.state} aria-current={index === current ? "step" : undefined} data-complete={index < current}>
                  <span aria-hidden="true">{index < current ? <InlineIcon name="check" /> : index + 1}</span>
                  {t(step.zh, step.en)}
                </li>
              ))}
            </ol>
          )}
          <div className={styles.reference}>
            <div>
              {t("本次核对码", "Reference code")} <strong>{challenge.ref}</strong>
            </div>
            <span role="timer" aria-live="off" data-urgent={seconds <= 30}>
              {t(`剩余 ${time}`, `${time} left`)}
            </span>
          </div>
          <div className={styles.instructions} role="status" aria-atomic="true">
            {state === "waiting" && (
              <p>
                {t(
                  `请用本人的 Telegram 打开 @${bot} 私聊，点击「开始」（/start），再切回此页。首次验证将自动创建会员账号。`,
                  `Open a private chat with @${bot} using your own Telegram account, tap “Start” (/start), then return here.`,
                )}
              </p>
            )}
            {state === "code" && (
              <p id={codeHelp}>
                {t(`核对私聊中的核对码一致后，仅填写 @${bot} 发来的 `, "Confirm the reference code matches, then enter only the ")}
                <strong>{t("8 位本站验证码", "8-digit site verification code")}</strong>
                {t("（切勿输入 Telegram 官方登录码）。", ` sent by @${bot}. Never enter a Telegram login code.`)}
              </p>
            )}
            {state === "confirm" && (
              <>
                <p>
                  {t("识别到 Telegram ID：", "Telegram ID: ")}
                  <strong>{challenge.telegramId}</strong>
                </p>
                <p>
                  {t(
                    "请核对私聊中的账号 ID 和核对码。确认是本人后，回到机器人点击「确认本人登录」，再切回此页。",
                    "Verify the ID and reference code in chat. Tap “Confirm my sign-in” in the bot, then return here.",
                  )}
                </p>
              </>
            )}
          </div>
          {state === "code" && (
            <form className={styles.stack} action="/member-auth" method="post" onSubmit={onSubmit} autoComplete="off">
              <label className={styles.fieldLabel}>
                <span>{t("8 位本站验证码", "8-digit site verification code")}</span>
                <input
                  name="code"
                  aria-describedby={codeHelp}
                  autoComplete="off"
                  inputMode="numeric"
                  pattern="[0-9]{8}"
                  maxLength={8}
                  required
                  disabled={!!busy}
                  placeholder={t("输入机器人发送的 8 位数字", "8 digits from bot")}
                />
              </label>
              <button className={styles.primary} disabled={!!busy}>
                <span>{busy === "status" ? t("正在验证…", "Verifying…") : t("验证并继续", "Verify and continue")}</span>
              </button>
            </form>
          )}
          {busy !== "cancel" && (
            <a
              className={state === "code" ? styles.secondary : styles.tgButton}
              href={state === "waiting" ? challenge.url : `https://t.me/${bot}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpened(true)}
            >
              <TelegramGlyph size={17} />
              <span>
                {state === "waiting" && !opened ? t("打开 Telegram 机器人", "Open Telegram bot") : t("重新打开机器人", "Reopen bot")}
              </span>
              <InlineIcon name="upRight" />
            </a>
          )}
          {state !== "code" && (
            <p className={styles.helpCenter}>
              {state === "waiting"
                ? t("正在等待机器人响应，返回此页后会自动刷新状态…", "Waiting for bot reply — updates automatically when you return…")
                : t("正在等待你在机器人内点击确认…", "Waiting for your confirmation in Telegram…")}
            </p>
          )}
          {error && <FeedbackNotice tone="error" message={message} triggerKey={errorSeq} />}
          <button className={styles.link} disabled={!!busy} onClick={() => submit("cancel", { ref: challenge.ref })}>
            {busy === "cancel" ? t("正在取消…", "Canceling…") : t("取消本次登录", "Cancel sign-in")}
          </button>
        </div>
      ) : (
        <>
          {retry && error && <FeedbackNotice tone="error" message={message} triggerKey={errorSeq} />}
          {!local && verification}

          {bot && !register && (
            <div className={styles.tgQuickCard}>
              <div className={styles.tgQuickHead}>
                <span className={styles.tgIconTile} aria-hidden="true">
                  <TelegramGlyph size={20} />
                </span>
                <div className={styles.tgQuickMeta}>
                  <strong>{t("Telegram 免密快捷登录", "Telegram instant sign-in")}</strong>
                  <span>{t(`官方机器人 @${bot} · 新用户首次验证自动注册`, `Official bot @${bot} · Auto-creates new accounts`)}</span>
                </div>
              </div>
              <button className={styles.tgButton} type="button" disabled={!!busy || needsToken} onClick={() => submit("start")}>
                <TelegramGlyph size={17} />
                <span>
                  {busy === "start"
                    ? t("正在发起登录…", "Starting sign-in…")
                    : retry
                      ? t("重新发起 Telegram 登录", "Restart Telegram sign-in")
                      : t("使用 Telegram 一键登录", "Continue with Telegram")}
                </span>
              </button>
            </div>
          )}

          {local && (
            <form
              className={styles.stack}
              action="/member-auth"
              method="post"
              onSubmit={onSubmit}
              autoComplete="off"
              key={String(register)}
            >
              {bot && !register && (
                <div className={styles.separator}>{t("或使用本站账号密码", "Or use your site account")}</div>
              )}

              <label className={styles.fieldLabel}>
                <span className={styles.labelLine}>
                  <span>
                    {register ? t("设置本站会员名", "Choose a username") : t("会员名 / 邮箱 / #号台标识", "Username, email or #seat ID")}
                  </span>
                  <em className={styles.fieldHintBadge}>
                    {register ? t("3–24 位字符", "3–24 chars") : t("支持 #账号标识", "Supports #ID")}
                  </em>
                </span>
                <input
                  name="name"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  minLength={register ? 3 : 2}
                  maxLength={register ? 24 : 254}
                  required
                  placeholder={
                    register
                      ? t("输入 3–24 个汉字、字母、数字、_ 或 -", "3–24 characters: letters, digits, _ or -")
                      : t("输入会员名、绑定邮箱或 #123456", "Enter username, email, or #123456")
                  }
                />
              </label>

              <label className={styles.fieldLabel}>
                <span className={styles.labelLine}>
                  <span>{register ? t("设置登录密码", "Create site password") : t("本站登录密码", "Site password")}</span>
                  {register ? (
                    <em className={styles.fieldHintBadge}>
                      {t(`${minPasswordLength}–128 位`, `${minPasswordLength}–128 chars`)}
                    </em>
                  ) : (
                    <button
                      type="button"
                      className={styles.forgotLink}
                      disabled={!!busy}
                      onClick={() => { setResetMode(true); setError(""); setRetry(false); }}
                    >
                      {t("忘记密码？", "Forgot password?")}
                    </button>
                  )}
                </span>
                <input
                  type="password"
                  name="password"
                  autoComplete="off"
                  minLength={minPasswordLength}
                  maxLength={128}
                  required
                  aria-describedby={passwordHelp}
                  placeholder={
                    register
                      ? t(`请设置至少 ${minPasswordLength} 位独立密码`, `At least ${minPasswordLength} characters`)
                      : t("输入你的本站登录密码", "Enter your site password")
                  }
                />
              </label>

              <p id={passwordHelp} className={styles.help}>
                {t(
                  `仅限本站独立密码（至少 ${minPasswordLength} 位），切勿复用交易所或外部平台密码。`,
                  `Use a dedicated site password (${minPasswordLength}–128 characters), never reuse external passwords.`,
                )}
              </p>
              {register && (
                <div className={styles.email}>
                  <label className={styles.fieldLabel}>
                    <span className={styles.labelLine}>
                      <span>{registration.emailMode === "optional" ? t("联系邮箱（选填）", "Email (optional)") : t("验证邮箱", "Email address")}</span>
                      {verifyEmail && <em className={styles.fieldHintBadge}>{t("需接收验证码", "Verification required")}</em>}
                    </span>
                    <input
                      ref={emailInput}
                      type="email"
                      name="email"
                      autoComplete="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={254}
                      required={registration.emailMode !== "optional"}
                      readOnly={!!busy}
                      placeholder={t("输入本人常用邮箱地址", "name@example.com")}
                      aria-describedby={registration.allowDomains.length ? emailHelp : undefined}
                      onChange={(event) => {
                        if (verifyEmail) {
                          setEmailValue(event.currentTarget.value);
                          setEmailNow(Date.now());
                        }
                        setError("");
                      }}
                    />
                  </label>

                  {registration.allowDomains.length > 0 && (
                    <p id={emailHelp} className={styles.help}>
                      {t("支持邮箱后缀：", "Allowed email domains: ")}
                      {registration.allowDomains.map((domain) => `@${domain}`).join(t("、", ", "))}
                    </p>
                  )}

                  {verifyEmail && (
                    <>
                      <div className={styles.emailCode}>
                        <label className={styles.fieldLabel}>
                          <span>{t("6 位邮箱验证码", "6-digit email code")}</span>
                          <input
                            key={emailProof?.ref ?? ""}
                            ref={emailCodeInput}
                            name="emailCode"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            pattern="[0-9]{6}"
                            maxLength={6}
                            required
                            disabled={!emailProof}
                            readOnly={!!busy}
                            placeholder="000000"
                          />
                        </label>
                        <button
                          className={styles.secondary}
                          type="button"
                          onClick={sendEmailCode}
                          disabled={!!busy || needsToken || resendSeconds > 0}
                        >
                          {busy === "emailCode"
                            ? t("发送中…", "Sending…")
                            : resendSeconds > 0
                              ? t(`${resendSeconds}s 后重发`, `Resend in ${resendSeconds}s`)
                              : emailProof
                                ? t("重新发送", "Resend")
                                : t("获取验证码", "Send code")}
                        </button>
                      </div>
                      {emailProof && (
                        <FeedbackNotice
                          tone="success"
                          message={t("验证码已发送，请查看邮箱。", "Code sent. Check your inbox.")}
                          triggerKey={emailProof.ref}
                        />
                      )}
                    </>
                  )}
                </div>
              )}

              {verification}

              <button className={styles.primary} disabled={!!busy || needsToken || (verifyEmail && !emailProof)}>
                <span>
                  {busy === "register"
                    ? t("正在创建账号…", "Creating account…")
                    : busy === "login"
                      ? t("正在登录…", "Signing in…")
                      : register
                        ? t("注册并进入后台", "Create account & continue")
                        : t("立即登录", "Sign in")}
                </span>
                {!busy && (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M5 12h14m-5-5 5 5-5 5" />
                  </svg>
                )}
              </button>
            </form>
          )}
          {!retry && error && <FeedbackNotice tone="error" message={message} triggerKey={errorSeq} />}
        </>
      )}
      <noscript>{t("请开启 JavaScript 后再登录。", "Enable JavaScript to sign in.")}</noscript>
    </div>
  );
}

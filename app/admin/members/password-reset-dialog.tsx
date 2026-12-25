"use client";

import { unstable_rethrow } from "next/navigation";
import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import admin from "../admin.module.css";
import local from "./member-seats-dialog.module.css";
import { resetMemberPasswordAction } from "./password-actions";

function generatePassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*";
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
}

interface PasswordResetDialogProps {
  memberId: string;
  memberName: string;
}

export function PasswordResetDialog({ memberId, memberName }: PasswordResetDialogProps) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const hintId = useId();
  const [pending, startTransition] = useTransition();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [copied, setCopied] = useState(false);
  const genericError = t("重置密码失败，请稍后重试。", "Could not reset the password. Try again later.");

  function open() {
    setPassword(generatePassword());
    setCode("");
    setError(null);
    setSuccess(false);
    setCopied(false);
    dialog.current?.showModal();
  }

  function close() {
    if (pending) return;
    dialog.current?.close();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    const data = new FormData();
    data.append("memberId", memberId);
    data.append("password", password);
    data.append("code", code);
    startTransition(async () => {
      try {
        const result = await resetMemberPasswordAction(data);
        if (!result.ok) {
          setError(result.error || genericError);
          return;
        }
        setSuccess(true);
      } catch (caught) {
        unstable_rethrow(caught);
        setError(genericError);
      }
    });
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={local.editButton}
        aria-label={t(`重置 ${memberName} 的登录密码`, `Reset login password for ${memberName}`)}
        aria-haspopup="dialog"
        onClick={open}
      >
        {t("重置密码", "Reset password")}
      </button>
      <dialog
        ref={dialog}
        className={`pf-dialog ${local.modal}`}
        aria-labelledby={titleId}
        aria-describedby={hintId}
        onCancel={(event) => { if (pending) event.preventDefault(); }}
        onClose={() => setError(null)}
        onClick={(event) => { if (event.target === dialog.current) close(); }}
      >
        {success ? (
          <div className={local.modalContent}>
            <div className={local.modalHeader}>
              <h3 id={titleId}>{t("密码已重置", "Password reset")}</h3>
            </div>
            <p className={local.modalContext}><bdi>{memberName}</bdi></p>
            <div className={local.modalField}>
              <label htmlFor={`${titleId}-done`}>{t("新密码", "New password")}</label>
              <input
                id={`${titleId}-done`}
                className={admin.input}
                readOnly
                value={password}
                onFocus={(event) => event.currentTarget.select()}
              />
            </div>
            <p className={local.modalHint}>
              {t("请将新密码告知会员。该会员所有已登录的会话已退出，需要使用新密码重新登录。",
                "Share this password with the member. All of their existing sessions were signed out and they must sign in again with the new password.")}
            </p>
            <div className={local.modalActions}>
              <button type="button" className={admin.buttonSecondary} onClick={copy}>
                {copied ? t("已复制", "Copied") : t("复制密码", "Copy password")}
              </button>
              <button type="button" className={admin.button} onClick={close}>
                {t("关闭", "Close")}
              </button>
            </div>
          </div>
        ) : (
          <form className={local.modalContent} onSubmit={submit}>
            <div className={local.modalHeader}>
              <h3 id={titleId}>{t("重置会员密码", "Reset member password")}</h3>
            </div>
            <p className={local.modalContext}><bdi>{memberName}</bdi></p>
            <div className={local.modalField}>
              <label htmlFor={`${titleId}-password`}>{t("新密码", "New password")}</label>
              <input
                id={`${titleId}-password`}
                className={admin.input}
                name="password"
                type="text"
                required
                minLength={15}
                maxLength={128}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
                spellCheck={false}
                autoFocus
                disabled={pending}
                aria-invalid={error ? true : undefined}
              />
            </div>
            <div className={local.modalField}>
              <label htmlFor={`${titleId}-code`}>{t("管理员验证器动态码", "Admin authenticator code")}</label>
              <input
                id={`${titleId}-code`}
                className={admin.input}
                name="code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                required
                maxLength={6}
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                autoComplete="one-time-code"
                disabled={pending}
              />
            </div>
            <p id={hintId} className={local.modalHint}>
              {t("密码需为 15–128 位本站专用密码。重置后该会员所有登录会话将立即退出，需要管理员双重验证。",
                "Use a site-only password of 15–128 characters. Resetting signs out all of the member's sessions and requires admin two-factor verification.")}
            </p>
            {error && <p className={local.modalError} role="alert">{error}</p>}
            <div className={local.modalActions}>
              <button type="button" className={admin.buttonSecondary} onClick={close} disabled={pending}>
                {t("取消", "Cancel")}
              </button>
              <button type="submit" className={admin.button} disabled={pending} aria-busy={pending}>
                {pending ? t("重置中…", "Resetting…") : t("确认重置", "Reset password")}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}

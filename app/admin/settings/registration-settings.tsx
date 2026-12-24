"use client";

import { useId, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n";
import { showFeedback } from "@/components/feedback-popup";
import type { RegistrationPolicy } from "@/lib/registration-types";
import admin from "../admin.module.css";
import { saveRegistrationAction } from "./registration-actions";
import styles from "./registration-settings.module.css";

type Props = { policy: RegistrationPolicy; mailReady: boolean };

export function RegistrationSettings({ policy, mailReady }: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const heading = useId();
  const [pending, startTransition] = useTransition();
  const [saved, setSaved] = useState<RegistrationPolicy>();
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");
  const current = saved && saved.revision > policy.revision ? saved : policy;

  function clearStatus() {
    setSuccess(false);
    setError("");
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    clearStatus();
    startTransition(async () => {
      try {
        const result = await saveRegistrationAction(data);
        if (result.redirectTo) {
          router.replace(result.redirectTo);
        } else if (result.error) {
          setError(result.error);
          showFeedback({ tone: "error", message: result.error });
        } else {
          if (result.policy) setSaved(result.policy);
          setSuccess(true);
          showFeedback({ tone: "success", message: t("注册设置已保存。", "Registration settings saved.") });
          router.refresh();
        }
      } catch {
        const msg = t("注册设置保存失败，请稍后重试。", "Could not save registration settings. Try again later.");
        setError(msg);
        showFeedback({ tone: "error", message: msg });
      }
    });
  }

  return (
    <section className={`${admin.card} ${styles.card}`} aria-labelledby={heading}>
      <div className={admin.tableHeading}>
        <div>
          <h2 id={heading}>{t("会员登录与注册", "Member sign-in and registration")}</h2>
          <p className={admin.muted}>{t("仅适用于本地会员，Telegram 不受影响。关闭本地登录也会暂停本地注册。",
            "These settings apply only to local members, not Telegram. Turning off local sign-in also pauses local registration.")}</p>
        </div>
        <span className={mailReady ? admin.statusPillOk : admin.statusPillOff}>
          SMTP · {mailReady ? t("已配置", "Configured") : t("未配置", "Not configured")}
        </span>
      </div>
      <form onSubmit={save} onChange={clearStatus} aria-busy={pending}>
        <fieldset className={admin.choiceField} disabled={pending} aria-labelledby={heading}>
          <RegistrationFields key={current.revision} policy={current} mailReady={mailReady} />
        </fieldset>
        <div className={admin.actions}>
          <button type="submit" className={admin.button} disabled={pending}>
            {pending ? t("保存中…", "Saving…") : t("保存注册设置", "Save registration settings")}
          </button>
        </div>
      </form>
    </section>
  );
}

function RegistrationFields({ policy, mailReady }: Props) {
  const { t } = useI18n();
  const id = useId();
  const [allow, setAllow] = useState(policy.allowDomains.join("\n"));
  const [deny, setDeny] = useState(policy.denyDomains.join("\n"));
  const [mode, setMode] = useState(policy.emailMode);
  const canVerify = mailReady || policy.emailMode === "verified";
  const selected = !canVerify && mode === "verified" ? policy.emailMode : mode;
  const requiresEmail = selected === "optional" && !!(allow.trim() || deny.trim());

  return (
    <>
      <input type="hidden" name="revision" value={policy.revision} />
      <div className={admin.checkGroup}>
        <label className={admin.check}>
          <input type="checkbox" name="localEnabled" defaultChecked={policy.localEnabled} />
          {t("启用本地登录", "Enable local sign-in")}
        </label>
        <label className={admin.check}>
          <input type="checkbox" name="registrationOpen" defaultChecked={policy.registrationOpen} />
          {t("开放新会员注册", "Allow new registrations")}
        </label>
        <label className={admin.check}>
          <input type="checkbox" name="blockDisposable" defaultChecked={policy.blockDisposable} />
          {t("拦截常见临时邮箱", "Block common disposable email addresses")}
        </label>
      </div>
      <fieldset className={`${admin.choiceField} ${styles.modes}`} aria-describedby={`${id}-mode`}>
        <legend className={admin.label}>{t("邮箱模式", "Email requirement")}</legend>
        <div className={admin.choiceGroup}>
          {([
            ["optional", t("选填", "Optional")],
            ["required", t("必填，不验证", "Required, no verification")],
            ["verified", t("注册时输入邮箱验证码", "Verify by code at sign-up")],
          ] as const).map(([value, label]) => (
            <label key={value} className={admin.choiceOption}>
              <input type="radio" name="emailMode" value={value} checked={selected === value}
                disabled={value === "verified" && !canVerify} onChange={() => setMode(value)} />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <p className={admin.muted} id={`${id}-mode`}>
          {!mailReady && t("请先配置 SMTP 才能发送验证码。", "Configure SMTP to send verification codes. ")}
          {t("选填和必填模式均不能证明邮箱所有权。", "Neither optional nor required mode proves email ownership.")}
        </p>
      </fieldset>
      <div className={`${admin.grid} ${styles.domains}`}>
        <div className={admin.field}>
          <label htmlFor={`${id}-allow`}>{t("允许的邮箱后缀（精确匹配）", "Allowed domains (exact match)")}</label>
          <textarea id={`${id}-allow`} className={admin.textarea} rows={2} name="allowDomains" value={allow}
            onChange={(event) => setAllow(event.target.value)} placeholder="example.com" spellCheck={false} aria-describedby={`${id}-lists`} />
        </div>
        <div className={admin.field}>
          <label htmlFor={`${id}-deny`}>{t("禁用的邮箱后缀（含子域）", "Blocked domains (including subdomains)")}</label>
          <textarea id={`${id}-deny`} className={admin.textarea} rows={2} name="denyDomains" value={deny}
            onChange={(event) => setDeny(event.target.value)} placeholder="example.org" spellCheck={false} aria-describedby={`${id}-lists`} />
        </div>
      </div>
      <p id={`${id}-lists`} className={admin.muted} role="status">
        {t("每行一个域名。", "One domain per line. ")}
        {requiresEmail ? <strong>{t("已填写后缀名单，即使选择「选填」也必须填写邮箱。",
          "A domain list is in use, so email is required even in optional mode.")}</strong>
          : t("填写任一名单后，邮箱必填。", "Either list makes email required.")}
      </p>
      <p className={admin.muted}>{t("同一邮箱的别名不能重复注册：忽略 +标签；个人 Gmail 还会忽略用户名中的点，并将 googlemail.com 视为 gmail.com。",
        "Aliases count as one address. We ignore +tags and, for personal Gmail, dots in the username. We treat googlemail.com as gmail.com.")}</p>
    </>
  );
}

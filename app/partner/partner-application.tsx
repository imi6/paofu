"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n";
import { Icon } from "@/components/portal-icons";
import { Turnstile } from "@/components/turnstile";
import { partnerContactMethods, partnerTracks } from "@/lib/partner-application-options";
import { submitPartnerApplicationAction, type PartnerApplicationState } from "./actions";

interface PartnerApplicationProps {
  channelUrl: string;
  groupUrl: string;
  telegramHandle: string;
  telegramUrl: string;
  turnstileSiteKey: string | null;
}

export function PartnerApplication({ channelUrl, groupUrl, telegramHandle, telegramUrl, turnstileSiteKey }: PartnerApplicationProps) {
  const { locale, t } = useI18n();
  const [state, action, pending] = useActionState<PartnerApplicationState, FormData>(submitPartnerApplicationAction, null);
  const [copyState, setCopyState] = useState<"handle" | "template" | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const template = [
    t("台子名称与网址：", "Platform name and URL:"),
    t("主收模型与底价：", "Models and floor rates:"),
    t("日吃量规模：", "Daily volume:"),
    t("开子号方式：", "Sub-account provisioning:"),
    t("结 U 时间：", "USDT settlement time:"),
  ].join("\n");

  useEffect(() => {
    if (state?.ok) formRef.current?.reset();
  }, [state]);

  useEffect(() => {
    if (!copyState) return;
    const timer = window.setTimeout(() => setCopyState(null), 2500);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  async function copy(text: string, kind: "handle" | "template") {
    try {
      await navigator.clipboard.writeText(text);
      setCopyState(kind);
    } catch {
      setCopyState(null);
    }
  }

  return (
    <div className="pf-partner-application" id="partner-application">
      <h2>{t("一手台子入驻要求", "First-party platform onboarding")}</h2>
      <p className="pf-partner-requirement">
        {t(
          "面向一手收量台子开放上架合作：需具备独立子账号供货后台（支持预开子账号或提供开号接口，供号主自行登录上号），总后台支持按自然日与子账号核对美金（USD）跑量明细，吃量稳定、调价提前通知、支持 T+1 准时 USDT 结算。",
          "We welcome first-party volume platforms: you need a dedicated sub-account supplier dashboard (pre-created sub-accounts or a provisioning API so suppliers can sign in), a master dashboard that reconciles daily USD usage by sub-account, stable volume, advance notice of rate changes, and reliable T+1 USDT settlement.",
        )}
      </p>
      <div className="pf-partner-links">
        {channelUrl && (
          <a className="pf-btn pf-lime" href={channelUrl} target="_blank" rel="noopener noreferrer">
            {t("公告频道", "Announcements")} <Icon name="upRight" size={14} />
          </a>
        )}
        {groupUrl && (
          <a className="pf-btn pf-secondary" href={groupUrl} target="_blank" rel="noopener noreferrer">
            {t("官方交流群", "Official group")} <Icon name="upRight" size={14} />
          </a>
        )}
        <a className="pf-btn pf-secondary" href={telegramUrl} target="_blank" rel="noopener noreferrer">
          Telegram <span aria-hidden="true">↗</span> {telegramHandle}
        </a>
        <button type="button" className="pf-btn pf-light" onClick={() => copy(telegramHandle, "handle")}>
          <Icon name={copyState === "handle" ? "check" : "copy"} size={14} />
          {copyState === "handle" ? t("已复制", "Copied") : t("复制 TG 账号", "Copy Telegram handle")}
        </button>
        <button type="button" className="pf-btn pf-light" onClick={() => copy(template, "template")}>
          <Icon name={copyState === "template" ? "check" : "copy"} size={14} />
          {copyState === "template" ? t("已复制", "Copied") : t("一键复制合作对接模板", "Copy partnership template")}
        </button>
      </div>

      <div className="pf-partner-form-card">
        <h3>{t("台子入驻与批量开户", "Platform onboarding & bulk accounts")}</h3>
        <form ref={formRef} action={action} autoComplete="off">
          <input type="hidden" name="locale" value={locale === "en" ? "en" : "zh-CN"} />
          <input className="pf-partner-hp" name="website" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" />
          <div className="pf-partner-form-grid">
            <label className="pf-partner-field">
              <span>{t("称呼或团队名", "Name or team")}</span>
              <input name="teamName" type="text" required maxLength={80} autoComplete="organization" />
            </label>
            <label className="pf-partner-field">
              <span>{t("联系方式", "Contact method")}</span>
              <select name="contactMethod" defaultValue="telegram" required>
                {partnerContactMethods.map(method => (
                  <option key={method.id} value={method.id}>{locale === "en" ? method.en : method.zh}</option>
                ))}
              </select>
            </label>
            <label className="pf-partner-field">
              <span>{t("联系账号", "Contact account")}</span>
              <input name="contactAccount" type="text" required maxLength={120} placeholder="@username" autoComplete="off" />
            </label>
          </div>
          <fieldset className="pf-partner-tracks">
            <legend>{t("主营赛道（可多选）", "Main tracks (select all that apply)")}</legend>
            <div className="pf-partner-track-list">
              {partnerTracks.map(track => (
                <label key={track.id} className="pf-partner-track">
                  <input type="checkbox" name="tracks" value={track.id} />
                  <span>{locale === "en" ? track.en : track.zh}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="pf-partner-field">
            <span>{t("台子名称与网址 / 主收模型与底价 / 日吃量规模 / 开子号方式 / 结 U 时间", "Platform name and URL / models and floor rates / daily volume / sub-account provisioning / USDT settlement time")}</span>
            <textarea
              name="details"
              required
              rows={5}
              maxLength={2000}
              placeholder={t(
                "台子名称与网址 / 主收模型与底价 / 日吃量规模 / 开子号方式 / 结 U 时间",
                "Platform name and URL / models and floor rates / daily volume / sub-account provisioning / USDT settlement time",
              )}
            />
          </label>
          {turnstileSiteKey && (
            <div className="pf-partner-turnstile">
              <Turnstile siteKey={turnstileSiteKey} action="partner_application" resetKey={state?.seq ?? 0} />
            </div>
          )}
          <div className="pf-partner-form-actions">
            <button type="submit" className="pf-btn pf-lime" disabled={pending} aria-busy={pending}>
              {pending ? t("提交中…", "Submitting…") : t("提交合作工单", "Submit partnership ticket")}
            </button>
            <div role="status" aria-live="polite">
              {state?.message && (
                <p className={state.ok ? "pf-partner-success" : "pf-partner-error"}>{state.message}</p>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

"use client";

import { createContext, useContext, useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { SiteIcon } from "@/components/icon-provider";
import { defaultLocale, i18n, localeCookie, type Locale } from "@/lib/i18n";

const I18nContext = createContext(i18n(defaultLocale));

export function I18nProvider({locale, children}: {locale: Locale; children: ReactNode}) {
  const value = useMemo(() => i18n(locale), [locale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

export function LanguageIcon({ size = 17 }: { size?: number }) {
  return (
    <SiteIcon iconKey="language" size={size}>
      <svg aria-hidden="true" width={size} height={size} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.7">
        <circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4.2" ry="9.5"/><path d="M2.5 12h19"/>
      </svg>
    </SiteIcon>
  );
}

export function LanguageSwitch() {
  const {locale, t} = useI18n();
  const router = useRouter();
  const [pending, transition] = useTransition();
  const [blocked, setBlocked] = useState(false);
  const next: Locale = locale === "en" ? "zh-CN" : "en";
  const label = t("切换到英文", "Switch to Chinese");

  function changeLanguage() {
    const pref = `${localeCookie}=${next}`;
    document.cookie = `${pref}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    const saved = document.cookie.split(";").some(item => item.trim() === pref);
    setBlocked(!saved);
    if (saved) transition(() => router.refresh());
  }
  return <div className="pf-language">
    <button type="button" title={label} aria-label={label} onClick={changeLanguage} disabled={pending} aria-busy={pending}>
      <LanguageIcon />
      <span lang={next}>{next === "en" ? "EN" : "中文"}</span>
    </button>
    {blocked && <span role="alert">{t("请允许本站保存语言偏好。", "Allow cookies to save your language preference.")}</span>}
  </div>;
}

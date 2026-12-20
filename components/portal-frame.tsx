"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Market } from "@/lib/portal-types";
import { FollowMenu } from "./follows";
import { Calculator } from "./market-tools";
import { NotificationCenter } from "./notification-center";
import { OnboardingTour, triggerOnboardingTour } from "./onboarding-tour";
import { BrandMark, Icon } from "./portal-icons";
import { LanguageSwitch, useI18n } from "./i18n";
import { displayContent } from "@/lib/i18n";

const pages = [
  ["/", "行情首页", "行情", "home", "Status", "Status"],
  ["/platforms", "号台大厅", "大厅", "grid", "Platforms", "Browse"],
  ["/updates", "行情动态", "动态", "pulse", "History", "History"],
  ["/claim", "自助领号", "领号", "ticket", "Claim a seat", "Claim"],
  ["/me", "我的账号", "账号", "user", "Account", "Account"],
  ["/bills", "我的账单", "账单", "bill", "Bills", "Bills"],
] as const;

interface MarketContext {
  market: Market;
  refresh: () => Promise<Market | null>;
  pending: boolean;
  failed: boolean;
  calculate: (stationId?: string, quoteId?: string) => void;
}
const Context = createContext<MarketContext | null>(null);
export function useMarket() {
  const value = useContext(Context);
  if (!value) throw new Error("需要站点导航上下文");
  return value;
}

export function PortalFrame({ children, initial, memberName }: { children: ReactNode; initial: Market; memberName: string | null }) {
  const pathname = usePathname();
  const router = useRouter();
  const { locale, t } = useI18n();
  const [market, setMarket] = useState(initial);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const request = useRef<AbortController | null>(null);
  const calculator = useRef<HTMLDialogElement>(null);
  const [choice, setChoice] = useState<{ stationId?: string; quoteId?: string; revision: number }>({ revision: 0 });
  const { settings, stations, events } = market;
  const calculate = (stationId?: string, quoteId?: string) => {
    setChoice(old => ({ stationId, quoteId, revision: old.revision + 1 }));
    calculator.current?.showModal();
  };
  useEffect(() => {
    setMarket(initial);
    return () => request.current?.abort();
  }, [initial]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 14);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 12000);
    setPending(true);
    try {
      const response = await fetch("/api/public/market", { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error();
      const data: Market = await response.json();
      if (request.current !== controller) return null;
      setMarket(data);
      setFailed(false);
      return data;
    } catch {
      if (request.current === controller) setFailed(true);
      return null;
    } finally {
      window.clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }, []);

  useEffect(() => {
    if (pathname !== "/" && pathname !== "/platforms") return;
    const sync = () => {
      if (document.visibilityState === "visible" && !request.current) void refresh();
    };
    const timer = window.setInterval(sync, 30_000);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [pathname, refresh]);

  // Preserve links shared from the old hash-based navigation as local, allow-listed paths.
  useEffect(() => {
    const navigateHash = () => {
      const fragment = window.location.hash.slice(1);
      if (fragment === "/home") router.replace("/");
      else if (pages.some(([path]) => path === fragment)) router.replace(fragment);
      else if (/^\/(platform|event)\/[\w-]+$/.test(fragment)) {
        router.replace(fragment.replace("/platform/", "/stations/").replace("/event/", "/updates/"));
      }
    };
    navigateHash();
    window.addEventListener("hashchange", navigateHash);
    return () => window.removeEventListener("hashchange", navigateHash);
  }, [router]);

  const isActivePath = (path: string) =>
    pathname === path ||
    (path !== "/" && pathname.startsWith(`${path}/`)) ||
    (path === "/platforms" && pathname.startsWith("/stations/"));

  return (
    <Context.Provider value={{ market, pending, failed, refresh, calculate }}>
      <div className="pf-app">
        <a href="#pf-main" className="pf-skip">{t("跳至内容", "Skip to content")}</a>
        <header className="pf-top" data-scrolled={scrolled ? "true" : "false"}>
          <div className="pf-width pf-navwrap">
            <Link href="/" className="pf-brand">
              <BrandMark />
              <span>{displayContent(settings.siteName, locale)}</span>
            </Link>
            <nav aria-label={t("主菜单", "Main menu")} className="pf-nav-desktop">
              {pages.map(([path, title, , , enTitle]) => {
                const label = t(title, enTitle);
                const active = isActivePath(path);
                return (
                  <Link key={path} href={path} aria-current={active ? "page" : undefined}>
                    <span>{label}</span>
                  </Link>
                );
              })}
            </nav>
            <div className="pf-navtools">
              <Link href="/partner" className="pf-partner-nav" aria-current={pathname === "/partner" ? "page" : undefined}>
                {t("号台合作", "Partner")}
                <Icon name="upRight" size={13} />
              </Link>
              <span className="pf-nav-divider" aria-hidden="true" />
              <NotificationCenter settings={settings} events={events} />
              <FollowMenu stations={stations} events={events} compact />
              <LanguageSwitch />
              <Link href="/me" className="pf-btn pf-signin">
                <Icon name="user" size={15} />
                <span>{memberName || t("登录", "Sign in")}</span>
              </Link>
            </div>
          </div>
        </header>
        <main id="pf-main" className="pf-width pf-main">{children}</main>
        <footer className="pf-width pf-foot">
          <span className="pf-foot-meta">
            <span className="pf-live-dot" aria-hidden="true" />
            <span>
              {displayContent(settings.siteName, locale)} · {t("北京时间", "Beijing time")} · {t("今日访客", "Visitors today")} {market.todayVisitorCount.toLocaleString(locale)}
            </span>
          </span>
          <div>
            <Link href="/partner">{t("号台合作", "Partner with us")}</Link>
            {settings.channelUrl && (
              <a href={settings.channelUrl} target="_blank" rel="noopener noreferrer">
                {t("关注频道", "Follow channel")} <Icon name="upRight" size={13} />
              </a>
            )}
            {settings.contactUrl && (
              <a href={settings.contactUrl} target="_blank" rel="noopener noreferrer">
                {t("联系咨询", "Contact us")}
              </a>
            )}
            <button type="button" onClick={() => calculate()}>{t("收益试算", "Earnings calculator")}</button>
            <button
              type="button"
              onClick={() => {
                if (pathname === "/" || pathname === "/platforms") {
                  triggerOnboardingTour();
                } else {
                  try { window.localStorage.removeItem("pf:tour-done:v1"); } catch { /* ignore */ }
                  router.push("/");
                }
              }}
            >
              {t("新手引导", "Guide")}
            </button>
          </div>
        </footer>
        <OnboardingTour />
        <nav aria-label={t("底部导航", "Bottom navigation")} className="pf-mobile-dock">
          {pages.map(([path, title, compact, icon, enTitle, enCompact]) => {
            const label = t(title, enTitle);
            const short = t(compact, enCompact);
            const active = isActivePath(path);
            return (
              <Link key={path} href={path} aria-label={label} aria-current={active ? "page" : undefined}>
                <Icon name={icon} size={19} />
                <small>{short}</small>
              </Link>
            );
          })}
        </nav>
        <dialog
          ref={calculator}
          className="pf-dialog pf-calc-dialog"
          aria-label={t("收益试算", "Earnings calculator")}
          onClick={e => { if (e.target === e.currentTarget) calculator.current?.close(); }}
        >
          <div className="pf-modal-inner">
            <button
              className="pf-iconbtn pf-close"
              aria-label={t("关闭试算", "Close calculator")}
              onClick={() => calculator.current?.close()}
            >
              <Icon name="close" size={16} />
            </button>
            <Calculator key={choice.revision} stations={stations} rate={market.rate} stationId={choice.stationId} quoteId={choice.quoteId} />
          </div>
        </dialog>
      </div>
    </Context.Provider>
  );
}

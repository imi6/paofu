"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type { Market } from "@/lib/portal-types";
import type { QuoteSchedule } from "@/lib/quote-schedule";
import { FollowMenu } from "./follows";
import { Calculator } from "./market-tools";
import { NotificationCenter } from "./notification-center";
import { OnboardingTour, triggerOnboardingTour } from "./onboarding-tour";
import { BrandMark, Icon } from "./portal-icons";
import { SiteIcon } from "./icon-provider";
import { LanguageSwitch, useI18n } from "./i18n";
import { ThemeToggle } from "./theme-toggle";
import { displayContent } from "@/lib/i18n";

const pages = [
  ["/", "行情首页", "首页", "home", "Status", "Home"],
  ["/platforms", "号台大厅", "号台", "grid", "Platforms", "Platforms"],
  ["/updates", "价格记录", "价格记录", "pulse", "Price history", "Price history"],
  ["/claim", "自助领号", "领号", "ticket", "Claim a seat", "Claim"],
  ["/me", "我的账号", "账号", "user", "Account", "Account"],
  ["/bills", "我的账单", "账单", "bill", "Bills", "Bills"],
  ["/tools", "工具箱", "工具箱", "calculator", "Toolbox", "Toolbox"],
] as const;

interface PortalMarket extends Market {
  schedules?: Pick<QuoteSchedule, "stationId" | "stationName" | "label" | "unitText" | "amount" | "effectiveDate" | "note">[];
}

interface MarketContext {
  market: PortalMarket;
  refresh: () => Promise<PortalMarket | null>;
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

export function useOptionalMarket() {
  return useContext(Context);
}

export function useMarketSchedules(stationId?: string) {
  const { market: { stations, schedules }, refresh } = useMarket();

  // The server snapshot omits schedules. Load them once, then reuse normal market refreshes.
  useEffect(() => {
    if (schedules) return;
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(timer);
  }, [schedules, refresh]);

  return useMemo(() => {
    if (!schedules?.length) return [];
    const byId = new Map((stations ?? []).map(station => [station.id, station]));
    return schedules.filter(item => stationId === undefined || item.stationId === stationId).map((item, index) => {
      const station = byId.get(item.stationId);
      const quote = station?.quotes?.find(q => (q.label || "统一价") === (item.label || "统一价"));
      return {
        ...item,
        id: `${item.stationId}:${item.effectiveDate}:${item.label}:${index}`,
        stationName: item.stationName ?? station?.name ?? "",
        ...(quote && { currentAmount: quote.amount }),
      };
    });
  }, [schedules, stations, stationId]);
}

interface PillMetrics {
  left: number;
  width: number;
  visible: boolean;
  animate: boolean;
}

function useSlidingPill(
  navRef: RefObject<HTMLElement | null>,
  activeKey: string,
  locale: string,
): PillMetrics {
  const [pill, setPill] = useState<PillMetrics>({ left: 0, width: 0, visible: false, animate: false });
  const hasMeasuredRef = useRef(false);

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;

    const measure = () => {
      const current = nav.querySelector<HTMLElement>('a[aria-current="page"]');
      if (!current || current.offsetWidth === 0) {
        setPill(prev => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }
      const left = current.offsetLeft;
      const width = current.offsetWidth;
      const animate = hasMeasuredRef.current;
      hasMeasuredRef.current = true;
      setPill(prev => {
        if (prev.left === left && prev.width === width && prev.visible && prev.animate === animate) {
          return prev;
        }
        return { left, width, visible: true, animate };
      });
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [navRef, activeKey, locale]);

  return pill;
}

function navHref(path: string) {
  return path === "/me" ? "/me?tab=overview" : path;
}

function matchesPath(currentPath: string, tabPath: string): boolean {
  return (
    currentPath === tabPath ||
    (tabPath !== "/" && currentPath.startsWith(`${tabPath}/`)) ||
    (tabPath === "/bills" && currentPath === "/unsettled") ||
    (tabPath === "/platforms" && currentPath.startsWith("/stations/"))
  );
}

export function PortalFrame({ children, initial, memberName, showRegister }: {
  children: ReactNode;
  initial: PortalMarket;
  memberName: string | null;
  showRegister: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { locale, t } = useI18n();
  const [market, setMarket] = useState(initial);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const [progressState, setProgressState] = useState<"idle" | "loading" | "done">("idle");
  const [calcOpen, setCalcOpen] = useState(false);
  const request = useRef<AbortController | null>(null);
  const headerRef = useRef<HTMLElement>(null);
  const desktopNavRef = useRef<HTMLElement>(null);
  const mobileDockRef = useRef<HTMLElement>(null);
  const calculator = useRef<HTMLDialogElement>(null);
  const prefetchedRef = useRef<Map<string, number>>(new Map());
  const progressDoneTimer = useRef<number | null>(null);
  const [choice, setChoice] = useState<{ stationId?: string; quoteId?: string; revision: number }>({ revision: 0 });
  const { settings, stations, events } = market;

  const calculate = useCallback((stationId?: string, quoteId?: string) => {
    setChoice(old => ({ stationId, quoteId, revision: old.revision + 1 }));
    setCalcOpen(true);
    calculator.current?.showModal();
  }, []);

  useEffect(() => {
    setMarket(initial);
    return () => request.current?.abort();
  }, [initial]);

  // Update scrolled border directly on the header DOM node with hysteresis so scrolling never jitters.
  useEffect(() => {
    let lastScrolled = false;
    const syncScroll = () => {
      const y = window.scrollY;
      const next = lastScrolled ? y > 8 : y > 24;
      if (headerRef.current && (next !== lastScrolled || !headerRef.current.dataset.scrolled)) {
        lastScrolled = next;
        headerRef.current.dataset.scrolled = next ? "true" : "false";
      }
    };
    syncScroll();
    window.addEventListener("scroll", syncScroll, { passive: true });
    return () => window.removeEventListener("scroll", syncScroll);
  }, []);

  // Complete navigation feedback immediately when the new route commits.
  useEffect(() => {
    setPendingPath(prev => {
      if (prev === null) return null;
      setProgressState("done");
      if (progressDoneTimer.current) window.clearTimeout(progressDoneTimer.current);
      progressDoneTimer.current = window.setTimeout(() => {
        setProgressState("idle");
        progressDoneTimer.current = null;
      }, 260);
      return null;
    });
  }, [pathname]);

  // Safety guard so an aborted/cancelled navigation never leaves pending UI stuck.
  useEffect(() => {
    if (!pendingPath) return;
    const timer = window.setTimeout(() => {
      setPendingPath(null);
      setProgressState("idle");
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [pendingPath]);

  useEffect(() => {
    return () => {
      if (progressDoneTimer.current) window.clearTimeout(progressDoneTimer.current);
    };
  }, []);

  const prefetchRoute = useCallback((path: string) => {
    if (!path || path === pathname) return;
    const now = Date.now();
    const last = prefetchedRef.current.get(path) ?? 0;
    if (now - last < 15_000) return;
    prefetchedRef.current.set(path, now);
    router.prefetch(path);
  }, [pathname, router]);

  const startNavFeedback = useCallback((targetPath: string) => {
    if (!targetPath || targetPath === pathname) return;
    if (progressDoneTimer.current) {
      window.clearTimeout(progressDoneTimer.current);
      progressDoneTimer.current = null;
    }
    setPendingPath(targetPath);
    setProgressState("loading");
  }, [pathname]);

  const onAppClickCapture = useCallback((event: MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest<HTMLAnchorElement>("a[href]");
    if (!anchor) return;
    if (anchor.target && anchor.target !== "_self") return;
    if (anchor.hasAttribute("download")) return;
    const rawHref = anchor.getAttribute("href");
    if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:")) return;
    let url: URL;
    try {
      url = new URL(anchor.href, window.location.href);
    } catch {
      return;
    }
    if (url.origin !== window.location.origin) return;
    if (url.pathname.startsWith("/api/") || url.pathname.endsWith("/export")) return;
    if (url.pathname === pathname) return;
    startNavFeedback(url.pathname);
  }, [pathname, startNavFeedback]);

  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 12000);
    setPending(true);
    try {
      const response = await fetch("/api/public/market", { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error();
      const data: PortalMarket = await response.json();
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

  const effectivePath = pendingPath ?? pathname;
  const desktopPill = useSlidingPill(desktopNavRef, effectivePath, locale);
  const mobilePill = useSlidingPill(mobileDockRef, effectivePath, locale);

  const contextValue = useMemo<MarketContext>(
    () => ({ market, pending, failed, refresh, calculate }),
    [market, pending, failed, refresh, calculate],
  );

  const desktopPillStyle: CSSProperties = {
    transform: `translate3d(${desktopPill.left}px, 0, 0)`,
    width: `${desktopPill.width}px`,
    opacity: desktopPill.visible ? 1 : 0,
  };
  const mobilePillStyle: CSSProperties = {
    transform: `translate3d(${mobilePill.left}px, 0, 0)`,
    width: `${mobilePill.width}px`,
    opacity: mobilePill.visible ? 1 : 0,
  };

  return (
    <Context.Provider value={contextValue}>
      <div className="pf-app" onClickCapture={onAppClickCapture}>
        <div className="pf-nav-progress" data-state={progressState} aria-hidden="true" />
        <a href="#pf-main" className="pf-skip">{t("跳至内容", "Skip to content")}</a>
        <header ref={headerRef} className="pf-top" data-scrolled="false">
          <div className="pf-width pf-navwrap">
            <Link
              href="/"
              className="pf-brand"
              onPointerEnter={() => prefetchRoute("/")}
              onFocus={() => prefetchRoute("/")}
            >
              <BrandMark />
              <span>{displayContent(settings.siteName, locale)}</span>
            </Link>
            <nav
              ref={desktopNavRef}
              aria-label={t("主菜单", "Main menu")}
              className="pf-nav-desktop"
              data-pill-ready={desktopPill.visible ? "true" : "false"}
            >
              <span
                className="pf-nav-indicator"
                data-animate={desktopPill.animate ? "true" : "false"}
                style={desktopPillStyle}
                aria-hidden="true"
              />
              {pages.map(([path, title, , icon, enTitle]) => {
                const label = t(title, enTitle);
                const active = matchesPath(effectivePath, path);
                return (
                  <Link
                    key={path}
                    href={navHref(path)}
                    aria-current={active ? "page" : undefined}
                    onPointerEnter={() => prefetchRoute(navHref(path))}
                    onFocus={() => prefetchRoute(navHref(path))}
                  >
                    <SiteIcon iconKey={icon} size={15} className="pf-icon" />
                    <span>{label}</span>
                  </Link>
                );
              })}
            </nav>
            <div className="pf-navtools">
              <Link
                href="/partner"
                className="pf-partner-nav"
                aria-current={effectivePath === "/partner" ? "page" : undefined}
                onPointerEnter={() => prefetchRoute("/partner")}
                onFocus={() => prefetchRoute("/partner")}
              >
                {t("号台合作", "Partner")}
                <Icon name="upRight" size={13} />
              </Link>
              <span className="pf-nav-divider" aria-hidden="true" />
              <NotificationCenter settings={settings} events={events} />
              <FollowMenu stations={stations} events={events} compact />
              <ThemeToggle />
              <LanguageSwitch />
              <Link
                href="/me?tab=overview"
                className="pf-btn pf-signin"
                onPointerEnter={() => prefetchRoute("/me?tab=overview")}
                onFocus={() => prefetchRoute("/me?tab=overview")}
              >
                <Icon name="user" size={15} />
                <span>{memberName || t("登录", "Sign in")}</span>
              </Link>
              {showRegister && (
                <Link href="/me?register=1" prefetch={false} className="pf-btn pf-secondary pf-register">
                  {t("注册", "Register")}
                </Link>
              )}
            </div>
          </div>
        </header>
        <main id="pf-main" className="pf-width pf-main">
          <div key={pathname} className="pf-page-stage" data-navigating={pendingPath ? "true" : "false"}>
            {children}
          </div>
        </main>
        <div className="pf-foot-stage">
          <div className="pf-width">
            <div className="pf-foot-ledge" aria-hidden="true" />
            <footer className="pf-foot">
              <div className="pf-foot-grid">
                <div className="pf-foot-col">
                  <span className="pf-foot-heading">{t("站内导航", "NAVIGATION")}</span>
                  <div className="pf-foot-links">
                    <Link href="/">{t("行情首页", "Status")}</Link>
                    <Link href="/platforms">{t("号台大厅", "Platforms")}</Link>
                    <Link href="/updates">{t("价格记录", "Price history")}</Link>
                    <Link href="/claim">{t("自助领号", "Claim a seat")}</Link>
                    <Link href="/tools">{t("工具箱", "Toolbox")}</Link>
                  </div>
                </div>
                <div className="pf-foot-col">
                  <span className="pf-foot-heading">{t("服务与协作", "SERVICES & INFO")}</span>
                  <div className="pf-foot-links">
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
                    <button
                      type="button"
                      onClick={() => {
                        if (pathname === "/" || pathname === "/platforms") {
                          triggerOnboardingTour();
                        } else {
                          try { window.localStorage.removeItem("pf:tour-done:v1"); } catch { /* ignore */ }
                          startNavFeedback("/");
                          router.push("/");
                        }
                      }}
                    >
                      <SiteIcon iconKey="question" size={14} className="pf-icon" />
                      {t("新手引导", "Guide")}
                    </button>
                  </div>
                </div>
                <div className="pf-foot-col">
                  <button type="button" className="pf-btn pf-foot-cta" onClick={() => calculate()}>
                    <span>{t("收益试算器", "Earnings calculator")}</span>
                    <Icon name="arrow" size={14} />
                  </button>
                </div>
              </div>
              <div className="pf-foot-bottom">
                <span className="pf-foot-meta">
                  <span className="pf-live-dot" aria-hidden="true" />
                  <span>
                    {displayContent(settings.siteName, locale)} · {t("北京时间", "Beijing time")} · {t("今日访客", "Visitors today")} {market.todayVisitorCount.toLocaleString(locale)}
                  </span>
                </span>
                <span className="pf-foot-stamp">
                  {displayContent(settings.siteName, locale)} · LIVE TELEMETRY ARCHIVE
                </span>
              </div>
            </footer>
          </div>
        </div>
        <OnboardingTour />
        <nav
          ref={mobileDockRef}
          aria-label={t("底部导航", "Bottom navigation")}
          className="pf-mobile-dock"
          data-pill-ready={mobilePill.visible ? "true" : "false"}
        >
          <span
            className="pf-dock-indicator"
            data-animate={mobilePill.animate ? "true" : "false"}
            style={mobilePillStyle}
            aria-hidden="true"
          />
          {pages.map(([path, , compact, icon, , enCompact]) => {
            const short = t(compact, enCompact);
            const active = matchesPath(effectivePath, path);
            return (
              <Link
                key={path}
                href={navHref(path)}
                aria-label={short}
                aria-current={active ? "page" : undefined}
                onTouchStart={() => prefetchRoute(navHref(path))}
                onPointerEnter={() => prefetchRoute(navHref(path))}
                onFocus={() => prefetchRoute(navHref(path))}
              >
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
          onClose={() => setCalcOpen(false)}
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
            {calcOpen && (
              <Calculator key={choice.revision} stations={stations} rate={market.rate} stationId={choice.stationId} quoteId={choice.quoteId} />
            )}
          </div>
        </dialog>
      </div>
    </Context.Provider>
  );
}

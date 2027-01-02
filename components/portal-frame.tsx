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
import type { CommunityStats as CommunityStatsData } from "@/lib/partner-stats";
import type { QuoteSchedule } from "@/lib/quote-schedule";
import { FollowMenu } from "./follows";
import { Calculator } from "./market-tools";
import { NotificationCenter } from "./notification-center";
import { AnnouncementTicker } from "./announcement-ticker";
import { ContactRail } from "./contact-rail";
import { OnboardingTour, triggerOnboardingTour } from "./onboarding-tour";
import { BrandMark, Icon } from "./portal-icons";
import { SiteIcon } from "./icon-provider";
import { LanguageSwitch, useI18n } from "./i18n";
import { ThemeToggle } from "./theme-toggle";
import { displayContent } from "@/lib/i18n";

export const GLOBAL_SEARCH_EVENT = "pf:global-search";

const mobilePages = [
  ["/", "行情首页", "首页", "home", "Status", "Home"],
  ["/platforms", "号台大厅", "号台", "grid", "Platforms", "Platforms"],
  ["/updates", "价格记录", "价格记录", "pulse", "Price history", "History"],
  ["/claim", "自助领号", "领号", "ticket", "Claim a seat", "Claim"],
  ["/me", "我的账号", "账号", "user", "Account", "Account"],
  ["/bills", "我的账单", "账单", "bill", "Bills", "Bills"],
  ["/tools", "工具箱", "工具箱", "calculator", "Toolbox", "Toolbox"],
] as const;

type DesktopNavChild = { href: string; title: string; enTitle: string };
type DesktopNavItem = { path: string; title: string; icon: "home" | "grid" | "pulse" | "ticket" | "bill" | "calculator"; enTitle: string; children?: DesktopNavChild[] };

const desktopPages: DesktopNavItem[] = [
  { path: "/", title: "行情首页", icon: "home", enTitle: "Status" },
  { path: "/platforms", title: "号台大厅", icon: "grid", enTitle: "Platforms" },
  { path: "/updates", title: "价格记录", icon: "pulse", enTitle: "Price history", children: [
    { href: "/updates/changes", title: "调价动态", enTitle: "Updates" },
    { href: "/updates/history", title: "历史价格", enTitle: "Historical prices" },
    { href: "/withdrawals", title: "提现记录", enTitle: "Withdrawal records" },
  ] },
  { path: "/claim", title: "自助领号", icon: "ticket", enTitle: "Claim a seat" },
  { path: "/bills", title: "我的账单", icon: "bill", enTitle: "My bills" },
  { path: "/tools", title: "工具箱", icon: "calculator", enTitle: "Toolbox", children: [
    { href: "/tools/rt", title: "RT 工具", enTitle: "RT tools" },
    { href: "/tools/calc", title: "回本测算", enTitle: "Break-even" },
    { href: "/tools/guide", title: "新手指南", enTitle: "Getting started" },
    { href: "/tools/guides", title: "平台图文教程", enTitle: "Platform tutorials" },
  ] },
];

function extractBrandDomain(siteUrl: string): string {
  const trimmed = siteUrl?.trim();
  if (!trimmed) return "paofu.one";
  try {
    return new URL(trimmed).host || "paofu.one";
  } catch {
    return trimmed.replace(/^https?:\/\//i, "").replace(/\/.*$/, "") || "paofu.one";
  }
}

interface PortalMarket extends Market {
  schedules?: Pick<QuoteSchedule, "stationId" | "stationName" | "label" | "unitText" | "amount" | "effectiveDate" | "note">[];
}

interface MarketContext {
  market: PortalMarket;
  initialStats?: CommunityStatsData | null;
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
      const navRect = nav.getBoundingClientRect();
      const currentRect = current.getBoundingClientRect();
      const left = currentRect.left - navRect.left;
      const width = currentRect.width;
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
  return path === "/me" ? "/me?tab=seats" : path;
}

function matchesPath(currentPath: string, tabPath: string): boolean {
  return (
    currentPath === tabPath ||
    (tabPath !== "/" && currentPath.startsWith(`${tabPath}/`)) ||
    (tabPath === "/bills" && currentPath === "/unsettled") ||
    (tabPath === "/platforms" && currentPath.startsWith("/stations/")) ||
    (tabPath === "/updates" && currentPath === "/withdrawals")
  );
}

export function PortalFrame({ children, initial, initialStats = null, memberName, showRegister }: {
  children: ReactNode;
  initial: PortalMarket;
  initialStats?: CommunityStatsData | null;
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
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const headerRef = useRef<HTMLElement>(null);
  const desktopNavRef = useRef<HTMLElement>(null);
  const mobileDockRef = useRef<HTMLElement>(null);
  const calculator = useRef<HTMLDialogElement>(null);
  const prefetchedRef = useRef<Map<string, number>>(new Map());
  const progressDoneTimer = useRef<number | null>(null);
  const [choice, setChoice] = useState<{ stationId?: string; quoteId?: string; revision: number }>({ revision: 0 });
  const { settings, stations, events, contactLinks } = market;
  const tickerAnnouncements = market.announcements?.length
    ? market.announcements
    : settings.announcement
      ? displayContent(settings.announcement, locale).split("\n").map(line => line.trim()).filter(Boolean)
        .map((line, index) => ({ id: `legacy-${index}`, title: line, content: line }))
      : [];

  const calculate = useCallback((stationId?: string, quoteId?: string) => {
    setChoice(old => ({ stationId, quoteId, revision: old.revision + 1 }));
    setCalcOpen(true);
    calculator.current?.showModal();
  }, []);

  useEffect(() => {
    setMarket(initial);
    return () => request.current?.abort();
  }, [initial]);

  // Update scrolled shadow directly on the header DOM node with hysteresis so scrolling never jitters.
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

  useEffect(() => { setOpenMenu(null); }, [pathname]);

  useEffect(() => {
    if (!openMenu) return;
    const close = (event: PointerEvent) => {
      if (!(event.target as HTMLElement | null)?.closest(".pf-nav-group")) setOpenMenu(null);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpenMenu(null); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [openMenu]);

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
      else if (mobilePages.some(([path]) => path === fragment)) router.replace(fragment);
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

  const collectingCount = useMemo(
    () => (stations ?? []).filter(s => s.collectionStatus === "collecting").length,
    [stations],
  );
  const systemHealthy = !failed && (stations.length === 0 || collectingCount > 0);
  const brandDomain = useMemo(() => extractBrandDomain(settings.siteUrl), [settings.siteUrl]);

  const contextValue = useMemo<MarketContext>(
    () => ({ market, initialStats, pending, failed, refresh, calculate }),
    [market, initialStats, pending, failed, refresh, calculate],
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
            <div className="pf-nav-left">
              <Link
                href="/"
                className="pf-brand"
                onPointerEnter={() => prefetchRoute("/")}
                onFocus={() => prefetchRoute("/")}
              >
                <BrandMark size={34} />
                <span className="pf-brand-text">
                  <span className="pf-brand-title">{displayContent(settings.siteName, locale)}</span>
                  <small className="pf-brand-domain">{brandDomain}</small>
                </span>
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
                {desktopPages.map(({ path, title, icon, enTitle, children }) => {
                  const label = t(title, enTitle);
                  const active = matchesPath(effectivePath, path) || !!children?.some(child => matchesPath(effectivePath, child.href));
                  if (!children) {
                    return (
                      <Link
                        key={path}
                        href={navHref(path)}
                        aria-current={active ? "page" : undefined}
                        onPointerEnter={() => prefetchRoute(navHref(path))}
                        onFocus={() => prefetchRoute(navHref(path))}
                      >
                        <Icon name={icon} size={15} />
                        <span>{label}</span>
                      </Link>
                    );
                  }
                  const open = openMenu === path;
                  return (
                    <div key={path} className="pf-nav-group" data-open={open ? "true" : undefined}>
                      <Link
                        href={navHref(path)}
                        aria-current={active ? "page" : undefined}
                        onPointerEnter={() => prefetchRoute(navHref(path))}
                        onFocus={() => prefetchRoute(navHref(path))}
                      >
                        <Icon name={icon} size={15} />
                        <span>{label}</span>
                      </Link>
                      <button
                        type="button"
                        className="pf-nav-caret"
                        aria-label={t(`展开${label}子栏目`, `Show ${t(title, enTitle)} sections`)}
                        aria-haspopup="true"
                        aria-expanded={open}
                        onClick={() => setOpenMenu(open ? null : path)}
                      >
                        <Icon name="chevronDown" size={12} />
                      </button>
                      <div className="pf-nav-menu" role="menu" aria-label={t(`${label}子栏目`, `${t(title, enTitle)} sections`)}>
                        {children.map(child => (
                          <Link
                            key={child.href}
                            href={child.href}
                            role="menuitem"
                            aria-current={effectivePath === child.href || (child.href !== "/updates/changes" && matchesPath(effectivePath, child.href)) ? "page" : undefined}
                            onPointerEnter={() => prefetchRoute(child.href)}
                            onFocus={() => prefetchRoute(child.href)}
                            onClick={() => setOpenMenu(null)}
                          >
                            {t(child.title, child.enTitle)}
                          </Link>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </nav>
            </div>

            <div className="pf-navtools">
              <Link
                href="/partner"
                className="pf-header-partner"
                aria-label={t("平台合作", "Partner with us")}
                onPointerEnter={() => prefetchRoute("/partner")}
                onFocus={() => prefetchRoute("/partner")}
              >
                <Icon name="users" size={14} />
                <span>{t("平台合作", "Partner")}</span>
                <Icon name="upRight" size={13} />
              </Link>

              <Link
                href="/"
                className="pf-header-status"
                data-tone={systemHealthy ? "operational" : "warning"}
                title={t("查看实时系统与收量状态", "View real-time platform status")}
              >
                <span className="pf-header-status-dot" aria-hidden="true" />
                <span>{systemHealthy ? t("系统正常", "Operational") : t("状态波动", "Degraded")}</span>
              </Link>

              <span className="pf-nav-divider" aria-hidden="true" />

              <Link
                href="/me?tab=seats"
                className="pf-btn pf-signin"
                onPointerEnter={() => prefetchRoute("/me?tab=seats")}
                onFocus={() => prefetchRoute("/me?tab=seats")}
              >
                <span>{memberName || t("登录", "Sign in")}</span>
              </Link>
              {showRegister && (
                <Link href="/me?register=1" prefetch={false} className="pf-btn pf-secondary pf-register">
                  {t("注册", "Register")}
                </Link>
              )}

              <NotificationCenter settings={settings} events={events} announcements={market.announcements} />
              <span className="pf-mobile-only-tools">
                <FollowMenu stations={stations} events={events} compact />
                <ThemeToggle />
                <LanguageSwitch />
              </span>
              <Link
                href="/me?tab=seats"
                className="pf-user-iconlink"
                aria-label={t("我的账号", "My account")}
                title={t("我的账号", "My account")}
                aria-current={matchesPath(effectivePath, "/me") ? "page" : undefined}
                onPointerEnter={() => prefetchRoute("/me?tab=seats")}
                onFocus={() => prefetchRoute("/me?tab=seats")}
              >
                <Icon name="user" size={17} />
              </Link>
            </div>
          </div>
        </header>
        <main id="pf-main" className="pf-width pf-main">
          {tickerAnnouncements.length > 0 && (
            <div className="pf-announcement-slot pf-announcement-top">
              <AnnouncementTicker announcements={tickerAnnouncements} />
            </div>
          )}
          <div key={pathname} className="pf-page-stage" data-navigating={pendingPath ? "true" : "false"}>
            {children}
          </div>
        </main>
        <div className="pf-foot-stage">
          <div className="pf-width">
            <footer className="pf-foot">
              <div className="pf-foot-grid">
                <div className="pf-foot-col">
                  <span className="pf-foot-heading">{t("站内导航", "NAVIGATION")}</span>
                  <div className="pf-foot-links">
                    <Link href="/">{t("行情首页", "Status")}</Link>
                    <Link href="/platforms">{t("号台大厅", "Platforms")}</Link>
                    <Link href="/updates">{t("价格记录", "Price history")}</Link>
                    <Link href="/claim">{t("自助领号", "Claim a seat")}</Link>
                    <Link href="/me?tab=seats">{t("我的账号", "My account")}</Link>
                    <Link href="/tools">{t("工具箱", "Toolbox")}</Link>
                  </div>
                </div>
                <div className="pf-foot-col">
                  <span className="pf-foot-heading">{t("服务与协作", "SERVICES & INFO")}</span>
                  <div className="pf-foot-links">
                    <Link href="/partner">{t("号台合作", "Partner with us")}</Link>
                    {settings.channelUrl && (
                      <a href={settings.channelUrl} target="_blank" rel="noopener noreferrer">
                        {t("官方社群", "Official community")} <Icon name="upRight" size={13} />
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
                <div className="pf-foot-col pf-foot-col-end">
                  <div className="pf-foot-utils">
                    <FollowMenu stations={stations} events={events} compact />
                    <ThemeToggle />
                    <LanguageSwitch />
                  </div>
                  <button type="button" className="pf-btn pf-foot-cta" onClick={() => calculate()}>
                    <Icon name="calculator" size={14} />
                    <span>{t("收益试算器", "Earnings calculator")}</span>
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
                  {displayContent(settings.siteName, locale)} · LIVE MARKET TELEMETRY
                </span>
              </div>
            </footer>
          </div>
        </div>
        <ContactRail
          telegramUrl={contactLinks?.telegramUrl ?? ""}
          serviceUrl={contactLinks?.serviceUrl ?? ""}
          communityUrl={settings.channelUrl}
          contactUrl={settings.contactUrl}
        />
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
          {mobilePages.map(([path, , compact, icon, , enCompact]) => {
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

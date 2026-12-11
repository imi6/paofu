"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PlatformIcon } from "./platform-icon";
import { formatStationPackage, getStationPackageInfo } from "../lib/station-package";
import type {
  CollectionStatus,
  PlatformGroup,
  PublicStation,
  ServiceType,
  SiteSettings,
} from "../lib/types";

interface CatalogProps {
  stations: PublicStation[];
  settings: SiteSettings;
  todayVisitorCount: number;
}

interface Filters {
  search: string;
  platform: PlatformGroup | "";
}

const statusLabels: Record<CollectionStatus, string> = {
  unknown: "状态待确认",
  collecting: "收量中",
  paused: "暂停收量",
  full: "暂时已满",
};

const serviceLabels: Record<ServiceType, string> = {
  coding: "Coding",
  distillation: "蒸馏",
};

const statusOrder: Record<CollectionStatus, number> = {
  collecting: 0,
  unknown: 1,
  full: 2,
  paused: 3,
};

const emptyFilters: Filters = {
  search: "",
  platform: "",
};

const platformGroups: PlatformGroup[] = ["Claude", "Gemini", "OpenAI"];

function readFilters(search: string): Filters {
  const params = new URLSearchParams(search);
  const allowedPlatforms = new Set(platformGroups);
  const platform = params.getAll("platform").find(
    (value): value is PlatformGroup => allowedPlatforms.has(value as PlatformGroup),
  );

  return {
    search: params.get("q")?.trim() ?? "",
    platform: platform ?? "",
  };
}

function writeFilters(filters: Filters) {
  const params = new URLSearchParams();
  if (filters.search) params.set("q", filters.search);
  if (filters.platform) params.set("platform", filters.platform);

  const query = params.toString();
  const nextUrl = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
  window.history.replaceState(null, "", nextUrl);
}

function getStatusLabel(status: CollectionStatus) {
  return statusLabels[status];
}

function getUpdatedAt(value: string | null) {
  if (!value) return "更新时间待核对";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "更新时间待核对";

  return `${new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date)} 北京时间`;
}

function InstantSettlementBadge() {
  return (
    <span className="instant-settlement-badge">
      <span className="instant-settlement-icon" aria-hidden="true" />
      随时结算
    </span>
  );
}

function formatStation(station: PublicStation, siteUrl: string) {
  const quoteLines = [...station.quotes]
    .sort((left, right) => left.sortOrder - right.sortOrder)
    .map((quote) => {
      const name = quote.label ? `${quote.label}：` : "";
      const unit = quote.unitText ? ` / ${quote.unitText}` : "";
      const note = quote.note ? `（${quote.note}）` : "";
      return `${name}${quote.amount}${unit}${note}`;
    });

  const lines = [
    `😃${station.name}｜${getStatusLabel(station.collectionStatus)}`,
    `💲价格：${quoteLines.join("；") || "待补充"}`,
    `💰类型：${station.serviceTypes.map((type) => serviceLabels[type]).join(" + ") || "待补充"}`,
    ...(station.platformTags.length > 0 ? [`平台分组：${station.platformTags.join(" + ")}`] : []),
    `🤖模型：${station.modelTags.join("、") || station.modelDescription || "待补充"}`,
    `套餐：${formatStationPackage(station)}`,
    `查看详情：${siteUrl.replace(/\/$/, "")}/stations/${encodeURIComponent(station.id)}`,
  ];

  if (station.websiteUrl) lines.push(`访问网址：${station.websiteUrl}`);
  if (station.publicNote) lines.push(`备注：${station.publicNote}`);
  return lines.join("\n");
}

function buildAnnouncement(
  stations: PublicStation[],
  settings: SiteSettings,
  siteUrl: string,
) {
  const lines = [
    `🔥 ${settings.siteName || "跑付平台"}`,
    settings.introduction,
    ...stations.map((station) => formatStation(station, siteUrl)),
  ].filter(Boolean);

  if (settings.cooperationText) lines.push(settings.cooperationText);
  if (siteUrl) lines.push(`查看详情：${siteUrl}`);
  if (settings.channelUrl) lines.push(`关注频道：${settings.channelUrl}`);
  if (settings.contactUrl) lines.push(`联系咨询：${settings.contactUrl}`);
  return lines.join("\n\n");
}

export default function Catalog({ stations, settings, todayVisitorCount }: CatalogProps) {
  const router = useRouter();
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [copyMessage, setCopyMessage] = useState("");
  const [copyFallback, setCopyFallback] = useState("");
  const [hasLoadedFilters, setHasLoadedFilters] = useState(false);
  const announcementItems = settings.announcement
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
  const [isAnnouncementOpen, setIsAnnouncementOpen] = useState(announcementItems.length > 0);
  const [announcementIndex, setAnnouncementIndex] = useState(0);
  const announcementButtonRef = useRef<HTMLButtonElement>(null);

  const closeAnnouncement = useCallback(() => {
    setIsAnnouncementOpen(false);
    window.requestAnimationFrame(() => announcementButtonRef.current?.focus());
  }, []);

  useEffect(() => {
    setAnnouncementIndex(0);
    setIsAnnouncementOpen(announcementItems.length > 0);
  }, [settings.announcement, announcementItems.length]);

  useEffect(() => {
    if (!isAnnouncementOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeAnnouncement();
      if (event.key === "ArrowLeft") {
        setAnnouncementIndex((index) => Math.max(0, index - 1));
      }
      if (event.key === "ArrowRight") {
        setAnnouncementIndex((index) => Math.min(announcementItems.length - 1, index + 1));
      }
      if (event.key === "Tab") {
        const buttons = document.querySelectorAll<HTMLElement>(
          ".announcement-dialog button:not(:disabled)",
        );
        const firstButton = buttons[0];
        const lastButton = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === firstButton) {
          event.preventDefault();
          lastButton?.focus();
        } else if (!event.shiftKey && document.activeElement === lastButton) {
          event.preventDefault();
          firstButton?.focus();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isAnnouncementOpen, announcementItems.length, closeAnnouncement]);

  useEffect(() => {
    const syncFromUrl = () => setFilters(readFilters(window.location.search));
    syncFromUrl();
    setHasLoadedFilters(true);
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, []);

  useEffect(() => {
    if (!hasLoadedFilters) return;
    writeFilters(filters);
  }, [filters, hasLoadedFilters]);

  useEffect(() => {
    const refreshVisiblePage = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const refreshWhenVisible = () => router.refresh();
    const interval = window.setInterval(refreshVisiblePage, 30_000);

    document.addEventListener("visibilitychange", refreshVisiblePage);
    window.addEventListener("focus", refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshVisiblePage);
      window.removeEventListener("focus", refreshWhenVisible);
    };
  }, [router]);

  const publicStations = stations;

  const sortedStations = useMemo(
    () =>
      [...publicStations].sort((left, right) => {
        const statusDifference =
          statusOrder[left.collectionStatus] - statusOrder[right.collectionStatus];
        if (statusDifference !== 0) return statusDifference;
        if (left.isPinned !== right.isPinned) return left.isPinned ? -1 : 1;
        return (
          left.sortOrder - right.sortOrder || left.id.localeCompare(right.id)
        );
      }),
    [publicStations],
  );

  const visibleStations = useMemo(() => {
    const search = filters.search.trim().toLocaleLowerCase("zh-CN");

    return sortedStations.filter((station) => {
      if (search && !station.name.toLocaleLowerCase("zh-CN").includes(search)) {
        return false;
      }
      if (
        filters.platform &&
        !station.platformTags.includes(filters.platform)
      ) {
        return false;
      }
      return true;
    });
  }, [filters, sortedStations]);

  const collectingCount = publicStations.filter(
    (station) => station.collectionStatus === "collecting",
  ).length;
  const lastPublicUpdate = [
    settings.updatedAt,
    ...publicStations.map((station) => station.publicUpdatedAt ?? ""),
  ]
    .filter(Boolean)
    .sort()
    .at(-1) ?? "";
  const hasFilters =
    Boolean(filters.search) ||
    Boolean(filters.platform);

  function updateFilters(update: Partial<Filters>) {
    setFilters((current) => ({ ...current, ...update }));
  }

  function clearFilters() {
    setFilters(emptyFilters);
  }

  async function copyAnnouncement(targetStations: PublicStation[]) {
    if (targetStations.length === 0) {
      setCopyFallback("");
      setCopyMessage("当前没有可复制的号台信息");
      return;
    }

    const siteUrl = settings.siteUrl || window.location.origin;
    const announcement = buildAnnouncement(targetStations, settings, siteUrl);
    setCopyFallback("");

    try {
      await navigator.clipboard.writeText(announcement);
      setCopyMessage(`已复制 ${targetStations.length} 个号台的信息`);
    } catch {
      setCopyFallback(announcement);
      setCopyMessage("浏览器未允许访问剪贴板，可手动复制下方内容");
    }
  }

  return (
    <main className="catalog-page">
      <div className="catalog-shell">
        <header className="site-header">
          <a className="brand-lockup" href="#top" aria-label="回到首页顶部">
            <span className="brand-mark" aria-hidden="true">
              C
            </span>
            <span className="brand-name">{settings.siteName || "跑付平台"}</span>
          </a>
          <nav className="header-links" aria-label="站点导航">
            <a href="#how-it-works">合作流程</a>
            <a href="#stations">号台目录</a>
            <a href="#faq">常见问题</a>
            {settings.channelUrl && (
              <a href={settings.channelUrl} target="_blank" rel="noreferrer">
                关注频道 <span aria-hidden="true">↗</span>
              </a>
            )}
            {settings.contactUrl && (
              <a href={settings.contactUrl} target="_blank" rel="noreferrer">
                联系咨询 <span aria-hidden="true">↗</span>
              </a>
            )}
          </nav>
        </header>

        <section className="hero" id="top">
          <div className="hero-copy">
            <div className="eyebrow">
              <span className="eyebrow-mark" aria-hidden="true">01</span>
              面向跑付合作伙伴
            </div>
            <h1>
              让闲置额度
              <br />
              <span>找到合适的跑付台。</span>
            </h1>
            <p>
              {settings.introduction ||
                "从报价、模型到套餐信息，先把每台内容看清楚。确认适配后，再联系沟通合作。"}
            </p>
            <div className="settlement-highlight" aria-label="24小时随时结算，回款及时">
              <span className="settlement-highlight-time">24H</span>
              <span className="settlement-highlight-copy">
                <strong>随时结算</strong>
                <span>全天可结算，回款及时</span>
              </span>
            </div>
            <div className="hero-contact-panel" aria-label="开号联系与频道">
              <span className="hero-contact-heading">开号联系</span>
              <div className="hero-contact-links">
                <a href="https://t.me/zhizhishubot" target="_blank" rel="noreferrer">
                  @zhizhishubot <span aria-hidden="true">↗</span>
                </a>
                <a href="https://t.me/zhizhishushu" target="_blank" rel="noreferrer">
                  @zhizhishushu <span aria-hidden="true">↗</span>
                </a>
                <a href="https://t.me/ccpaofu" target="_blank" rel="noreferrer">
                  关注频道 <span aria-hidden="true">↗</span>
                </a>
              </div>
            </div>
            <div className="price-compare-panel" aria-label="比价联系">
              <div>
                <strong>发现更高价？</strong>
                <span>私聊发送对方价格，我帮你找高价渠道。</span>
              </div>
              <a
                href={`https://t.me/zhizhishushu?text=${encodeURIComponent("比价咨询\n平台/套餐：\n对方报价：\n请帮我找高价渠道。")}`}
                target="_blank"
                rel="noreferrer"
              >
                发送高价报价 <span aria-hidden="true">↗</span>
              </a>
            </div>
            <div className="hero-actions">
              <a className="hero-primary-link" href="#stations">
                浏览当前号台 <span aria-hidden="true">↗</span>
              </a>
            </div>
          </div>
          <div className="hero-visual" aria-label="跑付号台合作信息">
            <svg className="hero-connections" viewBox="0 0 520 420" fill="none" aria-hidden="true">
              <path d="M112 106 251 206M410 92 270 199M124 326 246 224M406 315 272 224" />
              <circle cx="260" cy="210" r="128" />
              <circle cx="260" cy="210" r="173" />
            </svg>
            <div className="visual-orbit-tag orbit-tag-one"><span className="orbit-tag-dot" />Coding</div>
            <div className="visual-orbit-tag orbit-tag-two"><span className="orbit-tag-dot orbit-tag-teal" />蒸馏</div>
            <div className="visual-orbit-tag orbit-tag-three"><span className="orbit-tag-dot orbit-tag-amber" />多台可选</div>
            <div className="hero-hub">
              <span className="hub-mark" aria-hidden="true">跑</span>
              <span className="hub-label">跑付平台</span>
              <strong>{String(publicStations.length).padStart(2, "0")}</strong>
              <span className="hub-caption">当前公开号台</span>
            </div>
            <div className="hero-visual-note">
              <span className="visual-note-mark" aria-hidden="true">↗</span>
              <span><strong>{collectingCount}</strong> 个号台正在收量</span>
            </div>
          </div>
        </section>

        <section className="value-strip" aria-label="合作信息">
          <div className="value-item">
            <span className="value-index">01</span>
            <div><strong>长期收量</strong><span>支持持续合作</span></div>
          </div>
          <div className="value-item">
            <span className="value-index">02</span>
            <div><strong>多台可选</strong><span>Coding / 蒸馏</span></div>
          </div>
          <div className="value-item">
            <span className="value-index">03</span>
            <div><strong>随时结算</strong><span>24H 随时结算，回款及时</span></div>
          </div>
        </section>

        {announcementItems.length > 0 && (
          <>
            <aside className="announcement" aria-label="站点公告">
              <span className="announcement-label">公告</span>
              <p>共 {announcementItems.length} 条公告，点击逐条阅读。</p>
              <button
                className="announcement-open-button"
                type="button"
                ref={announcementButtonRef}
                onClick={() => setIsAnnouncementOpen(true)}
              >
                阅读公告 <span aria-hidden="true">↗</span>
              </button>
            </aside>
            {isAnnouncementOpen && (
              <div
                className="announcement-overlay"
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) closeAnnouncement();
                }}
              >
                <section
                  className="announcement-dialog"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="announcement-dialog-title"
                >
                  <header className="announcement-dialog-header">
                    <div>
                      <span className="announcement-dialog-kicker">跑付平台</span>
                      <h2 id="announcement-dialog-title">平台公告</h2>
                    </div>
                    <button
                      className="announcement-dialog-close"
                      type="button"
                      aria-label="关闭公告"
                      autoFocus
                      onClick={closeAnnouncement}
                    >
                      ×
                    </button>
                  </header>
                  <p className="announcement-dialog-count">
                    第 {announcementIndex + 1} 条 / 共 {announcementItems.length} 条
                  </p>
                  <div className="announcement-dialog-message" aria-live="polite">
                    {announcementItems[announcementIndex]}
                  </div>
                  <footer className="announcement-dialog-footer">
                    <button
                      className="announcement-dialog-nav"
                      type="button"
                      disabled={announcementIndex === 0}
                      onClick={() => setAnnouncementIndex((index) => Math.max(0, index - 1))}
                    >
                      上一条
                    </button>
                    <button
                      className="announcement-dialog-nav announcement-dialog-next"
                      type="button"
                      disabled={announcementIndex === announcementItems.length - 1}
                      onClick={() => setAnnouncementIndex((index) => Math.min(announcementItems.length - 1, index + 1))}
                    >
                      下一条 <span aria-hidden="true">→</span>
                    </button>
                  </footer>
                </section>
              </div>
            )}
          </>
        )}

        <section className="how-section" id="how-it-works">
          <div className="how-heading">
            <div>
              <p className="section-kicker">合作流程</p>
              <h2>看清信息，再开始合作</h2>
            </div>
            <p>把合作前需要核对的信息集中在一起，减少来回询问，选择更直接。</p>
          </div>
          <div className="step-grid">
            <article className="step-card">
              <span className="step-number">01</span>
              <span className="step-icon" aria-hidden="true">⌕</span>
              <h3>查看当前号台</h3>
              <p>浏览公开报价、业务类型和当前收量状态。</p>
            </article>
            <article className="step-card">
              <span className="step-number">02</span>
              <span className="step-icon step-icon-blue" aria-hidden="true">✓</span>
              <h3>核对模型与套餐</h3>
              <p>逐项查看号台说明，确认模型、套餐和号型标签是否符合。</p>
            </article>
            <article className="step-card">
              <span className="step-number">03</span>
              <span className="step-icon step-icon-teal" aria-hidden="true">↗</span>
              <h3>沟通合作安排</h3>
              <p>提供号型、模型及数量，双方确认合适后安排合作。</p>
            </article>
          </div>
        </section>

        <section className="directory" id="stations">
          <div className="directory-heading">
            <div>
              <p className="section-kicker">公开号台与当前报价</p>
              <h2>找到适合自己的跑付台</h2>
              <p className="directory-description">按平台分组或号台名称查找，报价与说明以号台详情为准。</p>
            </div>
            <p className="directory-count">
              展示 <strong>{visibleStations.length}</strong> / {publicStations.length} 个号台
            </p>
          </div>
          <p className="directory-updated">
            {lastPublicUpdate
              ? `信息更新于 ${getUpdatedAt(lastPublicUpdate)}`
              : "尚无已发布的号台信息"}
          </p>

          <div className="catalog-toolbar">
            <div className="filter-list" role="group" aria-label="按平台筛选">
              <button
                className="platform-filter-button"
                type="button"
                aria-pressed={!filters.platform}
                onClick={() => updateFilters({ platform: "" })}
              >
                全部
              </button>
              {platformGroups.map((platform) => {
                const selected = filters.platform === platform;
                return (
                  <button
                    className="platform-filter-button"
                    type="button"
                    key={platform}
                    data-platform={platform}
                    aria-pressed={selected}
                    onClick={() => updateFilters({ platform })}
                  >
                    <span className="platform-filter-icon">
                      <PlatformIcon platform={platform} />
                    </span>
                    {platform}
                  </button>
                );
              })}
            </div>

            <label className="search-field">
              <span className="search-icon" aria-hidden="true">
                <svg viewBox="0 0 20 20" fill="none">
                  <circle cx="8.5" cy="8.5" r="5.5" />
                  <path d="m12.7 12.7 4.1 4.1" />
                </svg>
              </span>
              <span className="sr-only">搜索号台名称</span>
              <input
                type="search"
                value={filters.search}
                onChange={(event) => updateFilters({ search: event.target.value })}
                placeholder="搜索号台名称…"
              />
            </label>
          </div>

          {(copyMessage || copyFallback) && (
            <div className="copy-feedback" aria-live="polite">
              <p>{copyMessage}</p>
              {copyFallback && (
                <textarea
                  aria-label="可手动复制的号台信息"
                  readOnly
                  value={copyFallback}
                  onFocus={(event) => event.currentTarget.select()}
                />
              )}
              <button
                type="button"
                onClick={() => {
                  setCopyMessage("");
                  setCopyFallback("");
                }}
                aria-label="关闭复制提示"
              >
                ×
              </button>
            </div>
          )}

          {visibleStations.length > 0 ? (
            <div className="station-grid">
              {visibleStations.map((station) => {
                const status = station.collectionStatus;
                const statusClass = `status-${status}`;
                const packageInfo = getStationPackageInfo(station);

                return (
                  <article className="station-card" key={station.id}>
                    <div className="station-card-topline">
                      {station.platformTags.length > 0 && (
                        <div className="station-platform-groups" aria-label="平台分组">
                          {station.platformTags.map((platform) => (
                            <span className="platform-tag" key={platform} data-platform={platform}>
                              <span className="platform-filter-icon">
                                <PlatformIcon platform={platform} />
                              </span>
                              {platform}
                            </span>
                          ))}
                        </div>
                      )}
                      <span className={`status-badge ${statusClass}`}>
                        <span className="status-dot" aria-hidden="true" />
                        {getStatusLabel(status)}
                      </span>
                    </div>

                    <div className="station-title-row">
                      <h3>{station.name}</h3>
                      {station.isPinned && <span className="pinned-label">推荐</span>}
                    </div>

                    <div className="quote-block" aria-label="号台报价">
                      <div className="quote-list">
                        {station.quotes.length > 0 ? (
                          [...station.quotes]
                            .sort((left, right) => left.sortOrder - right.sortOrder)
                            .map((quote) => (
                              <div className="quote-row" key={quote.id}>
                                {quote.label && <span className="quote-label">{quote.label}</span>}
                                <span className="quote-amount">{quote.amount}</span>
                                {quote.priceIncreased && (
                                  <span className="price-increase-arrow" aria-label="价格上涨" title="价格上涨">↑</span>
                                )}
                                {quote.unitText && <span className="quote-unit">/ {quote.unitText}</span>}
                                {quote.note && <span className="quote-note">{quote.note}</span>}
                              </div>
                            ))
                        ) : (
                          <span className="quote-pending">报价待补充</span>
                        )}
                      </div>
                      {station.instantSettlement && <InstantSettlementBadge />}
                    </div>

                    <div className="station-meta">
                      <div className="station-meta-row">
                        <span className="meta-label">类型</span>
                        <div className="tag-list">
                          {station.serviceTypes.length > 0 ? (
                            station.serviceTypes.map((type) => (
                              <span className="type-tag" key={type}>
                                {serviceLabels[type]}
                              </span>
                            ))
                          ) : (
                            <span className="meta-pending">待补充</span>
                          )}
                        </div>
                      </div>
                      <div className="station-meta-row">
                        <span className="meta-label">模型</span>
                        <div>
                          {station.modelTags.length > 0 ? (
                            <div className="tag-list subtle-tags">
                              {station.modelTags.map((tag) => (
                                <span className="subtle-tag" key={tag}>
                                  {tag}
                                </span>
                              ))}
                            </div>
                          ) : <p className="meta-description">{station.modelDescription || "模型待补充"}</p>}
                        </div>
                      </div>
                      <div className="station-meta-row">
                        <span className="meta-label">套餐</span>
                        <div>
                          {packageInfo.description && (
                            <p className="meta-description requirement-text">{packageInfo.description}</p>
                          )}
                          {packageInfo.tags.length > 0 && (
                            <div className="tag-list subtle-tags">
                              {packageInfo.tags.map((tag) => (
                                <span className="subtle-tag" key={tag}>
                                  {tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {station.publicNote && <p className="station-note">{station.publicNote}</p>}

                    <div className="station-card-footer">
                      <div className="station-actions">
                        {station.websiteUrl && (
                          <a className="station-action-button" href={station.websiteUrl} target="_blank" rel="noopener noreferrer">
                            访问网址 <span aria-hidden="true">↗</span>
                          </a>
                        )}
                        <a className="station-action-button" href={`/stations/${encodeURIComponent(station.id)}`}>
                          查看详情 <span aria-hidden="true">↗</span>
                        </a>
                        <button
                          className="station-action-button"
                          type="button"
                          onClick={() => copyAnnouncement([station])}
                        >
                          复制信息
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="empty-state">
              <span className="empty-mark" aria-hidden="true">
                ⌕
              </span>
              <h3>{publicStations.length === 0 ? "号台信息整理中" : "暂无符合条件的号台"}</h3>
              <p>
                {publicStations.length === 0
                  ? "确认后的号台信息会在这里更新。"
                  : "试试更换关键词，或清除筛选条件。"}
              </p>
              {hasFilters && (
                <button type="button" onClick={clearFilters}>
                  清空筛选
                </button>
              )}
              {settings.channelUrl && publicStations.length === 0 && (
                <a href={settings.channelUrl} target="_blank" rel="noreferrer">
                  关注频道 <span aria-hidden="true">↗</span>
                </a>
              )}
            </div>
          )}
        </section>

        {settings.cooperationText && (
          <section className="cooperation-note">
            <div>
              <p className="section-kicker">合作说明</p>
              <h2>长期收量，持续合作</h2>
            </div>
            <p>{settings.cooperationText}</p>
          </section>
        )}

        <section className="faq-section" id="faq">
          <div className="faq-heading">
            <p className="section-kicker">合作前了解</p>
            <h2>常见问题</h2>
            <p>先了解号台信息怎么读，再按自己的情况选择。</p>
          </div>
          <div className="faq-list">
            <details className="faq-item">
              <summary>报价应该怎么看？<span aria-hidden="true">+</span></summary>
              <p>每张号台卡片会列出报价及单位。同一号台有多档报价时会分别展示，请结合对应说明查看。</p>
            </details>
            <details className="faq-item">
              <summary>怎么判断号台是否适合？<span aria-hidden="true">+</span></summary>
              <p>先核对业务类型、模型标签和套餐信息，再按页面分组筛选。具体信息以号台详情为准。</p>
            </details>
            <details className="faq-item">
              <summary>联系时需要提供哪些信息？<span aria-hidden="true">+</span></summary>
              <p>提供号型、模型及数量，方便双方核对对应号台的要求。</p>
            </details>
            <details className="faq-item">
              <summary>结算安排如何查看？<span aria-hidden="true">+</span></summary>
              <p>支持24H随时结算，回款及时。具体结算口径请在合作前沟通确认。</p>
            </details>
            <details className="faq-item">
              <summary>怎么确认信息是否最新？<span aria-hidden="true">+</span></summary>
              <p>号台详情会显示业务信息更新时间。报价和收量状态可能调整，联系前请以页面当前展示为准。</p>
            </details>
            <details className="faq-item">
              <summary>发现别人报价更高怎么办？<span aria-hidden="true">+</span></summary>
              <p>直接私聊发送对方的价格、平台和套餐信息，我会帮你寻找更高价渠道。</p>
            </details>
          </div>
        </section>

        <section className="closing-cta">
          <div>
            <p className="section-kicker">长期收量 · 持续合作</p>
            <h2>手里有号？从查看要求开始。</h2>
            <p>先选择合适的号台，联系时带上号型、模型和数量。</p>
          </div>
          <div className="closing-actions">
            <a className="hero-primary-link" href="#stations">查看当前号台 <span aria-hidden="true">↗</span></a>
            {settings.channelUrl && (
              <a className="hero-secondary-link" href={settings.channelUrl} target="_blank" rel="noreferrer">
                关注频道
              </a>
            )}
          </div>
        </section>

        <footer className="site-footer">
          <a className="footer-brand" href="#top">
            {settings.siteName || "跑付平台"}
          </a>
          <span>号台信息以页面最新展示为准</span>
          {settings.channelUrl && (
            <a href={settings.channelUrl} target="_blank" rel="noreferrer">
              Telegram 频道 <span aria-hidden="true">↗</span>
            </a>
          )}
        </footer>

        <section className="daily-visitor-count" aria-label="今日访客">
          <span>今日访客</span>
          <strong>{todayVisitorCount}</strong>
          <span>人</span>
        </section>
      </div>
    </main>
  );
}

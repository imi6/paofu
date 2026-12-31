"use client";

import Link from "next/link";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/i18n";
import { beijing, price } from "@/lib/catalog";
import { displayContent, displayTier, localizeEvent } from "@/lib/i18n";
import {
  announcementKey, FOLLOWING_LIMIT, mergeSeenIds, notificationScope, notificationUnread,
  parseSeenIds, SEEN_STORAGE_KEY, TIMELINE_LIMIT,
} from "@/lib/notification-read";
import type { Market, MarketEvent } from "@/lib/portal-types";
import { useFollows } from "./follows";
import { Icon, NotificationTabIcon } from "./portal-icons";
import { StationMark } from "./station-mark";
import styles from "./notification-center.module.css";

type NotificationTab = "notice" | "timeline" | "following";

function readSeenIds() {
  try {
    return parseSeenIds(window.localStorage.getItem(SEEN_STORAGE_KEY));
  } catch {
    return null; // Storage unavailable: keep the in-memory state.
  }
}

function relativeTimeLabel(iso: string, locale: "zh-CN" | "en", nowMs: number): string {
  if (!iso) return "";
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return "";
  const diffMs = nowMs - time;
  if (diffMs < 0) return "";
  const sec = Math.floor(diffMs / 1000);
  const min = Math.floor(sec / 60);
  const hr = Math.floor(min / 60);
  const day = Math.floor(hr / 24);

  if (sec < 60) return locale === "en" ? "Just now" : "刚刚";
  if (min < 60) return locale === "en" ? `${min}m ago` : `${min} 分钟前`;
  if (hr < 24) return locale === "en" ? `${hr}h ago` : `${hr} 小时前`;
  if (day < 14) return locale === "en" ? `${day}d ago` : `${day} 天前`;
  return "";
}

function eventDotTone(event: MarketEvent): "notice" | "up" | "down" | "price" {
  if (event.kind === "notice") return "notice";
  if (event.before && event.after) {
    const before = Number(event.before);
    const after = Number(event.after);
    if (Number.isFinite(before) && Number.isFinite(after)) {
      if (after > before) return "up";
      if (after < before) return "down";
    }
  }
  return "price";
}

interface NotificationCenterProps {
  settings: Market["settings"];
  events: MarketEvent[];
  announcements?: Market["announcements"];
}

export function NotificationCenter({ settings, events, announcements = [] }: NotificationCenterProps) {
  const { locale, t } = useI18n();
  const { ids: followedIds } = useFollows();
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState(0);
  const [seenIds, setSeenIds] = useState<Set<string>>(() => new Set());
  const [expandedNotice, setExpandedNotice] = useState("");
  const [pos, setPos] = useState<{ top: number; left: number; width: number }>({
    top: 64,
    left: 12,
    width: 380,
  });

  const noticeKey = announcementKey(settings.announcement, settings.updatedAt);
  const bulletin = noticeKey ? displayContent(settings.announcement, locale).trim() : "";
  const bulletinLines = bulletin ? bulletin.split("\n").map(line => line.trim()).filter(Boolean) : [];
  const noticeItems = announcements.length
    ? announcements.map(item => ({ id: item.id, title: item.title, content: item.content }))
    : bulletinLines.map((line, index) => ({ id: `line-${index}`, title: line, content: line }));
  const noticeOpen = !!noticeKey && expandedNotice === noticeKey;

  const defaultTab: NotificationTab = bulletin ? "notice" : "timeline";
  const [activeTab, setActiveTab] = useState<NotificationTab>(defaultTab);

  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
    const sync = () => {
      const stored = readSeenIds();
      if (stored) setSeenIds(stored);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === SEEN_STORAGE_KEY || event.key === null) sync();
    };
    sync();
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", sync);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", sync);
    };
  }, []);

  const scope = useMemo(() => notificationScope(events, followedIds, noticeKey), [events, followedIds, noticeKey]);
  const unread = useMemo(() => notificationUnread(scope, seenIds), [scope, seenIds]);
  const unreadCount = mounted ? unread.keys.size : 0;
  const tabs = [
    { id: "notice", label: t("公告", "Notice"), count: Number(unread.notice) },
    { id: "timeline", label: t("动态", "Timeline"), count: unread.timeline },
    { id: "following", label: t("关注", "Following"), count: unread.following },
  ] as const;

  function markRead(keys: Iterable<string>) {
    const next = mergeSeenIds(seenIds, readSeenIds() ?? new Set<string>(), scope.keys, keys);
    setSeenIds(next);
    try {
      window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify([...next]));
    } catch { /* Keep the read in memory even if persistence fails. */ }
  }

  function markOneRead(key: string) {
    if (unread.keys.has(key)) markRead([key]);
  }

  const computePosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const margin = 12;
    const vw = window.innerWidth;
    const width = Math.min(416, vw - margin * 2);
    const idealLeft = rect.right - width;
    const left = Math.max(margin, Math.min(idealLeft, vw - width - margin));
    const top = Math.min(rect.bottom + 10, window.innerHeight - 120);
    setPos({ top, left, width });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    computePosition();
    popoverRef.current?.focus({ preventScroll: true });
  }, [open, computePosition]);

  useEffect(() => {
    if (!open) return;
    const onResizeOrScroll = () => computePosition();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };

    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open, computePosition]);

  function toggleOpen() {
    if (!open) {
      setNowMs(Date.now());
      setExpandedNotice("");
      if (!bulletin && activeTab === "notice") setActiveTab("timeline");
    }
    setOpen(!open);
  }

  function closePopover() {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  const triggerLabel = unreadCount > 0
    ? t(`通知中心（${unreadCount} 条未读）`, `Notifications (${unreadCount} unread)`)
    : t("通知中心", "Notifications");

  const renderEventList = (items: Map<string, MarketEvent>, emptyKind: "timeline" | "following") => {
    if (!items.size) {
      return (
        <div className={styles.empty} role="status">
          <span className={styles.emptyIcon}>
            <Icon name={emptyKind === "following" ? "star" : "announce"} size={18} />
          </span>
          <strong>
            {emptyKind === "following"
              ? followedIds.length
                ? t("已关注号台暂无新动态", "No updates from followed platforms")
                : t("尚未关注任何号台", "No platforms followed yet")
              : t("暂无近期行情动态", "No recent market updates")}
          </strong>
          <p>
            {emptyKind === "following"
              ? followedIds.length
                ? t("当您关注的号台发布公告或调整价格时，会第一时间在这里呈现。", "New notices and rate updates from your followed platforms will appear here.")
                : t("在号台列表中点亮星标，即可在此集中追踪专属公告与调价。", "Star any platform in the catalog to track its notices and price updates here.")
              : t("管理员发布号台公告或调价记录后，这里会实时同步。", "Published notices and team price changes will appear here in real time.")}
          </p>
          {emptyKind === "following" && !followedIds.length && (
            <Link href="/platforms" className={styles.emptyLink} onClick={closePopover}>
              {t("前往号台大厅", "Browse platforms")} <Icon name="arrow" size={13} />
            </Link>
          )}
        </div>
      );
    }

    return (
      <div className={styles.scrollArea}>
        <ul className={styles.list}>
          {[...items].map(([key, raw]) => {
            const event = localizeEvent(raw, locale);
            const tone = eventDotTone(raw);
            const isUnread = unread.keys.has(key);
            const rel = nowMs ? relativeTimeLabel(raw.publishedAt, locale, nowMs) : "";
            const abs = beijing(raw.publishedAt, locale);
            const href = emptyKind === "following"
              ? `/updates/${encodeURIComponent(raw.id)}?followed=1`
              : `/updates/${encodeURIComponent(raw.id)}`;

            return (
              <li key={raw.id} className={styles.item}>
                <Link
                  href={href}
                  className={styles.itemLink}
                  onClick={() => {
                    markOneRead(key);
                    closePopover();
                  }}
                  onAuxClick={event => {
                    if (event.button === 1) markOneRead(key);
                  }}
                >
                  <span className={styles.dot} data-tone={tone} aria-hidden="true" />
                  <div className={styles.itemBody}>
                    <div className={styles.itemBadges}>
                      <span className={styles.kindTag} data-tone={tone}>
                        {raw.kind === "notice" ? t("号台公告", "Notice") : t("团队调价", "Rate change")}
                      </span>
                      <span className={styles.stationTag} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                        <StationMark stationId={raw.stationId} name={raw.stationName} size={16} />
                        <span>{raw.stationName}</span>
                      </span>
                      {isUnread && <span className={styles.newPill}>{t("未读", "Unread")}</span>}
                    </div>
                    <div className={styles.itemTitle}>
                      {raw.kind === "price" && raw.before && raw.after ? (
                        <>
                          {displayTier(raw.label || "统一价", locale)}{" "}
                          <span className={styles.priceShift}>
                            ¥{price(raw.before, locale)} → <b data-tone={tone}>¥{price(raw.after, locale)}</b>
                          </span>
                        </>
                      ) : (
                        event.title
                      )}
                    </div>
                    {event.body && raw.kind === "notice" && (
                      <p className={styles.itemSummary}>{event.body}</p>
                    )}
                    <div className={styles.itemTime}>
                      {rel ? `${rel} · ` : ""}{abs}
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-tour="notifications"
        className={styles.trigger}
        aria-label={triggerLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? panelId : undefined}
        data-open={open ? "true" : "false"}
        title={t("通知与公告", "Notifications & notices")}
        onClick={toggleOpen}
      >
        <Icon name="bell" size={16} />
        {unreadCount > 0 && (
          <span className={styles.badge} aria-hidden="true">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {mounted && open && createPortal(
        <div
          ref={popoverRef}
          id={panelId}
          role="dialog"
          tabIndex={-1}
          aria-label={t("系统通知与动态", "System notices & updates")}
          className={`pf-glass-popover ${styles.popover}`}
          style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: `calc(100dvh - ${pos.top + 12}px)` }}
        >
          <div className={styles.header}>
            <div className={styles.headerText}>
              <h2 className={styles.title}>{t("系统公告与动态", "Notifications")}</h2>
              <p className={styles.subtitle} role="status">
                {unreadCount ? t(`${unreadCount} 条未读`, `${unreadCount} unread`) : t("全部已读", "All read")}
              </p>
            </div>
            <button
              type="button"
              className={styles.markRead}
              disabled={!unreadCount}
              aria-describedby={`${panelId}-scope`}
              onClick={() => markRead(unread.keys)}
            >
              {t("全部标为已读", "Mark all as read")}
            </button>
            <button
              type="button"
              className={styles.closeIcon}
              aria-label={t("关闭通知栏", "Close notifications")}
              onClick={closePopover}
            >
              <Icon name="close" size={15} />
            </button>
            <p className={styles.scope} id={`${panelId}-scope`}>
              {t(
                `仅含置顶公告、全站最新 ${TIMELINE_LIMIT} 条及关注最新 ${FOLLOWING_LIMIT} 条动态，重复动态只计一次。`,
                `Only the pinned notice, latest ${TIMELINE_LIMIT} sitewide and latest ${FOLLOWING_LIMIT} followed updates. Overlaps count once.`,
              )}
            </p>
          </div>

          <div className={styles.tabs} role="tablist" aria-label={t("通知分类", "Notification categories")}>
            {tabs.map(({ id, label, count }, index) => (
              <button
                key={id}
                id={`${panelId}-${id}`}
                type="button"
                role="tab"
                aria-controls={`${panelId}-content`}
                aria-selected={activeTab === id}
                aria-label={count ? t(`${label}（${count} 条未读）`, `${label} (${count} unread)`) : label}
                tabIndex={activeTab === id ? 0 : -1}
                className={styles.tab}
                onClick={() => setActiveTab(id)}
                onKeyDown={event => {
                  let next: number;
                  switch (event.key) {
                    case "ArrowRight": next = (index + 1) % tabs.length; break;
                    case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
                    case "Home": next = 0; break;
                    case "End": next = tabs.length - 1; break;
                    default: return;
                  }
                  event.preventDefault();
                  setActiveTab(tabs[next].id);
                  document.getElementById(`${panelId}-${tabs[next].id}`)?.focus();
                }}
              >
                <NotificationTabIcon iconKey={`tab-${id}`} />
                <span>{label}</span>
                {count > 0 && (id === "notice"
                  ? <i className={styles.tabDot} aria-hidden="true" />
                  : <em className={styles.tabCount} aria-hidden="true">{count}</em>)}
              </button>
            ))}
          </div>

          <div key={activeTab} className={styles.body} role="tabpanel" id={`${panelId}-content`} aria-labelledby={`${panelId}-${activeTab}`}>
            {activeTab === "notice" && (
              noticeItems.length > 0 ? (
                <div className={styles.scrollArea}>
                  {noticeItems.map((item, index) => {
                    const itemKey = `${noticeKey}:${item.id}`;
                    const open = expandedNotice === itemKey;
                    return (
                      <div key={item.id} className={styles.noticeCard}>
                        <button
                          type="button"
                          className={styles.noticeTop}
                          aria-expanded={open}
                          aria-controls={`${panelId}-bulletin-${index}`}
                          onClick={() => {
                            markOneRead(noticeKey);
                            setExpandedNotice(open ? "" : itemKey);
                          }}
                        >
                          <span className={styles.pinnedBadge}>
                            {unread.notice && index === 0 && <span className={styles.dot} data-tone="notice" aria-hidden="true" />}
                            {t("置顶公告", "Pinned notice")}
                          </span>
                          {unread.notice && index === 0 && <span className={styles.newPill}>{t("未读", "Unread")}</span>}
                          <strong className={styles.noticeTitle}>{item.title}</strong>
                          <span className={styles.noticeAction}>
                            {open ? t("收起公告", "Collapse notice") : t("查看公告", "Open notice")}
                          </span>
                        </button>
                        <div id={`${panelId}-bulletin-${index}`} hidden={!open} className={styles.noticeContent}>
                          <p>{item.content}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className={styles.empty} role="status">
                  <span className={styles.emptyIcon}>
                    <Icon name="bell" size={18} />
                  </span>
                  <strong>{t("暂无平台公告", "No announcements right now")}</strong>
                  <p>{t("重要维护、规则调整与结算说明会第一时间置顶展示在这里。", "Important maintenance notes and settlement updates will appear here.")}</p>
                </div>
              )
            )}

            {activeTab === "timeline" && renderEventList(scope.timeline, "timeline")}
            {activeTab === "following" && renderEventList(scope.following, "following")}
          </div>

          <div className={styles.footer}>
            <Link href={activeTab === "following" ? "/updates?followed=1" : "/updates"} className={styles.footerLink} onClick={closePopover}>
              {activeTab === "following" ? t("查看关注动态", "All followed updates") : t("查看全部动态", "View all updates")}
              <Icon name="right" size={13} />
            </Link>
            <button type="button" className={styles.closeBtn} onClick={closePopover}>
              {t("关闭", "Close")}
            </button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

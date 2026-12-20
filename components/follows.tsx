"use client";

import Link from "next/link";
import { useId, useRef, useState, useSyncExternalStore } from "react";
import { useI18n } from "@/components/i18n";
import { beijing } from "@/lib/catalog";
import { localizeEvent } from "@/lib/i18n";
import type { MarketEvent, MarketStation } from "@/lib/portal-types";
import { Icon } from "./portal-icons";
import { StationMark } from "./station-mark";
import styles from "./follows.module.css";

const storageKey = "pf:follows:v1";
const initial = { ids: [] as string[], temporary: false };
let snapshot = initial;
const listeners = new Set<() => void>();

function publish(ids: string[], temporary = false) {
  snapshot = { ids, temporary };
  listeners.forEach(notify => notify());
}

function readIds(raw: string | null): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(value)) {
      return [...new Set(value.filter((id): id is string => typeof id === "string" && !!id.trim()))];
    }
  } catch { /* Treat invalid preferences as an empty list. */ }
  return [];
}

function sync() {
  if (snapshot.temporary) return;
  try {
    const ids = readIds(window.localStorage.getItem(storageKey));
    if (ids.length !== snapshot.ids.length || ids.some((id, i) => id !== snapshot.ids[i])) publish(ids);
  } catch {
    publish(snapshot.ids, true);
  }
}

function onStorage(event: StorageEvent) {
  if (event.key === storageKey || event.key === null) sync();
}

// Share one subscription across the header, filters and every station row.
function subscribe(notify: () => void) {
  if (!listeners.size) {
    sync();
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", sync);
  }
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", sync);
    }
  };
}

function toggle(id: string) {
  if (typeof window === "undefined" || !id.trim()) return;
  sync();
  const ids = snapshot.ids.includes(id) ? snapshot.ids.filter(item => item !== id) : [...snapshot.ids, id];
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(ids));
  } catch {
    publish(ids, true);
    return;
  }
  publish(ids);
}

function usePreferences() {
  return useSyncExternalStore(subscribe, () => snapshot, () => initial);
}

export function useFollows(): { ids: string[]; toggle: (id: string) => void } {
  const { ids } = usePreferences();
  return { ids, toggle };
}

export function FollowButton({ stationId, name, compact = false }: {
  stationId: string; name: string; compact?: boolean;
}) {
  const { t } = useI18n();
  const { ids, toggle } = useFollows();
  const followed = ids.includes(stationId);
  const label = t(`关注${name}`, `Follow ${name}`);
  const action = followed ? t(`取消关注${name}`, `Unfollow ${name}`) : label;
  return (
    <button type="button" className={styles.follow} data-compact={compact} disabled={!stationId.trim()}
      title={action} aria-label={label} aria-pressed={followed} onClick={() => toggle(stationId)}>
      <Icon name="star" size={compact ? 19 : 17} />
      {!compact && (followed ? t("已关注", "Following") : t("关注", "Follow"))}
    </button>
  );
}

type MenuProps = { stations: MarketStation[]; events: MarketEvent[]; compact?: boolean };

export function FollowMenu({ stations, events, compact = false }: MenuProps) {
  const { locale, t } = useI18n();
  const title = t("我的关注", "Following");
  const searchLabel = t("搜索号台", "Search platforms");
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const manage = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [view, setView] = useState<"manage" | "feed" | null>(null);
  const [query, setQuery] = useState("");
  const { ids, temporary } = usePreferences();
  const followed = new Set(ids);
  const count = stations.filter(s => followed.has(s.id)).length;
  const updates = view === "feed" ? events.filter(e => followed.has(e.stationId)) : [];
  const visible = view === "manage" ? stations.filter(s => s.name.toLowerCase().includes(query.trim().toLowerCase())) : [];
  const close = () => dialog.current?.close();

  function open() {
    setView(count ? "feed" : "manage");
    setQuery("");
    dialog.current?.showModal();
  }

  return (
    <>
      <button className={styles.trigger} type="button" aria-label={count ? `${title} (${count})` : title} aria-haspopup="dialog"
        aria-controls={id} onClick={open} title={title} data-has-count={count > 0 ? "true" : "false"}>
        <Icon name="star" size={16} />
        {!compact && <span>{title}</span>}
        {count > 0 && <em className={styles.count} aria-hidden="true">{count}</em>}
      </button>
      <dialog ref={dialog} id={id} className={`pf-dialog ${styles.dialog}`} aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-hint`} onClose={() => setView(null)}
        onClick={e => { if (e.target === e.currentTarget) close(); }}>
        <div className={styles.panel}>
          <div className={styles.heading}>
            <h2 id={`${id}-title`}>{title}</h2>
            <button type="button" aria-label={t("关闭我的关注", "Close following list")} className="pf-iconbtn" onClick={close}><Icon name="close" /></button>
          </div>
          <p id={`${id}-hint`} className={styles.hint} role="status">
            {temporary ? t("浏览器存储不可用，刷新后将丢失本次更改。", "Browser storage is unavailable. Refreshing will discard your changes.")
              : t("关注仅保存在本机浏览器。", "Your list is saved only in this browser.")}
            {t("不会发送站外通知。", " No notifications are sent outside this site.")}
          </p>
          <div className={styles.switcher} role="group" aria-label={t("关注视图", "Following views")}>
            <button type="button" aria-pressed={view === "feed"} onClick={() => setView("feed")}>{t("关注动态", "Updates")}</button>
            <button ref={manage} type="button" aria-pressed={view === "manage"} onClick={() => setView("manage")}>{t("管理关注", "Manage")} · {count}</button>
          </div>
          {view === "manage" && <>
            <div className={styles.search}>
              <Icon name="search" size={16} />
              <input ref={search} type="search" value={query} placeholder={searchLabel} aria-label={searchLabel} onChange={e => setQuery(e.target.value)} />
            </div>
            <div className={styles.content}>
              {!count && visible.length > 0 && <p className={styles.hint}>{t("还没有关注号台。点亮星标后，即可在这里查看公告和调价。", "You’re not following any platforms yet. Select a star to see notices and price changes here.")}</p>}
              <ul className={styles.list} aria-label={t("号台列表", "Platforms")}>
                {visible.map(station => <li className={styles.station} key={station.id}>
                  <Link onClick={close} href={`/stations/${encodeURIComponent(station.id)}`} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <StationMark stationId={station.id} name={station.name} platform={station.platformTags[0]} iconUrl={station.iconUrl} size={22} />
                    <span>{station.name}</span>
                  </Link>
                  <FollowButton stationId={station.id} name={station.name} />
                </li>)}
              </ul>
              {!visible.length && <p className={styles.empty} role="status">
                {query ? t("没有匹配的号台", "No matching platforms") : t("暂无可关注的号台", "No platforms available to follow")}
                {query && <button type="button" className="pf-textlink" onClick={() => { setQuery(""); search.current?.focus(); }}>{t("清空搜索", "Clear search")}</button>}
              </p>}
            </div>
          </>}
          {view === "feed" && <div className={styles.content}>
            {updates.length ? <ul className={styles.list} aria-label={t("最近关注动态，北京时间", "Recent updates from followed platforms, Beijing time")}>
              {updates.slice(0, 6).map(event => <li key={event.id}>
                <Link className={styles.update} onClick={close} href={`/updates/${encodeURIComponent(event.id)}?followed=1`}>
                  <span data-kind={event.kind} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <StationMark stationId={event.stationId} name={event.stationName} size={18} />
                    <span>{event.kind === "notice" ? t("号台公告", "Platform notice") : t("团队调价", "Team price change")} · {event.stationName}</span>
                  </span>
                  <time dateTime={event.publishedAt} title={t("北京时间", "Beijing time")}>{beijing(event.publishedAt, locale)}</time>
                  <strong>{localizeEvent(event, locale).title}</strong>
                </Link>
              </li>)}
            </ul> : <p className={styles.empty} role="status">
              {count ? t("已关注的号台暂无动态", "No updates from platforms you follow") : t("还没有关注号台", "You’re not following any platforms yet")}
              <button type="button" className="pf-textlink" onClick={() => { setView("manage"); manage.current?.focus(); }}>{t("去关注号台", "Follow platforms")}</button>
            </p>}
          </div>}
          <div className={styles.footer}>
            <Link className="pf-textlink" onClick={close} href="/platforms">{t("号台大厅", "Platforms")} <Icon name="arrow" size={15} /></Link>
            {count > 0 && <Link className="pf-textlink" onClick={close} href="/updates?followed=1">{t("全部关注动态", "All updates from platforms you follow")} <Icon name="right" size={15} /></Link>}
          </div>
        </div>
      </dialog>
    </>
  );
}

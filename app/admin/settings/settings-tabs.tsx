"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import styles from "./settings-tabs.module.css";

export interface SettingsTab {
  id: string;
  label: string;
  content: ReactNode;
}

function hashTab(ids: string[]): string | null {
  if (typeof window === "undefined") return null;
  const raw = window.location.hash.replace(/^#/, "");
  if (!raw) return null;
  const id = raw.startsWith("tab-") ? raw.slice(4) : raw;
  return ids.includes(id) ? id : null;
}

export function SettingsTabs({ tabs, defaultTab, ariaLabel }: {
  tabs: SettingsTab[];
  defaultTab: string;
  ariaLabel: string;
}) {
  const baseId = useId();
  const ids = tabs.map(tab => tab.id);
  const fallback = ids.includes(defaultTab) ? defaultTab : ids[0] ?? "";
  const [active, setActive] = useState(fallback);
  const buttonRefs = useRef<Record<string, HTMLAnchorElement | null>>({});

  // Follow server-driven tab changes (e.g. redirects carrying saved/error query params).
  useEffect(() => {
    setActive(current => {
      if (ids.includes(defaultTab)) return defaultTab;
      return ids.includes(current) ? current : ids[0] ?? "";
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultTab]);

  // Support direct anchors such as #security or #tab-security.
  useEffect(() => {
    function syncHash() {
      const fromHash = hashTab(ids);
      if (fromHash) setActive(fromHash);
    }
    syncHash();
    window.addEventListener("hashchange", syncHash);
    return () => window.removeEventListener("hashchange", syncHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join("|")]);

  function select(id: string) {
    setActive(id);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("tab", id);
    // Drop a stale tab anchor so it cannot override the selected tab on refresh.
    if (hashTab(ids) !== null) url.hash = "";
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }

  function onKeyDown(event: KeyboardEvent<HTMLAnchorElement>, index: number) {
    let next: number | null = null;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    if (next === null) return;
    event.preventDefault();
    const target = tabs[next];
    select(target.id);
    buttonRefs.current[target.id]?.focus();
  }

  return (
    <div className={styles.tabs}>
      <div className={styles.tabList} role="tablist" aria-label={ariaLabel}>
        {tabs.map((tab, index) => {
          const selected = tab.id === active;
          return (
            <a
              key={tab.id}
              ref={node => { buttonRefs.current[tab.id] = node; }}
              href={`?tab=${encodeURIComponent(tab.id)}`}
              role="tab"
              id={`${baseId}-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              className={styles.tab}
              onClick={event => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                event.preventDefault();
                select(tab.id);
              }}
              onKeyDown={event => onKeyDown(event, index)}
            >
              {tab.label}
            </a>
          );
        })}
      </div>
      {tabs.map(tab => {
        const selected = tab.id === active;
        return (
          <div
            key={tab.id}
            role="tabpanel"
            id={`${baseId}-panel-${tab.id}`}
            aria-labelledby={`${baseId}-tab-${tab.id}`}
            hidden={!selected}
            className={styles.tabPanel}
          >
            {tab.content}
          </div>
        );
      })}
    </div>
  );
}

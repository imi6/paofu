"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { AccountTabId } from "@/lib/me-tab";
import styles from "./account-tabs.module.css";

export type { AccountTabId };

type AccountTab = {
  id: AccountTabId;
  label: string;
  content: ReactNode;
};

type AccountTabsProps = {
  initialTab: AccountTabId;
  tabs: AccountTab[];
  extraLink?: ReactNode;
  ariaLabel: string;
};

export function AccountTabs({ initialTab, tabs, extraLink, ariaLabel }: AccountTabsProps) {
  const [current, setCurrent] = useState<AccountTabId>(initialTab);
  const tabRefs = useRef<Partial<Record<AccountTabId, HTMLButtonElement | null>>>({});
  const tabIds = tabs.map(tab => tab.id);

  useEffect(() => setCurrent(initialTab), [initialTab]);

  function select(tab: AccountTabId) {
    setCurrent(tab);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", tab);
    window.history.replaceState(window.history.state, "", url);
  }

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number;
    switch (event.key) {
      case "ArrowLeft":
        nextIndex = (index + tabIds.length - 1) % tabIds.length;
        break;
      case "ArrowRight":
        nextIndex = (index + 1) % tabIds.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = tabIds.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const next = tabIds[nextIndex];
    if (!next) return;
    select(next);
    tabRefs.current[next]?.focus();
  }

  return <div className={styles.accountTabs}>
    <div className={styles.toolbar}>
      <div className={styles.tabList} role="tablist" aria-label={ariaLabel}>
        {tabs.map((tab, index) => <button
          key={tab.id}
          ref={node => { tabRefs.current[tab.id] = node; }}
          type="button"
          role="tab"
          id={`me-tab-${tab.id}`}
          aria-controls={`me-panel-${tab.id}`}
          aria-selected={tab.id === current}
          tabIndex={tab.id === current ? 0 : -1}
          onClick={() => select(tab.id)}
          onKeyDown={event => moveFocus(event, index)}
        >{tab.label}</button>)}
      </div>
      {extraLink && <div className={styles.actions}>{extraLink}</div>}
    </div>
    {tabs.map(tab => <section
      key={tab.id}
      className={styles.panel}
      role="tabpanel"
      id={`me-panel-${tab.id}`}
      aria-labelledby={`me-tab-${tab.id}`}
      tabIndex={0}
      hidden={tab.id !== current}
    >{tab.content}</section>)}
  </div>;
}

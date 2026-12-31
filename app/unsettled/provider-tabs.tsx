"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import styles from "./provider-tabs.module.css";

export type ProviderTabId = "apihub" | "bykey" | "119" | "g1" | "kangaroo" | "supper" | "tmd" | "nonoapi" | "8088" | "xlink" | "lk999";

export interface ProviderTab {
  id: ProviderTabId;
  label: string;
  content: ReactNode;
}

type ProviderTabsProps = {
  tabs: ProviderTab[];
  defaultTab: ProviderTabId;
  ariaLabel: string;
};

// Existing deep links such as /unsettled#119, #apihub, #bykey and #applications
// are mapped onto their owning tab, and to a scroll target inside that tab.
const HASH_TO_TAB: Record<string, ProviderTabId> = {
  apihub: "apihub",
  "api-title": "apihub",
  applications: "apihub",
  "member-apihub-query": "apihub",
  "account-hint": "apihub",
  bykey: "bykey",
  liangxu: "bykey",
  "member-bykey-query": "bykey",
  "member-bykey-hint": "bykey",
  "119": "119",
  one19: "119",
  "119-title": "119",
  "119-applications": "119",
  "member-119-query": "119",
  "119-account-hint": "119",
  g1: "g1",
  "g1-title": "g1",
  "g1-applications": "g1",
  "member-g1-query": "g1",
  "g1-account-hint": "g1",
  kangaroo: "kangaroo",
  "kangaroo-title": "kangaroo",
  "kangaroo-applications": "kangaroo",
  "member-kangaroo-query": "kangaroo",
  "kangaroo-account-hint": "kangaroo",
  supper: "supper",
  "supper-title": "supper",
  "supper-applications": "supper",
  "member-supper-query": "supper",
  "supper-account-hint": "supper",
  tmd: "tmd",
  "tmd-title": "tmd",
  "tmd-applications": "tmd",
  "member-tmd-query": "tmd",
  "tmd-account-hint": "tmd",
  nonoapi: "nonoapi",
  "nonoapi-title": "nonoapi",
  "nonoapi-applications": "nonoapi",
  "member-nonoapi-query": "nonoapi",
  "nonoapi-account-hint": "nonoapi",
  "8088": "8088",
  "8088-title": "8088",
  "8088-applications": "8088",
  "member-8088-query": "8088",
  "8088-account-hint": "8088",
  "xlink": "xlink",
  "xlink-title": "xlink",
  "xlink-applications": "xlink",
  "member-xlink-query": "xlink",
  "xlink-account-hint": "xlink",
  "lk999": "lk999",
  "lk999-title": "lk999",
  "lk999-applications": "lk999",
  "member-lk999-query": "lk999",
  "lk999-account-hint": "lk999",
};

const TAB_IDS: ProviderTabId[] = ["apihub", "bykey", "119", "g1", "kangaroo", "supper", "tmd", "nonoapi", "8088", "xlink", "lk999"];

function isTabId(value: string | null): value is ProviderTabId {
  return value !== null && (TAB_IDS as string[]).includes(value);
}

function safeDecode(value: string): string {
  try { return decodeURIComponent(value); } catch { return value; }
}

function tabOfHash(hash: string): ProviderTabId | null {
  const key = safeDecode(hash.replace(/^#/, ""));
  return HASH_TO_TAB[key] ?? null;
}

export function ProviderTabs({ tabs, defaultTab, ariaLabel }: ProviderTabsProps) {
  const baseId = useId();
  const initial = tabs.some(tab => tab.id === defaultTab) ? defaultTab : tabs[0]?.id ?? "apihub";
  const [active, setActive] = useState<ProviderTabId>(initial);
  const [scrollTarget, setScrollTarget] = useState("");
  const [scrollNonce, setScrollNonce] = useState(0);
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  function syncFromLocation() {
    if (typeof window === "undefined") return;
    const rawHash = window.location.hash.replace(/^#/, "");
    const hash = rawHash ? safeDecode(rawHash) : "";
    const queryTab = new URLSearchParams(window.location.search).get("tab");
    const tab = (hash ? tabOfHash(hash) : null) ?? (isTabId(queryTab) ? queryTab : null);
    if (!tab) return;
    const target = hash && document.getElementById(hash) ? hash : tab;
    setActive(tab);
    setScrollTarget(target);
    setScrollNonce(value => value + 1);
  }

  useEffect(() => {
    syncFromLocation();
    window.addEventListener("hashchange", syncFromLocation);
    return () => window.removeEventListener("hashchange", syncFromLocation);
  }, []);

  useEffect(() => {
    if (!scrollNonce) return;
    const id = scrollTarget || active;
    const element = document.getElementById(id);
    if (element) element.scrollIntoView({ block: "start" });
  }, [active, scrollTarget, scrollNonce]);

  function select(id: ProviderTabId) {
    setActive(id);
    setScrollTarget(id);
    setScrollNonce(value => value + 1);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (url.hash !== `#${id}`) {
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}#${id}`);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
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

  return <div className={styles.providerTabs}>
    <div className={styles.tabList} role="tablist" aria-label={ariaLabel}>
      {tabs.map((tab, index) => {
        const selected = tab.id === active;
        return <button
          key={tab.id}
          ref={node => { buttonRefs.current[tab.id] = node; }}
          type="button"
          role="tab"
          id={`${baseId}-tab-${tab.id}`}
          aria-selected={selected}
          aria-controls={`${baseId}-panel-${tab.id}`}
          tabIndex={selected ? 0 : -1}
          className={styles.tab}
          onClick={() => select(tab.id)}
          onKeyDown={event => onKeyDown(event, index)}
        >{tab.label}</button>;
      })}
    </div>
    {tabs.map(tab => {
      const selected = tab.id === active;
      return <div
        key={tab.id}
        role="tabpanel"
        id={`${baseId}-panel-${tab.id}`}
        aria-labelledby={`${baseId}-tab-${tab.id}`}
        hidden={!selected}
        className={styles.tabPanel}
      >{tab.content}</div>;
    })}
  </div>;
}

"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n";
import { Breakeven } from "./breakeven";
import { Guide } from "./guide";
import { RtTool } from "./rt-tool";
import styles from "./toolbox.module.css";

const tabs = ["rt", "calc", "guide"] as const;
type Tab = (typeof tabs)[number];

export function Toolbox() {
  const { t } = useI18n();
  const search = useSearchParams();
  const [current, setCurrent] = useState<Tab>(() => tabs.find(tab => tab === search.get("tab")) ?? "rt");
  const labels = {
    rt: t("RT 工具", "RT tools"),
    calc: t("回本测算", "Break-even"),
    guide: t("新手指南", "Getting started"),
  };

  function select(tab: Tab) {
    if (current === tab) return;
    const url = new URL(window.location.href);
    url.searchParams.set("tab", tab);
    window.history.replaceState(null, "", url);
    setCurrent(tab);
  }

  return <div className={styles.toolbox}>
    <header className={styles.heading}>
      <div>
        <h1>{t("工具箱", "Toolbox")}</h1>
        <p>{t("Google 授权提取 RT 与本地批量转换 · 整组成本回本测算 & 实时比价 · 新手指南", "Google authorization RT extraction and local batch conversion · group break-even calculator and live comparison · getting started guide")}</p>
      </div>
      <div role="tablist" className={styles.tabs} aria-label={t("选择工具", "Select a tool")}>
        {tabs.map((tab, i) => <button type="button" role="tab" key={tab} id={`tool-${tab}`}
          aria-controls={`panel-${tab}`} aria-selected={tab === current} tabIndex={tab === current ? 0 : -1}
          onClick={() => select(tab)} onKeyDown={event => {
            const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 };
            if (!Object.hasOwn(to, event.key)) return;
            event.preventDefault();
            const next = tabs[(to[event.key as keyof typeof to] + tabs.length) % tabs.length];
            select(next);
            document.getElementById(`tool-${next}`)?.focus();
          }}>{labels[tab]}</button>)}
      </div>
    </header>
    {tabs.map(tab => <section key={tab} role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tool-${tab}`}
      hidden={tab !== current} tabIndex={0}>
      {tab === current && (tab === "calc" ? <Breakeven /> : tab === "guide" ? <Guide /> : <RtTool />)}
    </section>)}
  </div>;
}

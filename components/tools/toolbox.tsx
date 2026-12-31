"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useI18n } from "@/components/i18n";
import styles from "./toolbox.module.css";

export const TOOL_TABS = [
  { key: "rt", href: "/tools/rt", title: "RT 工具", enTitle: "RT tools" },
  { key: "calc", href: "/tools/calc", title: "回本测算", enTitle: "Break-even" },
  { key: "guide", href: "/tools/guide", title: "新手指南", enTitle: "Getting started" },
  { key: "guides", href: "/tools/guides", title: "平台图文教程", enTitle: "Platform tutorials" },
] as const;

export type ToolTabKey = (typeof TOOL_TABS)[number]["key"];

export function Toolbox({ active, children }: { active: ToolTabKey; children: ReactNode }) {
  const { t } = useI18n();

  return <div className={styles.toolbox}>
    <header className={styles.heading}>
      <div>
        <h1>{t("工具箱", "Toolbox")}</h1>
        <p>{t("Google 授权提取 RT 与本地批量转换 · 整组成本回本测算 & 实时比价 · 新手指南 · 平台图文教程", "Google authorization RT extraction and local batch conversion · group break-even calculator and live comparison · getting started guide · platform tutorials")}</p>
      </div>
      <nav className={styles.tabs} aria-label={t("工具箱栏目", "Toolbox sections")}>
        {TOOL_TABS.map(tab => (
          <Link key={tab.key} href={tab.href} aria-current={tab.key === active ? "page" : undefined}>
            {t(tab.title, tab.enTitle)}
          </Link>
        ))}
      </nav>
    </header>
    <section className={styles.panel}>
      {children}
    </section>
  </div>;
}

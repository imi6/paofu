"use client";

import Link from "next/link";
import { useState } from "react";
import { useI18n } from "@/components/i18n";
import type { Guide } from "@/lib/guides";
import styles from "./guides.module.css";

function platformLabel(platform: string): string {
  if (!platform) return "通用";
  const known: Record<string, string> = {
    cloud: "Cloud",
    g1: "G1",
    never: "Never",
    ccgateway: "CC Gateway",
    tmdapi: "TMD API",
    p8088: "8088",
    nono: "Nono",
    hotkey: "Hotkey",
  };
  return known[platform] ?? platform.toUpperCase();
}

export function GuideDirectory({ guides, embedded = false }: { guides: Guide[]; embedded?: boolean }) {
  const { t } = useI18n();
  const platforms = [...new Set(guides.map(guide => guide.platform).filter(Boolean))];
  const [selected, setSelected] = useState<string>("all");
  const visible = selected === "all" ? guides : guides.filter(guide => guide.platform === selected);

  return (
    <div className={styles.page}>
      {embedded ? (
        <div className={styles.filterBar}>
          <p>{t("按平台查看开号、领取与使用教程，也可从号台详情页进入对应教程。", "Browse setup, claiming and usage tutorials by platform, or open them from a platform detail page.")}</p>
          {platforms.length > 0 && (
            <div className={styles.tabs} role="tablist" aria-label={t("按平台筛选", "Filter by platform")}>
              <button type="button" role="tab" aria-selected={selected === "all"} onClick={() => setSelected("all")}>
                {t("全部", "All")}
              </button>
              {platforms.map(platform => (
                <button key={platform} type="button" role="tab" aria-selected={selected === platform} onClick={() => setSelected(platform)}>
                  {platformLabel(platform)}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <header className={styles.heading}>
          <div>
            <h1>{t("平台图文教程", "Platform tutorials")}</h1>
            <p>{t("按平台查看开号、领取与使用教程，也可从号台详情页进入对应教程。", "Browse setup, claiming and usage tutorials by platform, or open them from a platform detail page.")}</p>
          </div>
          {platforms.length > 0 && (
            <div className={styles.tabs} role="tablist" aria-label={t("按平台筛选", "Filter by platform")}>
              <button type="button" role="tab" aria-selected={selected === "all"} onClick={() => setSelected("all")}>
                {t("全部", "All")}
              </button>
              {platforms.map(platform => (
                <button key={platform} type="button" role="tab" aria-selected={selected === platform} onClick={() => setSelected(platform)}>
                  {platformLabel(platform)}
                </button>
              ))}
            </div>
          )}
        </header>
      )}

      {!visible.length ? (
        <p className={styles.empty}>{t("暂无公开教程，敬请期待。", "No public tutorials yet. Stay tuned.")}</p>
      ) : (
        <div className={styles.grid}>
          {visible.map(guide => {
            const content = (
              <>
                <div className={styles.cardTop}>
                  <span className={styles.badge}>{platformLabel(guide.platform)}{guide.model ? ` · ${guide.model}` : ""}</span>
                  <span className={styles.kind}>
                    {guide.mode === "link" ? t("图文链接", "External guide") : t(`${guide.steps.length} 步图文`, `${guide.steps.length} steps`)}
                  </span>
                </div>
                <h2>{guide.title}</h2>
                {guide.summary && <p className={styles.summary}>{guide.summary}</p>}
                <div className={styles.meta}>
                  {guide.stationName && <span>{t("适用号台", "Platform")}：{guide.stationName}</span>}
                  <strong>{guide.mode === "link" ? t("查看教程 ↗", "Open guide ↗") : t("查看图文 →", "Read guide →")}</strong>
                </div>
              </>
            );
            return guide.mode === "link" && guide.externalUrl ? (
              <a key={guide.id} className={styles.card} href={guide.externalUrl} target="_blank" rel="noopener noreferrer">
                {content}
              </a>
            ) : (
              <Link key={guide.id} className={styles.card} href={`/guides/${encodeURIComponent(guide.id)}`}>
                {content}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

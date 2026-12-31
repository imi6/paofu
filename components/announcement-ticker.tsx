"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { useI18n } from "./i18n";
import { Icon } from "./portal-icons";
import type { PublicAnnouncement } from "@/lib/types";
import styles from "./announcement-ticker.module.css";

export function AnnouncementTicker({ announcements }: { announcements: PublicAnnouncement[] }) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<PublicAnnouncement | null>(null);

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected]);

  if (!announcements.length) return null;
  const scrolling = announcements.length > 1;
  const duration = `${Math.max(12, announcements.length * 7)}s`;
  const trackStyle = { "--ticker-duration": duration } as CSSProperties;
  const titles = (duplicate: boolean) => announcements.map(item => (
    <button
      key={`${duplicate ? "dup" : "src"}-${item.id}`}
      type="button"
      className={styles.title}
      tabIndex={duplicate ? -1 : 0}
      aria-hidden={duplicate || undefined}
      onClick={() => setSelected(item)}
    >
      <span className={styles.dot} aria-hidden="true" />
      <span>{item.title}</span>
    </button>
  ));

  return (
    <>
      <div className={styles.bar} role="region" aria-label={t("平台公告", "Site announcements")}>
        <span className={styles.label}>
          <span className={styles.barMark} aria-hidden="true" />
          <strong>{t("平台公告", "Site notice")}</strong>
        </span>
        <div className={styles.viewport}>
          {scrolling ? (
            <div className={styles.track} style={trackStyle}>
              <div className={styles.group}>{titles(false)}</div>
              <div className={styles.group}>{titles(true)}</div>
            </div>
          ) : (
            <div className={styles.staticGroup}>{titles(false)}</div>
          )}
        </div>
        <span className={styles.caret} aria-hidden="true"><Icon name="chevronDown" size={15} /></span>
      </div>
      {selected && (
        <div className={styles.backdrop} role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSelected(null); }}>
          <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="announcement-detail-title">
            <div className={styles.modalHead}>
              <h2 id="announcement-detail-title">{selected.title}</h2>
              <button type="button" className={styles.closeButton} onClick={() => setSelected(null)} aria-label={t("关闭", "Close")}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <p className={styles.content}>{selected.content}</p>
          </div>
        </div>
      )}
    </>
  );
}

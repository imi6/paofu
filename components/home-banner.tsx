"use client";

import Link from "next/link";
import { displayContent } from "@/lib/i18n";
import { useI18n } from "./i18n";
import { BrandMark, Icon } from "./portal-icons";
import { triggerOnboardingTour } from "./onboarding-tour";
import styles from "./home-banner.module.css";

interface HomeBannerProps {
  siteName: string;
  introduction: string;
}

export function HomeBanner({ siteName, introduction }: HomeBannerProps) {
  const { locale, t } = useI18n();
  const brand = displayContent(siteName, locale).trim() || "跑付平台";
  const subtitle = displayContent(introduction, locale).trim()
    || t("看渠道报价，自助领号，按日核对跑量。", "Compare channel rates, claim seats, and reconcile daily volume.");

  return (
    <section className={styles.banner} aria-label={t("平台简介", "Platform overview")}>
      <div className={styles.glow} aria-hidden="true" />
      <div className={styles.grid} aria-hidden="true" />
      <div className={styles.copy}>
        <span className={styles.eyebrow}>
          <i aria-hidden="true">///</i> {brand} / LIVE MARKET
        </span>
        <h2 className={styles.title}>
          {t("跑付，找靠谱号台。", "Paofu — find the right platform.")}
        </h2>
        <p className={styles.subtitle}>{subtitle}</p>
        <div className={styles.actions}>
          <Link href="/claim" className={styles.primary}>
            <span>{t("自助领号", "Claim a seat")}</span>
            <Icon name="arrow" size={15} />
          </Link>
          <button
            type="button"
            className={styles.secondary}
            onClick={() => triggerOnboardingTour()}
          >
            <Icon name="question" size={15} />
            <span>{t("三步看懂跑付", "How it works")}</span>
          </button>
        </div>
      </div>
      <div className={styles.art} aria-hidden="true">
        <span className={styles.sun} />
        <span className={styles.ring} />
        <svg className={styles.hills} viewBox="0 0 560 220" preserveAspectRatio="none">
          <path d="M0 190 L110 120 L210 168 L320 96 L430 158 L560 108 L560 220 L0 220 Z" fill="rgba(255,255,255,0.06)" />
          <path d="M0 208 L150 152 L280 196 L410 132 L560 178 L560 220 L0 220 Z" fill="rgba(255,255,255,0.08)" />
        </svg>
        <span className={styles.streakA} />
        <span className={styles.streakB} />
        <span className={styles.streakC} />
        <span className={styles.mark}>
          <BrandMark size={132} />
        </span>
      </div>
    </section>
  );
}

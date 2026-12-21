"use client";

import { createPortal } from "react-dom";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useI18n } from "@/components/i18n";
import { Icon } from "./portal-icons";
import styles from "./onboarding-tour.module.css";

const STORAGE_KEY = "pf:tour-done:v1";
const REPLAY_EVENT = "pf:replay-onboarding-tour";

export function triggerOnboardingTour() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(REPLAY_EVENT));
}

type TourStep = {
  id: string;
  selector: string;
  icon: "home" | "search" | "bell" | "ticket";
  titleZh: string;
  titleEn: string;
  bodyZh: string;
  bodyEn: string;
  padding?: number;
  radius?: number;
};

const STEPS: TourStep[] = [
  {
    id: "hero",
    selector: '[data-tour="hero"]',
    icon: "home",
    titleZh: "实时行情中枢与高清海报",
    titleEn: "Live market telemetry & HD posters",
    bodyZh: "一眼掌握收量中的号台、可领席位与参考汇率；点击右上角「生成海报」可一键导出 2× 高清行情图分享。",
    bodyEn: "Monitor active intake, claimable seats, and live exchange rates at a glance. Click Poster to export a 2× HD market image.",
    padding: 8,
    radius: 24,
  },
  {
    id: "controls",
    selector: '[data-tour="catalog-controls"]',
    icon: "search",
    titleZh: "分组筛选、快捷搜索与卡片简介",
    titleEn: "Quick filters, search & card briefs",
    bodyZh: "支持按分组与状态快速筛选，按 / 键直达搜索；点击报价即可试算收益，手机端轻触卡片可先看毛玻璃简介再进详情。",
    bodyEn: "Filter by group or intake status, press / to jump into search, click any rate to estimate payouts, or tap mobile cards for a quick brief.",
    padding: 6,
    radius: 16,
  },
  {
    id: "notifications",
    selector: '[data-tour="notifications"]',
    icon: "bell",
    titleZh: "顶栏通知与调价中心",
    titleEn: "Notifications & rate updates",
    bodyZh: "点击铃铛集中查看平台置顶公告、近期调价动态与已关注号台提醒，打开查阅后未读角标会自动清零。",
    bodyEn: "Open the bell anytime for pinned site notices, recent price changes, and updates from platforms you follow.",
    padding: 8,
    radius: 999,
  },
  {
    id: "claim",
    selector: '[data-tour="claim-entry"]',
    icon: "ticket",
    titleZh: "自助领号与透明对账",
    titleEn: "Self-serve seats & transparent bills",
    bodyZh: "首次领号前，在「我的账号」选一种收款方式并绑定：冷钱包、币安 ID（需填 UID 和用户名）或欧易 ID。本站账单看「我的账单」，号台未结算金额看「未结算查询」。",
    bodyEn: "Before your first claim, set up one payout method in My Account: cold wallet, Binance ID (UID and username required) or OKX ID. Use My Bills for this site’s bills and Unsettled for outstanding platform balances.",
    padding: 7,
    radius: 999,
  },
];

type RectBox = {
  top: number;
  left: number;
  width: number;
  height: number;
  radius: number;
};

function readCompleted(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCompleted() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, "1");
  } catch {
    /* Storage unavailable */
  }
}

export function OnboardingTour() {
  const pathname = usePathname();
  const { t } = useI18n();
  const [mounted, setMounted] = useState(false);
  const [active, setActive] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [spotlight, setSpotlight] = useState<RectBox | null>(null);
  const [cardStyle, setCardStyle] = useState<{ top: number; left: number; width: number }>({
    top: 120,
    left: 16,
    width: 340,
  });
  const cardRef = useRef<HTMLDivElement>(null);

  const step = useMemo(() => STEPS[stepIndex] ?? STEPS[0], [stepIndex]);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Auto-start once on the very first visit to the homepage or directory
  useEffect(() => {
    if (!mounted || (pathname !== "/" && pathname !== "/platforms")) return;
    if (readCompleted()) return;
    const timer = window.setTimeout(() => {
      if (document.querySelector("dialog[open]")) return;
      setStepIndex(0);
      setActive(true);
    }, 480);
    return () => window.clearTimeout(timer);
  }, [mounted, pathname]);

  // Allow manual replay from footer button on any page (if on home, run full tour; otherwise filter available targets)
  useEffect(() => {
    if (!mounted) return;
    const onReplay = () => {
      const firstAvailable = STEPS.findIndex(item => Boolean(document.querySelector(item.selector)));
      setStepIndex(firstAvailable >= 0 ? firstAvailable : 0);
      setActive(true);
    };
    window.addEventListener(REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(REPLAY_EVENT, onReplay);
  }, [mounted]);

  const finish = useCallback(() => {
    writeCompleted();
    setActive(false);
  }, []);

  const measureAndPosition = useCallback(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const cardW = Math.min(368, vw - margin * 2);
    const cardH = cardRef.current?.offsetHeight || 216;

    const target = document.querySelector(step.selector) as HTMLElement | null;
    if (!target) {
      setSpotlight(null);
      setCardStyle({
        top: Math.max(margin, Math.round((vh - cardH) / 2)),
        left: Math.round((vw - cardW) / 2),
        width: cardW,
      });
      return;
    }

    const rect = target.getBoundingClientRect();
    const visible = rect.width > 0 && rect.height > 0;
    if (!visible) {
      setSpotlight(null);
      setCardStyle({
        top: Math.max(margin, Math.round((vh - cardH) / 2)),
        left: Math.round((vw - cardW) / 2),
        width: cardW,
      });
      return;
    }

    const pad = step.padding ?? 8;
    const boxTop = Math.max(4, rect.top - pad);
    const boxLeft = Math.max(4, rect.left - pad);
    const boxW = Math.min(vw - boxLeft - 4, rect.width + pad * 2);
    const boxH = Math.min(vh - boxTop - 4, rect.height + pad * 2);

    setSpotlight({
      top: boxTop,
      left: boxLeft,
      width: boxW,
      height: boxH,
      radius: step.radius ?? 16,
    });

    const gap = 14;
    const spaceBelow = vh - (boxTop + boxH) - margin;
    const spaceAbove = boxTop - margin;

    let top: number;
    if (spaceBelow >= cardH + gap || spaceBelow >= spaceAbove) {
      top = Math.min(vh - cardH - margin, boxTop + boxH + gap);
    } else {
      top = Math.max(margin, boxTop - cardH - gap);
    }
    top = Math.max(margin, Math.min(top, vh - cardH - margin));

    // Align horizontally centered with target, clamped strictly inside viewport
    const centerLeft = boxLeft + boxW / 2 - cardW / 2;
    const left = Math.max(margin, Math.min(centerLeft, vw - cardW - margin));

    setCardStyle({ top: Math.round(top), left: Math.round(left), width: Math.round(cardW) });
  }, [step]);

  // Smoothly scroll target into comfortable view whenever the step changes
  useEffect(() => {
    if (!active) return;
    const target = document.querySelector(step.selector) as HTMLElement | null;
    if (target) {
      const rect = target.getBoundingClientRect();
      const outOfView = rect.top < 76 || rect.bottom > window.innerHeight - 100;
      if (outOfView) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
    measureAndPosition();
    const settleA = window.setTimeout(measureAndPosition, 160);
    const settleB = window.setTimeout(measureAndPosition, 380);
    return () => {
      window.clearTimeout(settleA);
      window.clearTimeout(settleB);
    };
  }, [active, step, measureAndPosition]);

  useLayoutEffect(() => {
    if (!active) return;
    measureAndPosition();
  }, [active, stepIndex, measureAndPosition]);

  useEffect(() => {
    if (!active) return;
    const onChange = () => measureAndPosition();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finish();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        if (stepIndex < STEPS.length - 1) setStepIndex(i => i + 1);
        else finish();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        if (stepIndex > 0) setStepIndex(i => i - 1);
      }
    };
    window.addEventListener("resize", onChange);
    window.addEventListener("scroll", onChange, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", onChange);
      window.removeEventListener("scroll", onChange, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [active, stepIndex, measureAndPosition, finish]);

  if (!mounted || !active) return null;

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === STEPS.length - 1;

  return createPortal(
    <div className={styles.overlay} role="presentation">
      {/* Clickable veil catcher; when spotlight exists, cutout box-shadow casts the real dimmed mask */}
      <div
        className={spotlight ? styles.veilCatcher : styles.veilFull}
        onClick={finish}
        aria-hidden="true"
      />

      {spotlight && (
        <div
          className={styles.spotlight}
          style={{
            top: spotlight.top,
            left: spotlight.left,
            width: spotlight.width,
            height: spotlight.height,
            borderRadius: spotlight.radius,
          }}
          aria-hidden="true"
        />
      )}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pf-tour-title"
        className={`pf-glass-popover ${styles.card}`}
        style={{
          top: cardStyle.top,
          left: cardStyle.left,
          width: cardStyle.width,
        }}
      >
        <div className={styles.cardTop}>
          <div className={styles.progressWrap} aria-label={t(`第 ${stepIndex + 1} 步，共 ${STEPS.length} 步`, `Step ${stepIndex + 1} of ${STEPS.length}`)}>
            <span className={styles.stepPill}>
              {t(`新手引导 · ${stepIndex + 1}/${STEPS.length}`, `Guide · ${stepIndex + 1}/${STEPS.length}`)}
            </span>
            <div className={styles.dots} aria-hidden="true">
              {STEPS.map((item, idx) => (
                <span
                  key={item.id}
                  className={styles.dot}
                  data-state={idx === stepIndex ? "active" : idx < stepIndex ? "done" : "pending"}
                />
              ))}
            </div>
          </div>
          <button type="button" className={styles.skipBtn} onClick={finish}>
            {t("跳过引导", "Skip")}
          </button>
        </div>

        <div className={styles.cardBody}>
          <span className={styles.iconBox} aria-hidden="true">
            <Icon name={step.icon} size={18} />
          </span>
          <div className={styles.textWrap}>
            <h2 id="pf-tour-title">{t(step.titleZh, step.titleEn)}</h2>
            <p>{t(step.bodyZh, step.bodyEn)}</p>
          </div>
        </div>

        <div className={styles.cardFoot}>
          {!isFirst ? (
            <button type="button" className={`pf-btn pf-secondary ${styles.navBtn}`} onClick={() => setStepIndex(i => Math.max(0, i - 1))}>
              {t("上一步", "Back")}
            </button>
          ) : (
            <span className={styles.hint}>{t("仅首次访问自动展示", "Shown once on first visit")}</span>
          )}
          <button
            type="button"
            className={`pf-btn ${styles.primaryBtn}`}
            onClick={() => {
              if (isLast) finish();
              else setStepIndex(i => i + 1);
            }}
          >
            <span>{isLast ? t("开始使用", "Get started") : t("下一步", "Next")}</span>
            <Icon name={isLast ? "check" : "arrow"} size={14} />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

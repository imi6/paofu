"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/components/i18n";
import styles from "./bills.module.css";

export function BillsAutoRefresh({ signedIn, children }: { signedIn: boolean; children?: ReactNode }) {
  const router = useRouter();
  const { t } = useI18n();
  const [hadSession, setHadSession] = useState(signedIn);

  useEffect(() => {
    if (!signedIn) return;
    setHadSession(true);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [router, signedIn]);

  if (signedIn) return <div className={styles.wrapper}>{children}</div>;
  return (
    <section className={`${styles.wrapper} ${styles.guest}`}>
      <span className={styles.guestBadge} aria-hidden="true">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 3h14v18l-3-2-4 2-4-2-3 2zM9 8h6M9 12h4" />
        </svg>
      </span>
      <h1>{t("我的账单", "My Bills")}</h1>
      <p role="status">
        {hadSession
          ? t("登录已过期，请重新登录查看提现明细与结算额度。", "Your session has expired. Please sign in again.")
          : t("登录或注册后即可查看绑定号台的未结算额度、提交 T+0 提现申请并追踪打款状态。", "Sign in or register to view unsettled balances, submit T+0 withdrawals and track payouts.")}
      </p>
      <div className={styles.guestActions}>
        <Link className={styles.primary} href="/me?next=/bills">
          {hadSession ? t("重新登录 →", "Sign in again →") : t("会员登录查看账单 →", "Sign in to view bills →")}
        </Link>
        {!hadSession && (
          <Link className={styles.secondary} href="/me?register=1&next=/bills">
            {t("新用户注册", "New user registration")}
          </Link>
        )}
      </div>
    </section>
  );
}

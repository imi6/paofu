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
      <h1>{t("我的账单", "My Bills")}</h1>
      <p role="status">{hadSession
        ? t("登录已过期，请重新登录", "Your session has expired. Please sign in again.")
        : t("登录后可查看自己的核定用量、结算金额和付款回执。", "Sign in to see your verified usage, settlement amounts and payment receipts.")}</p>
      <Link className={styles.primary} href="/me?next=/bills">
        {hadSession ? t("重新登录", "Sign in again") : t("登录查看账单", "Sign in to view bills")}
      </Link>
    </section>
  );
}

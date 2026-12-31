"use client";

import Link from "next/link";
import { useI18n } from "@/components/i18n";
import { SiteIcon } from "@/components/icon-provider";
import styles from "./price-record-tabs.module.css";

export type PriceRecordTab = "changes" | "history" | "withdrawals";

export function PriceRecordTabs({ active }: { active: PriceRecordTab }) {
  const { t } = useI18n();
  const tabs: { key: PriceRecordTab; href: string; label: string; icon: "tab-changes" | "tab-prices" | "bill" }[] = [
    { key: "changes", href: "/updates/changes", label: t("调价动态", "Updates"), icon: "tab-changes" },
    { key: "history", href: "/updates/history", label: t("历史价格", "Historical prices"), icon: "tab-prices" },
    { key: "withdrawals", href: "/withdrawals", label: t("提现记录", "Withdrawal records"), icon: "bill" },
  ];
  return (
    <nav className={styles.tabs} aria-label={t("价格记录栏目", "Price records")}>
      {tabs.map(tab => (
        <Link key={tab.key} href={tab.href} aria-current={tab.key === active ? "page" : undefined}>
          <SiteIcon iconKey={tab.icon} size={15} />{tab.label}
        </Link>
      ))}
    </nav>
  );
}

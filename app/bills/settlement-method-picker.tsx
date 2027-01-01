"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { showFeedback } from "@/components/feedback-popup";
import { setSettlementMethodAction } from "./settlement-method-actions";
import styles from "./bills.module.css";

export function SettlementMethodPicker({ current, english }: {
  current: "instant" | "daily" | null;
  english: boolean;
}) {
  const t = (zh: string, en: string) => english ? en : zh;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState(current);

  function choose(method: "instant" | "daily") {
    if (pending || method === selected) return;
    startTransition(async () => {
      const result = await setSettlementMethodAction(method);
      if (!result.ok) {
        showFeedback({ tone: "error", message: t("结算方式保存失败，请刷新后重试。", "Could not save the settlement method. Refresh and try again.") });
        return;
      }
      setSelected(result.method);
      showFeedback({ tone: "success", message: t("结算方式已更新，7 天内有效。", "Settlement method updated — valid for 7 days.") });
      router.refresh();
    });
  }

  const options: Array<{ value: "instant" | "daily"; title: string; description: string }> = [
    {
      value: "instant",
      title: t("随结", "Instant settlement"),
      description: t("提交提现申请后按随结汇率立即结算，到账更快，适合想尽快拿到结算款的会员。", "Requests settle immediately at the instant rate after submission — faster payout."),
    },
    {
      value: "daily",
      title: t("日结", "Daily settlement"),
      description: t("每日统一结算一次，按日结汇率换算，适合不着急提现的会员。", "Settled once per day at the daily rate — for members who are not in a hurry."),
    },
  ];

  return (
    <div className={styles.settlementMethods} role="group" aria-label={t("结算方式", "Settlement method")}>
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          className={styles.settlementMethod}
          aria-pressed={selected === option.value}
          disabled={pending}
          onClick={() => choose(option.value)}
        >
          <strong>{option.title}{selected === option.value ? ` · ${t("当前", "Current")}` : ""}</strong>
          <span>{option.description}</span>
        </button>
      ))}
    </div>
  );
}

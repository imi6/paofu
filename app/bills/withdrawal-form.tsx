"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { showFeedback } from "@/components/feedback-popup";
import { requestWithdrawalAction } from "./withdrawal-actions";
import styles from "./bills.module.css";

export type WithdrawalPayoutOption = { value: string; label: string };

export function WithdrawalForm({ memberId, stationId, options, english }: {
  memberId: string;
  stationId: string;
  options: WithdrawalPayoutOption[];
  english: boolean;
}) {
  const t = (zh: string, en: string) => english ? en : zh;
  const router = useRouter();
  const [payoutMethod, setPayoutMethod] = useState("");
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setNotice(null);
    if (!payoutMethod || !options.some(option => option.value === payoutMethod)) {
      const text = t("请选择已绑定的收款方式。", "Choose one of your linked payout methods.");
      setNotice({ error: true, text });
      showFeedback({ tone: "error", message: text });
      return;
    }
    startTransition(async () => {
      try {
        const result = await requestWithdrawalAction(memberId, stationId, payoutMethod);
        if (!result.ok) {
          setNotice({ error: true, text: result.error });
          showFeedback({ tone: "error", message: result.error });
          if (result.sessionChanged) router.refresh();
          return;
        }
        setNotice({ error: false, text: result.message });
        showFeedback({ tone: "success", message: result.message });
        router.refresh();
      } catch {
        const text = t("提现申请失败，请稍后重试。", "The withdrawal request failed. Try again later.");
        setNotice({ error: true, text });
        showFeedback({ tone: "error", message: text });
      }
    });
  }

  return (
    <form className={styles.withdrawAction} onSubmit={submit}>
      <label className={styles.withdrawPayoutField}>
        <span>{t("提现到", "Pay out to")}</span>
        <select
          name="payoutMethod"
          value={payoutMethod}
          onChange={(event) => setPayoutMethod(event.target.value)}
          disabled={pending}
          required
          lang={english ? "en" : "zh-CN"}
        >
          <option value="">{t("请选择已绑定的收款方式", "Choose a linked payout method")}</option>
          {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      <button type="submit" className={styles.primary} disabled={pending} aria-busy={pending} lang={english ? "en" : "zh-CN"}>
        {pending ? t("提交中…", "Submitting…") : t("申请结算", "Apply to settle")}
      </button>
    </form>
  );
}

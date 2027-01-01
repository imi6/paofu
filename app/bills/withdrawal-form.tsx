"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { showFeedback } from "@/components/feedback-popup";
import { BinanceIcon, OkxIcon, WalletIcon } from "@/components/payout-guides";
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

  function methodIcon(method: string) {
    if (method === "binance") return <BinanceIcon size={34} />;
    if (method === "okx") return <OkxIcon size={34} />;
    if (method === "wallet") return <WalletIcon size={34} />;
    return (
      <span className={styles.payoutTileGlyph} aria-hidden="true">
        {method === "alipay" ? "支" : method === "wechat" ? "微" : "¥"}
      </span>
    );
  }

  return (
    <form className={styles.withdrawForm} onSubmit={submit}>
      <span className={styles.withdrawPayoutTitle}>{t("提现到", "Pay out to")}</span>
      <div className={styles.payoutOptions} role="radiogroup" aria-label={t("选择收款方式", "Choose payout method")}>
        {options.map(option => {
          const active = payoutMethod === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              className={styles.payoutOption}
              data-active={active ? "true" : "false"}
              disabled={pending}
              onClick={() => setPayoutMethod(option.value)}
            >
              {methodIcon(option.value)}
              <span className={styles.payoutOptionLabel}>{option.label}</span>
              {active && <span className={styles.payoutOptionCheck} aria-hidden="true">✓</span>}
            </button>
          );
        })}
      </div>
      {options.length === 0 && (
        <p className={styles.withdrawNotice}>{t("尚未绑定收款方式，请先在「我的」页面绑定。", "No payout method linked yet. Link one on the account page first.")}</p>
      )}
      <button type="submit" className={`${styles.primary} ${styles.withdrawSubmit}`} disabled={pending || options.length === 0} aria-busy={pending} lang={english ? "en" : "zh-CN"}>
        {pending ? t("提交中…", "Submitting…") : t("申请结算", "Apply to settle")}
      </button>
      {notice && <p className={styles.withdrawNotice} role="status" data-error={notice.error ? "true" : "false"}>{notice.text}</p>}
    </form>
  );
}

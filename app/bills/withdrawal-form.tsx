"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { requestWithdrawalAction } from "./withdrawal-actions";
import styles from "./bills.module.css";

export function WithdrawalForm({ memberId, stationId, english }: { memberId: string; stationId: string; english: boolean }) {
  const t = (zh: string, en: string) => english ? en : zh;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);

  function submit() {
    if (pending) return;
    setNotice(null);
    startTransition(async () => {
      try {
        const result = await requestWithdrawalAction(memberId, stationId);
        if (!result.ok) {
          setNotice({ error: true, text: result.error });
          if (result.sessionChanged) router.refresh();
          return;
        }
        setNotice({ error: false, text: result.message });
        router.refresh();
      } catch {
        setNotice({ error: true, text: t("提现申请失败，请稍后重试。", "The withdrawal request failed. Try again later.") });
      }
    });
  }

  return (
    <div className={styles.withdrawAction}>
      <button type="button" className={styles.primary} onClick={submit} disabled={pending} aria-busy={pending} lang={english ? "en" : "zh-CN"}>
        {pending ? t("提交中…", "Submitting…") : t("申请结算", "Apply to settle")}
      </button>
      {notice && <p role={notice.error ? "alert" : "status"} className={styles.withdrawNotice}>{notice.text}</p>}
    </div>
  );
}

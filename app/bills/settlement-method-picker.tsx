"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { showFeedback } from "@/components/feedback-popup";
import { setSettlementMethodAction } from "./settlement-method-actions";
import styles from "./bills.module.css";

type Method = "instant" | "daily";

function formatTime(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function SettlementMethodPicker({ current, expiresAt, instantRate, dailyRate, english }: {
  current: Method | null;
  expiresAt: string | null;
  instantRate: string;
  dailyRate: string;
  english: boolean;
}) {
  const t = (zh: string, en: string) => english ? en : zh;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState<Method | null>(current);
  const [confirming, setConfirming] = useState<Method | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const locked = selected !== null;

  useEffect(() => {
    if (current === null && dialogRef.current && !dialogRef.current.open) {
      dialogRef.current.showModal();
    }
  }, [current]);

  function openDialog() {
    setConfirming(null);
    if (dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
  }

  function closeDialog() {
    if (pending || !locked) return;
    dialogRef.current?.close();
    setConfirming(null);
  }

  function confirmChoice() {
    const method = confirming;
    if (!method || pending) return;
    startTransition(async () => {
      const result = await setSettlementMethodAction(method);
      if (!result.ok) {
        showFeedback({ tone: "error", message: result.error || t("结算方式保存失败，请刷新后重试。", "Could not save the settlement method. Refresh and try again.") });
        setConfirming(null);
        router.refresh();
        return;
      }
      setSelected(result.method);
      setConfirming(null);
      dialogRef.current?.close();
      showFeedback({ tone: "success", message: t("结算方式已保存，7 天内不可修改。", "Settlement method saved — locked for 7 days.") });
      router.refresh();
    });
  }

  const options: Array<{ value: Method; title: string; description: string; rate: string }> = [
    {
      value: "instant",
      title: t("随结", "Instant settlement"),
      description: t("提交提现申请后按随结汇率立即结算，到账更快，适合想尽快拿到结算款的会员。", "Requests settle immediately at the instant rate after submission — faster payout."),
      rate: instantRate,
    },
    {
      value: "daily",
      title: t("日结", "Daily settlement"),
      description: t("每日统一结算一次，按日结汇率换算，适合不着急提现的会员。", "Settled once per day at the daily rate — for members who are not in a hurry."),
      rate: dailyRate,
    },
  ];
  const confirmedOption = options.find(option => option.value === confirming);
  const expiryText = formatTime(expiresAt);
  const currentLabel = selected === "instant" ? t("随结", "Instant") : selected === "daily" ? t("日结", "Daily") : t("未选择", "Not set");

  return (
    <>
      <button
        type="button"
        className={`${styles.settlementTrigger} ${locked ? "" : styles.settlementTriggerWarn}`}
        onClick={openDialog}
      >
        {t("结算方式", "Settlement")}：{currentLabel}
      </button>
      <dialog
        ref={dialogRef}
        className={`pf-dialog ${styles.settlementDialog}`}
        onCancel={(event) => {
          // Without an active choice the member must pick one before continuing.
          if (!locked || pending) event.preventDefault();
        }}
        onClose={() => setConfirming(null)}
      >
        <div className={styles.settlementDialogSheet}>
          {confirmedOption ? (
            <>
              <h3>{t(`确认选择「${confirmedOption.title}」？`, `Confirm “${confirmedOption.title}”?`)}</h3>
              <p>{t("提交后 7 天内不能修改结算方式，到期后才能重新选择。", "Once submitted, the method cannot be changed for 7 days. You can choose again after it expires.")}</p>
              <div className={styles.settlementDialogActions}>
                <button type="button" className={styles.secondary} disabled={pending} onClick={() => setConfirming(null)}>
                  {t("返回", "Back")}
                </button>
                <button type="button" className={styles.primary} disabled={pending} onClick={confirmChoice}>
                  {pending ? t("保存中…", "Saving…") : t("确认选择", "Confirm")}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className={styles.settlementDialogHead}>
                <h3>{t("选择结算方式", "Choose settlement method")}</h3>
                {locked && (
                  <button type="button" className={styles.settlementClose} aria-label={t("关闭", "Close")} disabled={pending} onClick={closeDialog}>×</button>
                )}
              </div>
              {!locked && (
                <p className={styles.settlementPrompt}>{t("请先选择结算方式，选择后才能继续使用账单和提现功能。", "Choose a settlement method to continue using bills and withdrawals.")}</p>
              )}
              <div className={styles.settlementMethods} role="group" aria-label={t("结算方式", "Settlement method")}>
                {options.map(option => (
                  <button
                    key={option.value}
                    type="button"
                    className={styles.settlementMethod}
                    aria-pressed={selected === option.value}
                    disabled={pending || locked}
                    onClick={() => setConfirming(option.value)}
                  >
                    <strong>{option.title}{selected === option.value ? ` · ${t("当前", "Current")}` : ""}</strong>
                    <span>{option.description}</span>
                  </button>
                ))}
              </div>
              <ul className={styles.settlementNotes}>
                <li>{t(`随结：按随结汇率 ¥${instantRate} / USDT 结算，适合想尽快拿到结算款。`, `Instant: settled at ¥${instantRate} per USDT — faster payout.`)}</li>
                <li>{t(`日结：按日结汇率 ¥${dailyRate} / USDT 结算，每日统一结算一次。`, `Daily: settled at ¥${dailyRate} per USDT, once per day.`)}</li>
                <li>{t("号台单独设置了汇率的，无论选择随结还是日结，都按该号台专属汇率结算。", "A platform-specific rate always applies, whichever method you choose.")}</li>
                <li>{t("号台设置的结算周期（D+0 / T+1）优先于此处的随结 / 日结选择。", "A platform’s settlement cycle (D+0 / T+1) takes priority over the instant / daily choice here.")}</li>
              </ul>
              {locked && expiryText && (
                <p className={styles.settlementLocked}>
                  {t(`已选择${selected === "instant" ? "随结" : "日结"}，7 天内不可修改，${expiryText} 后可重新选择。`, `Selected ${selected === "instant" ? "instant" : "daily"} — locked for 7 days. You can choose again after ${expiryText}.`)}
                </p>
              )}
            </>
          )}
        </div>
      </dialog>
    </>
  );
}

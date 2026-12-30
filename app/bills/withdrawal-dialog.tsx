"use client";

import { useRef } from "react";
import { Icon } from "@/components/portal-icons";
import { WithdrawalForm, type WithdrawalPayoutOption } from "./withdrawal-form";
import styles from "./bills.module.css";

export function WithdrawalDialog({
  memberId,
  stationId,
  stationName,
  account,
  statusText,
  canSubmit,
  remainingToday,
  dailyLimit,
  options,
  english,
}: {
  memberId: string;
  stationId: string;
  stationName: string;
  account: string | null;
  statusText: string;
  canSubmit: boolean;
  remainingToday: number;
  dailyLimit: number;
  options: WithdrawalPayoutOption[];
  english: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const t = (zh: string, en: string) => english ? en : zh;
  const close = () => dialogRef.current?.close();
  const titleId = `withdraw-dialog-title-${stationId}`;

  return (
    <>
      <button
        type="button"
        className={styles.stationTabWithdraw}
        aria-haspopup="dialog"
        lang={english ? "en" : "zh-CN"}
        onClick={() => {
          if (dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
        }}
      >
        {t("提现", "Withdraw")}
      </button>
      <dialog
        ref={dialogRef}
        className={`pf-dialog ${styles.withdrawDialog}`}
        aria-labelledby={titleId}
        onClick={event => { if (event.target === event.currentTarget) close(); }}
      >
        <div className={styles.withdrawDialogSheet}>
          <button
            type="button"
            className="pf-iconbtn pf-close"
            aria-label={t("关闭提现弹窗", "Close withdrawal dialog")}
            onClick={close}
          >
            <Icon name="close" size={16} />
          </button>
          <header className={styles.withdrawDialogHead}>
            <h2 id={titleId}>{stationName}</h2>
            {account && <p>{account}</p>}
          </header>
          <div className={styles.withdrawPanel}>
            <div>
              <h3>{t("提现申请", "Withdrawal request")}</h3>
              <p>{statusText}</p>
              <p className={styles.withdrawQuota} lang={english ? "en" : "zh-CN"}>
                {t(`今日剩余提现次数：${remainingToday} / ${dailyLimit}`, `Withdrawal requests remaining today: ${remainingToday} / ${dailyLimit}`)}
              </p>
            </div>
            {canSubmit && (
              <WithdrawalForm memberId={memberId} stationId={stationId} options={options} english={english} />
            )}
          </div>
        </div>
      </dialog>
    </>
  );
}

"use client";

import { useRef } from "react";
import styles from "./bills.module.css";

export function WithdrawalRejectReason({ reason, english }: { reason: string; english: boolean }) {
  const t = (zh: string, en: string) => english ? en : zh;
  const dialogRef = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        className={styles.withdrawRejectIcon}
        aria-label={t("查看拒绝原因", "View rejection reason")}
        aria-haspopup="dialog"
        onClick={() => {
          if (dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
        }}
      >
        !
      </button>
      <dialog
        ref={dialogRef}
        className={`pf-dialog ${styles.rejectDialog}`}
        aria-label={t("拒绝原因", "Rejection reason")}
        onClick={event => { if (event.target === event.currentTarget) dialogRef.current?.close(); }}
      >
        <div className={styles.rejectDialogSheet}>
          <button
            type="button"
            className="pf-iconbtn pf-close"
            aria-label={t("关闭", "Close")}
            onClick={() => dialogRef.current?.close()}
          >
            ×
          </button>
          <h3>{t("拒绝原因", "Rejection reason")}</h3>
          <p><bdi>{reason}</bdi></p>
        </div>
      </dialog>
    </>
  );
}

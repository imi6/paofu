"use client";

import { unstable_rethrow } from "next/navigation";
import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { showFeedback } from "@/components/feedback-popup";
import admin from "../admin.module.css";
import { useAdminNavigate } from "../admin-action-form";
import local from "./member-seats-dialog.module.css";
import { saveSeatSettlementAction } from "./settlement-actions";

interface SeatSettlementDialogProps {
  memberId: string;
  stationId: string;
  stationName: string;
  seatCode: string;
  returnTo: string;
  settledUsd: string;
}

export function SeatSettlementDialog({
  memberId,
  stationId,
  stationName,
  seatCode,
  returnTo,
  settledUsd,
}: SeatSettlementDialogProps) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const hintId = useId();
  const { navigate } = useAdminNavigate();
  const [pending, startTransition] = useTransition();
  const [value, setValue] = useState(settledUsd);
  const [error, setError] = useState<string | null>(null);

  const genericError = t("保存已结算刀数失败，请稍后重试。", "Could not save the settled knife USD. Try again later.");

  function open() {
    setValue(settledUsd);
    setError(null);
    dialog.current?.showModal();
  }

  function close() {
    if (pending) return;
    dialog.current?.close();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);

    const data = new FormData();
    data.append("memberId", memberId);
    data.append("stationId", stationId);
    data.append("settledUsd", value);
    data.append("returnTo", returnTo);

    startTransition(async () => {
      try {
        const result = await saveSeatSettlementAction(data);
        const target = result?.redirectTo;
        if (!target) {
          const msg = result?.error || genericError;
          setError(msg);
          showFeedback({ tone: "error", message: msg });
          return;
        }
        const status = new URL(target, window.location.origin).searchParams.get("settlement");
        if (status === "invalid") {
          const msg = t("已结算刀数无效，请填写非负数字，最多保留 4 位小数。", "Enter a nonnegative settled knife USD amount with up to four decimal places.");
          setError(msg);
          showFeedback({ tone: "error", message: msg });
          return;
        }
        if (status === "failed") {
          setError(genericError);
          showFeedback({ tone: "error", message: genericError });
          return;
        }
        if (!navigate(target, false)) {
          setError(genericError);
          showFeedback({ tone: "error", message: genericError });
          return;
        }
        dialog.current?.close();
      } catch (caught) {
        unstable_rethrow(caught);
        setError(genericError);
        showFeedback({ tone: "error", message: genericError });
      }
    });
  }

  return (
    <>
      <div className={local.settledCell}>
        <span className={local.settledValue}>{settledUsd}</span>
        <button
          type="button"
          className={local.editButton}
          aria-label={t(`修改 ${stationName} 的已结算刀数`, `Edit settled knife USD for ${stationName}`)}
          aria-haspopup="dialog"
          onClick={open}
        >
          {t("修改", "Edit")}
        </button>
      </div>
      <dialog
        ref={dialog}
        className={`pf-dialog ${local.modal}`}
        aria-labelledby={titleId}
        aria-describedby={hintId}
        onCancel={(event) => { if (pending) event.preventDefault(); }}
        onClose={() => setError(null)}
        onClick={(event) => { if (event.target === dialog.current) close(); }}
      >
        <form className={local.modalContent} onSubmit={submit}>
          <div className={local.modalHeader}>
            <h3 id={titleId}>{t("设置已结算刀数", "Set settled knife USD")}</h3>
          </div>
          <p className={local.modalContext}>
            <bdi>{stationName}</bdi> · <code>{seatCode}</code>
          </p>
          <div className={local.modalField}>
            <label htmlFor={`${titleId}-settled`}>{t("已结算刀数", "Settled knife USD")}</label>
            <input
              id={`${titleId}-settled`}
              className={admin.input}
              name="settledUsd"
              inputMode="decimal"
              required
              maxLength={20}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              disabled={pending}
              aria-invalid={error ? true : undefined}
            />
          </div>
          <p id={hintId} className={local.modalHint}>
            {t("前台按「总供应刀数 − 已结算刀数」计算可申请结算刀数，请填写非负数字，最多保留 4 位小数。",
              "The member portal calculates available settlement as total supplied minus settled. Enter a nonnegative number with up to four decimal places.")}
          </p>
          {error && <p className={local.modalError} role="alert">{error}</p>}
          <div className={local.modalActions}>
            <button type="button" className={admin.buttonSecondary} onClick={close} disabled={pending}>
              {t("取消", "Cancel")}
            </button>
            <button type="submit" className={admin.button} disabled={pending} aria-busy={pending}>
              {pending ? t("保存中…", "Saving…") : t("保存", "Save")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

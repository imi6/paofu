"use client";

import { useId, useRef } from "react";
import type { AdminActionResult } from "./admin-action-form";
import { AdminActionForm } from "./admin-action-form";
import { ConfirmSubmitButton } from "./stations/confirm-submit-button";
import styles from "./admin.module.css";
import local from "./clear-history-dialog.module.css";

interface ClearHistoryDialogProps {
  triggerLabel: string;
  title: string;
  description: string;
  codeLabel: string;
  confirmLabel: string;
  cancelLabel: string;
  confirmMessage: string;
  action: (formData: FormData) => Promise<AdminActionResult>;
  inputId: string;
}

export function ClearHistoryDialog({
  triggerLabel,
  title,
  description,
  codeLabel,
  confirmLabel,
  cancelLabel,
  confirmMessage,
  action,
  inputId,
}: ClearHistoryDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  return (
    <>
      <button
        type="button"
        className={styles.buttonDanger}
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        {triggerLabel}
      </button>
      <dialog
        ref={dialog}
        className={`pf-dialog ${local.dialog}`}
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}
      >
        <div className={local.content}>
          <div className={local.header}>
            <h2 id={titleId}>{title}</h2>
          </div>
          <p id={descId} className={local.description}>{description}</p>
          <AdminActionForm action={action} scrollOnRedirect>
            <div className={styles.field}>
              <label htmlFor={inputId}>{codeLabel}</label>
              <input
                className={styles.input}
                id={inputId}
                name="code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                autoComplete="one-time-code"
                required
              />
            </div>
            <div className={local.actions}>
              <button type="button" className={styles.buttonSecondary} onClick={() => dialog.current?.close()}>
                {cancelLabel}
              </button>
              <ConfirmSubmitButton className={styles.buttonDanger} confirmMessage={confirmMessage}>
                {confirmLabel}
              </ConfirmSubmitButton>
            </div>
          </AdminActionForm>
        </div>
      </dialog>
    </>
  );
}

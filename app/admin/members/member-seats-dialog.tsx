"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import admin from "../admin.module.css";
import local from "./members.module.css";

interface MemberSeatsDialogProps {
  triggerLabel: string;
  triggerAriaLabel: string;
  dialogTitle: string;
  closeLabel: string;
  defaultOpen: boolean;
  status?: ReactNode;
  children: ReactNode;
}

export function MemberSeatsDialog({
  triggerLabel,
  triggerAriaLabel,
  dialogTitle,
  closeLabel,
  defaultOpen,
  status,
  children,
}: MemberSeatsDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (defaultOpen && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [defaultOpen]);

  return <>
    <button
      type="button"
      className={admin.smallButton}
      aria-label={triggerAriaLabel}
      aria-haspopup="dialog"
      onClick={() => dialog.current?.showModal()}
    >
      {triggerLabel}
    </button>
    <dialog
      ref={dialog}
      className={`pf-dialog ${local.dialog}`}
      aria-labelledby={titleId}
      onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}
    >
      <div className={local.dialogContent}>
        <div className={local.dialogHeader}>
          <h2 id={titleId}>{dialogTitle}</h2>
          <button type="button" className={admin.buttonSecondary} onClick={() => dialog.current?.close()}>
            {closeLabel}
          </button>
        </div>
        {status}
        {children}
      </div>
    </dialog>
  </>;
}

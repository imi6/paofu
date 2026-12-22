"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import admin from "../admin.module.css";
import local from "./inventory.module.css";

interface InventoryDialogProps {
  title: string;
  stationName: string;
  manageLabel: string;
  manageAriaLabel: string;
  closeLabel: string;
  defaultOpen: boolean;
  status?: ReactNode;
  children: ReactNode;
}

export function InventoryDialog({
  title,
  stationName,
  manageLabel,
  manageAriaLabel,
  closeLabel,
  defaultOpen,
  status,
  children,
}: InventoryDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (defaultOpen && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [defaultOpen]);

  return <>
    <button
      type="button"
      className={local.manage}
      aria-label={manageAriaLabel}
      aria-haspopup="dialog"
      title={stationName}
      onClick={() => dialog.current?.showModal()}
    >
      {manageLabel}
    </button>
    <dialog
      ref={dialog}
      className={`pf-dialog ${local.dialog}`}
      aria-labelledby={titleId}
      onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}
    >
      <div className={local.dialogContent}>
        <div className={local.dialogHeader}>
          <h2 id={titleId}>{title}</h2>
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

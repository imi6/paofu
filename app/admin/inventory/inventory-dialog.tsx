"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import admin from "../admin.module.css";
import local from "./inventory.module.css";

const DialogOpenContext = createContext(false);

export function useInventoryDialogOpen() {
  return useContext(DialogOpenContext);
}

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
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (defaultOpen && dialog.current && !dialog.current.open) {
      dialog.current.showModal();
      setOpen(true);
    }
  }, [defaultOpen]);

  const close = () => {
    dialog.current?.close();
    setOpen(false);
  };

  return <>
    <button
      type="button"
      className={local.manage}
      aria-label={manageAriaLabel}
      aria-haspopup="dialog"
      title={stationName}
      onClick={() => {
        dialog.current?.showModal();
        setOpen(true);
      }}
    >
      {manageLabel}
    </button>
    <dialog
      ref={dialog}
      className={`pf-dialog ${local.dialog}`}
      aria-labelledby={titleId}
      onClose={() => setOpen(false)}
      onClick={(event) => { if (event.target === dialog.current) close(); }}
    >
      <div className={local.dialogContent}>
        <div className={local.dialogHeader}>
          <h2 id={titleId}>{title}</h2>
          <button type="button" className={admin.buttonSecondary} onClick={close}>
            {closeLabel}
          </button>
        </div>
        <DialogOpenContext.Provider value={open}>
          {status}
          {children}
        </DialogOpenContext.Provider>
      </div>
    </dialog>
  </>;
}

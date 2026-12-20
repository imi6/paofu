"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { useAdminFormPending } from "../admin-action-form";
import styles from "../admin.module.css";

export function SettingsSubmitButton({
  children,
  pendingLabel,
  className,
}: {
  children: ReactNode;
  pendingLabel: string;
  className?: string;
}) {
  const { pending: formStatusPending } = useFormStatus();
  const actionPending = useAdminFormPending();
  const pending = formStatusPending || actionPending;
  return (
    <button
      className={className ?? styles.button}
      type="submit"
      disabled={pending}
      aria-busy={pending}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}

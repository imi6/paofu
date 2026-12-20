"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import styles from "../admin.module.css";

export function SettingsSubmitButton({ children, pendingLabel }: { children: ReactNode; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <button className={styles.button} type="submit" disabled={pending} aria-busy={pending}>
      {pending ? pendingLabel : children}
    </button>
  );
}

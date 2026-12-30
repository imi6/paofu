"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { showFeedback } from "@/components/feedback-popup";
import { useI18n } from "@/components/i18n";
import type { AdminActionResult } from "../admin-action-form";
import styles from "../admin.module.css";

export interface QuickStatusOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export function QuickStatusSelect({
  action,
  id,
  version,
  name,
  value,
  options,
  ariaLabel,
  toneClass,
}: {
  action: (formData: FormData) => Promise<AdminActionResult>;
  id: string;
  version: number;
  name: string;
  value: string;
  options: QuickStatusOption[];
  ariaLabel: string;
  toneClass: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [selected, setSelected] = useState(value);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    setSelected(value);
  }, [value]);

  function change(next: string) {
    if (pending || next === value) return;
    setSelected(next);
    const data = new FormData();
    data.set("id", id);
    data.set("version", String(version));
    data.set(name, next);
    startTransition(async () => {
      try {
        const result = await action(data);
        if (result?.error) {
          setSelected(value);
          showFeedback({ tone: "error", message: result.error });
          router.refresh();
          return;
        }
        if (result?.redirectTo) router.replace(result.redirectTo);
        else router.refresh();
      } catch {
        setSelected(value);
        showFeedback({
          tone: "error",
          message: t("状态更新失败，请稍后重试。", "Could not update the status. Try again later."),
        });
        router.refresh();
      }
    });
  }

  return (
    <select
      className={`${styles.statusSelect} ${toneClass}`}
      value={selected}
      disabled={pending}
      aria-label={ariaLabel}
      aria-busy={pending}
      onChange={(event) => change(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

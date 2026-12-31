"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n";
import { showFeedback } from "@/components/feedback-popup";
import { localizeMessage } from "@/lib/i18n";
import type { AdminActionResult } from "../admin-action-form";
import styles from "../admin.module.css";

interface StationOption {
  id: string;
  name: string;
  publicationStatus: string;
}

interface GuideBindSelectProps {
  id: string;
  version: number;
  stationId: string | null;
  stations: StationOption[];
  action: (formData: FormData) => Promise<AdminActionResult>;
}

export function GuideBindSelect({ id, version, stationId, stations, action }: GuideBindSelectProps) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [value, setValue] = useState(stationId ?? "");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    setValue(stationId ?? "");
  }, [stationId]);

  function handleChange(next: string) {
    const previous = value;
    setValue(next);
    startTransition(async () => {
      const payload = new FormData();
      payload.set("id", id);
      payload.set("version", String(version));
      payload.set("stationId", next);
      try {
        const result = await action(payload);
        if (result.error) {
          setValue(previous);
          showFeedback({ tone: "error", message: localizeMessage(result.error, locale) });
          return;
        }
        if (result.redirectTo) {
          router.replace(result.redirectTo);
        } else {
          router.refresh();
        }
        showFeedback({ tone: "success", message: t("绑定已保存。", "Binding saved.") });
      } catch {
        setValue(previous);
        showFeedback({ tone: "error", message: t("绑定保存失败，请刷新后重试。", "Could not save the binding. Refresh and try again.") });
      }
    });
  }

  return (
    <select
      className={styles.statusSelect}
      aria-label={t("绑定号台", "Bind platform")}
      value={value}
      disabled={pending}
      onChange={event => handleChange(event.target.value)}
    >
      <option value="">{t("不绑定", "Unbound")}</option>
      {stations.map(station => (
        <option key={station.id} value={station.id}>
          {station.name || station.id}{station.publicationStatus !== "published" ? t("（未上线）", " (unpublished)") : ""}
        </option>
      ))}
    </select>
  );
}

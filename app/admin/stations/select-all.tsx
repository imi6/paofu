"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n";
import styles from "../admin.module.css";

function selectableStations() {
  return [...document.querySelectorAll<HTMLInputElement>('input[name="ids"][form="bulk-form"]')];
}

function syncSelectAll(selectAllInput: HTMLInputElement) {
  const stations = selectableStations();
  const selectedCount = stations.filter((input) => input.checked).length;
  selectAllInput.checked = stations.length > 0 && selectedCount === stations.length;
  selectAllInput.indeterminate = selectedCount > 0 && selectedCount < stations.length;
  return selectedCount;
}

export function SelectAllStations({ className }: { className: string }) {
  const { t } = useI18n();
  useEffect(() => {
    const input = document.querySelector<HTMLInputElement>("[data-select-all-stations]");
    if (!input) return;

    const sync = () => syncSelectAll(input);
    document.addEventListener("change", sync);
    sync();
    return () => document.removeEventListener("change", sync);
  }, []);

  return (
    <label className={className}>
      <input
        data-select-all-stations
        aria-label={t("选择所有号台", "Select all platforms")}
        type="checkbox"
        onChange={(event) => {
          const checked = event.currentTarget.checked;
          selectableStations().forEach((input) => {
            input.checked = checked;
            input.dispatchEvent(new Event("change", { bubbles: true }));
          });
        }}
      />
      <span>{t("全选", "Select all")}</span>
    </label>
  );
}

export function SelectionTools() {
  const { t } = useI18n();
  const [selectedCount, setSelectedCount] = useState(0);

  useEffect(() => {
    const sync = () => setSelectedCount(selectableStations().filter((input) => input.checked).length);
    document.addEventListener("change", sync);
    sync();
    return () => document.removeEventListener("change", sync);
  }, []);

  function selectPublicationStatus(status: "draft" | "published" | null) {
    selectableStations().forEach((input) => {
      input.checked = status !== null && input.dataset.publicationStatus === status;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  return (
    <div className={styles.selectionTools}>
      <span className={styles.selectionCount} aria-live="polite">{t(`已选 ${selectedCount} 个`, `${selectedCount} selected`)}</span>
      <button type="button" onClick={() => selectPublicationStatus("draft")}>{t("选草稿", "Select drafts")}</button>
      <button type="button" onClick={() => selectPublicationStatus("published")}>{t("选已发布", "Select published")}</button>
      <button type="button" onClick={() => selectPublicationStatus(null)}>{t("清空", "Clear selection")}</button>
    </div>
  );
}

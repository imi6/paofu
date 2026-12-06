"use client";

import { useEffect, useState } from "react";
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
        aria-label="选择所有可批量操作的号台"
        type="checkbox"
        onChange={(event) => {
          const checked = event.currentTarget.checked;
          selectableStations().forEach((input) => {
            input.checked = checked;
            input.dispatchEvent(new Event("change", { bubbles: true }));
          });
        }}
      />
      <span>全选</span>
    </label>
  );
}

export function SelectionTools() {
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
      <span className={styles.selectionCount} aria-live="polite">已选 {selectedCount} 个</span>
      <button type="button" onClick={() => selectPublicationStatus("draft")}>选草稿</button>
      <button type="button" onClick={() => selectPublicationStatus("published")}>选已发布</button>
      <button type="button" onClick={() => selectPublicationStatus(null)}>清空</button>
    </div>
  );
}

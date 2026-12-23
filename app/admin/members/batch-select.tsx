"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n";
import styles from "../admin.module.css";

function selectableMembers() {
  return [...document.querySelectorAll<HTMLInputElement>('input[name="ids"][form="members-bulk-form"]')];
}

function syncSelectAll(selectAllInput: HTMLInputElement) {
  const members = selectableMembers();
  const selectedCount = members.filter((input) => input.checked).length;
  selectAllInput.checked = members.length > 0 && selectedCount === members.length;
  selectAllInput.indeterminate = selectedCount > 0 && selectedCount < members.length;
  return selectedCount;
}

export function SelectAllMembers({ className }: { className: string }) {
  const { t } = useI18n();
  useEffect(() => {
    const input = document.querySelector<HTMLInputElement>("[data-select-all-members]");
    if (!input) return;
    const sync = () => syncSelectAll(input);
    document.addEventListener("change", sync);
    sync();
    return () => document.removeEventListener("change", sync);
  }, []);

  return (
    <label className={className}>
      <input
        data-select-all-members
        aria-label={t("选择本页所有会员", "Select all members on this page")}
        type="checkbox"
        onChange={(event) => {
          const checked = event.currentTarget.checked;
          selectableMembers().forEach((input) => {
            input.checked = checked;
            input.dispatchEvent(new Event("change", { bubbles: true }));
          });
        }}
      />
      <span>{t("全选", "Select all")}</span>
    </label>
  );
}

export function MemberSelectionTools() {
  const { t } = useI18n();
  const [selectedCount, setSelectedCount] = useState(0);

  useEffect(() => {
    const sync = () => setSelectedCount(selectableMembers().filter((input) => input.checked).length);
    document.addEventListener("change", sync);
    sync();
    return () => document.removeEventListener("change", sync);
  }, []);

  return (
    <div className={styles.selectionTools}>
      <span className={styles.selectionCount} aria-live="polite">
        {t(`已选 ${selectedCount} 人`, `${selectedCount} selected`)}
      </span>
      <button
        type="button"
        onClick={() => {
          selectableMembers().forEach((input) => { input.checked = false; });
          document.dispatchEvent(new Event("change", { bubbles: true }));
        }}
      >
        {t("清空", "Clear selection")}
      </button>
    </div>
  );
}

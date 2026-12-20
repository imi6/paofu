"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { SelectDropdown } from "@/components/select-dropdown";
import { Icon } from "@/components/portal-icons";
import { useI18n } from "@/components/i18n";
import styles from "./bills.module.css";

interface FilterValues {
  date: string;
  month: string;
  station: string;
  status: string;
}

export function BillsRefreshButton({ date, month, station, status }: FilterValues) {
  const router = useRouter();
  const { t } = useI18n();
  const [isPending, startTransition] = useTransition();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(() => {
      router.refresh();
    });
  }

  return (
    <form method="get" action="/bills" onSubmit={onSubmit}>
      <input type="hidden" name="date" value={date} />
      <input type="hidden" name="month" value={month} />
      <input type="hidden" name="station" value={station} />
      <input type="hidden" name="status" value={status} />
      <button
        type="submit"
        className={`${styles.secondary} ${styles.actionBtn}`}
        disabled={isPending}
        aria-busy={isPending}
        data-spinning={isPending ? "true" : "false"}
      >
        <Icon name="refresh" size={14} />
        <span>{isPending ? t("刷新中…", "Refreshing…") : t("刷新", "Refresh")}</span>
      </button>
    </form>
  );
}

export function BillsDateExport({ exportAction }: { exportAction: () => Promise<string | null> }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [failed, setFailed] = useState(false);

  function download() {
    setFailed(false);
    start(async () => {
      try {
        const csv = await exportAction();
        if (csv === null) return router.refresh();
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        link.download = "bills.csv";
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 0);
      } catch {
        setFailed(true);
      }
    });
  }

  return <>
    <button type="button" className={styles.primary} disabled={busy} onClick={download}>
      {busy ? t("导出中…", "Exporting…") : t("导出 CSV", "Export CSV")}
    </button>
    {failed && <span role="alert">{t("暂时无法导出账单，请稍后重试。", "Could not export bills. Please try again later.")}</span>}
  </>;
}

interface FilterOption {
  value: string;
  label: string;
}

export function BillsFilterForm({
  month,
  station,
  status,
  date,
  yesterday,
  stationOptions,
  statusOptions,
}: FilterValues & {
  yesterday: string;
  stationOptions: FilterOption[];
  statusOptions: FilterOption[];
}) {
  const router = useRouter();
  const { locale, t } = useI18n();
  const [isPending, startTransition] = useTransition();
  const [draft, setDraft] = useState({ month, station, status, date });
  const pendingOnly = draft.status === "pending";

  function navigateWithParams(next: FilterValues) {
    setDraft(next);
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(next)) {
      if (value) params.set(key, value);
    }
    const qs = params.toString();
    const target = qs ? `/bills?${qs}` : "/bills";
    startTransition(() => {
      router.push(target, { scroll: false });
    });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    navigateWithParams(draft);
  }

  function onReset() {
    navigateWithParams({ month: "", station: "", status: "", date: "" });
  }

  const hasFilters = Boolean(month || station || status || date || Object.values(draft).some(Boolean));

  return (
    <form
      className={styles.filters}
      method="get"
      action="/bills"
      onSubmit={onSubmit}
      data-pending={isPending ? "true" : "false"}
    >
      <label>
        {t("具体日期", "Specific date")}
        <input type="date" lang={locale} name="date" value={draft.date} onChange={e => setDraft({ ...draft, date: e.target.value, month: "" })} />
      </label>
      <label>
        {t("账期覆盖月份", "Billing month")}
        <input type="month" lang={locale} name="month" value={draft.month} onChange={e => setDraft({ ...draft, month: e.target.value, date: "" })} />
      </label>
      <label>
        {t("号台", "Platform")}
        <SelectDropdown
          name="station"
          ariaLabel={t("号台", "Platform")}
          value={draft.station}
          onChange={station => setDraft({ ...draft, station })}
          compact
          options={stationOptions}
        />
      </label>
      <label>
        {t("状态", "Status")}
        <SelectDropdown
          name="status"
          ariaLabel={t("状态", "Status")}
          value={draft.status}
          onChange={status => setDraft({ ...draft, status })}
          compact
          options={statusOptions}
        />
      </label>
      <div className={styles.shortcuts}>
        <div className={styles.tools}>
          <button type="button" className={styles.secondary} disabled={isPending} aria-pressed={draft.date === yesterday}
            onClick={() => navigateWithParams({ ...draft, date: yesterday, month: "" })}>
            {t("昨日", "Yesterday")}
          </button>
          <button type="button" className={styles.secondary} disabled={isPending} aria-pressed={!draft.date && !draft.month}
            onClick={() => navigateWithParams({ ...draft, date: "", month: "" })}>
            {t("全部日期", "All dates")}
          </button>
          <button type="button" className={styles.secondary} disabled={isPending} aria-pressed={pendingOnly}
            onClick={() => navigateWithParams({ ...draft, status: pendingOnly ? "" : "pending" })}>
            {t("只看待核对", "Pending only")}
          </button>
        </div>
        <div className={styles.tools}>
          <button type="submit" className={styles.primary} disabled={isPending} aria-busy={isPending}>
            {isPending ? t("筛选中…", "Filtering…") : t("筛选", "Filter")}
          </button>
          <button type="button" className={styles.secondary} disabled={isPending || !hasFilters} onClick={onReset}>
            {t("重置", "Reset")}
          </button>
        </div>
      </div>
    </form>
  );
}

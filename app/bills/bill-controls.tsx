"use client";

import { useRouter } from "next/navigation";
import { useTransition, type FormEvent } from "react";
import { SelectDropdown } from "@/components/select-dropdown";
import { Icon } from "@/components/portal-icons";
import { useI18n } from "@/components/i18n";
import styles from "./bills.module.css";

export function BillsRefreshButton({
  month,
  station,
  status,
}: {
  month: string;
  station: string;
  status: string;
}) {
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

interface FilterOption {
  value: string;
  label: string;
}

export function BillsFilterForm({
  month,
  station,
  status,
  query,
  stationOptions,
  statusOptions,
}: {
  month: string;
  station: string;
  status: string;
  query: string;
  stationOptions: FilterOption[];
  statusOptions: FilterOption[];
}) {
  const router = useRouter();
  const { locale, t } = useI18n();
  const [isPending, startTransition] = useTransition();

  function navigateWithParams(nextMonth: string, nextStation: string, nextStatus: string) {
    const params = new URLSearchParams();
    if (nextMonth) params.set("month", nextMonth);
    if (nextStation) params.set("station", nextStation);
    if (nextStatus) params.set("status", nextStatus);
    const qs = params.toString();
    const target = qs ? `/bills?${qs}` : "/bills";
    startTransition(() => {
      router.push(target, { scroll: false });
    });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const nextMonth = String(data.get("month") ?? "").trim();
    const nextStation = String(data.get("station") ?? "").trim();
    const nextStatus = String(data.get("status") ?? "").trim();
    navigateWithParams(nextMonth, nextStation, nextStatus);
  }

  function onReset() {
    navigateWithParams("", "", "");
  }

  const hasFilters = Boolean(month || station || status);

  return (
    <form
      className={styles.filters}
      method="get"
      action="/bills"
      key={query}
      onSubmit={onSubmit}
      data-pending={isPending ? "true" : "false"}
    >
      <label>
        {t("账期覆盖月份", "Billing month")}
        <input type="month" lang={locale} name="month" defaultValue={month} />
      </label>
      <label>
        {t("号台", "Platform")}
        <SelectDropdown
          name="station"
          ariaLabel={t("号台", "Platform")}
          defaultValue={station}
          compact
          options={stationOptions}
        />
      </label>
      <label>
        {t("状态", "Status")}
        <SelectDropdown
          name="status"
          ariaLabel={t("状态", "Status")}
          defaultValue={status}
          compact
          options={statusOptions}
        />
      </label>
      <div className={styles.tools}>
        <button type="submit" className={styles.primary} disabled={isPending} aria-busy={isPending}>
          {isPending ? t("筛选中…", "Filtering…") : t("筛选", "Filter")}
        </button>
        <button
          type="button"
          className={styles.secondary}
          disabled={isPending || !hasFilters}
          onClick={onReset}
        >
          {t("重置", "Reset")}
        </button>
      </div>
    </form>
  );
}

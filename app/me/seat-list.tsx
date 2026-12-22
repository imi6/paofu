"use client";

import { useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n";
import { Icon } from "@/components/portal-icons";
import { SelectDropdown } from "@/components/select-dropdown";
import { StationMark } from "@/components/station-mark";
import { beijing } from "@/lib/catalog";
import { displayContent } from "@/lib/i18n";
import type { Assignment } from "@/lib/portal-types";
import { CopySeat, type SeatDisplayDetails } from "../claim/controls";
import css from "../claim/seats.module.css";

type Seat = Pick<Assignment, "id" | "stationId" | "stationName" | "claimedAt" | "code" | "credentials"> & {
  historical: boolean;
  details?: SeatDisplayDetails;
};

export function SeatList({ seats }: { seats: Seat[] }) {
  const { locale, t } = useI18n();
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState("all");
  const term = search.trim().toLowerCase();
  const matches = seats.filter(({ stationName, code }) => !term ||
    [stationName, displayContent(stationName, locale), code].some(value => value.toLowerCase().includes(term)));
  const current = scope === "history" ? [] : matches.filter(seat => !seat.historical);
  const history = scope === "current" ? [] : matches.filter(seat => seat.historical);

  function renderSeat(seat: Seat) {
    const claimedAt = beijing(seat.claimedAt, locale);
    return <article key={seat.id} className={seat.credentials ? `${css.row} ${css.accountRow}` : css.row}>
      <div className={seat.credentials ? css.accountHeader : undefined}>
        <div className={css.accountIdentity}>
          <h3>
            <StationMark stationId={seat.stationId} name={seat.stationName} size={22} />
            <span>{displayContent(seat.stationName, locale)}</span>
          </h3>
          <p>{t(`${claimedAt} 领取 · 北京时间`, `Claimed ${claimedAt} · Beijing time`)}</p>
        </div>
        {seat.credentials && <div className={css.accountActions}>
          {seat.details?.websiteUrl && <a className="pf-btn" href={seat.details.websiteUrl} target="_blank" rel="noopener noreferrer">
            <Icon name="upRight" size={16}/>{t("打开工作台", "Open platform")}
          </a>}
          <a className="pf-btn pf-secondary" href={seat.details?.billsHref ?? `/bills?station=${encodeURIComponent(seat.stationId)}`}><Icon name="bill" size={16}/>{t("查看账单", "View bills")}</a>
        </div>}
      </div>
      <CopySeat code={seat.code} credentials={seat.credentials} details={seat.details} stationId={seat.stationId} variant={seat.credentials ? "claimed" : "claim"}/>
    </article>;
  }

  if (!seats.length) {
    return <div className={css.seatEmpty}>
      <p>{t("还没有领取席位。先从大厅确认套餐要求，再前往自助领号。", "You haven't claimed a seat yet. Check the plan requirements under Platforms, then go to Claim a Seat.")}</p>
      <Link className="pf-btn" href="/claim"><Icon name="ticket"/>{t("自助领号", "Claim a Seat")}</Link>
    </div>;
  }

  return <>
    <div className={css.seatFilters}>
      <input
        type="search"
        value={search}
        onChange={event => setSearch(event.target.value)}
        aria-label={t("搜索号台名或席位编号", "Search by platform name or seat ID")}
        placeholder={t("搜索号台名或席位编号", "Search by platform name or seat ID")}
      />
      <SelectDropdown
        compact
        ariaLabel={t("范围", "Scope")}
        value={scope}
        onChange={setScope}
        options={[
          { value: "all", label: t("全部", "All") },
          { value: "current", label: t("当前", "Current") },
          { value: "history", label: t("历史", "History") },
        ]}
      />
    </div>
    {current.length > 0 && <div className={css.seatGrid}>
      {current.map(renderSeat)}
      {!term && scope !== "history" && <Link href="/claim" className={css.seatAddCard} aria-label={t("自助领号", "Claim a Seat")}>
        <Icon name="plus" size={30}/>
        <span>{t("自助领号", "Claim a Seat")}</span>
      </Link>}
    </div>}
    {history.length > 0 && <details className={css.history} open={scope === "history" || !!term}>
      <summary>{t(`历史账号 ${history.length}`, `Past accounts (${history.length})`)}</summary>
      <div className={css.seatGrid}>{history.map(renderSeat)}</div>
    </details>}
    {!current.length && !history.length && <p role="status">{t("没有找到匹配的席位。", "No matching seats.")}</p>}
  </>;
}

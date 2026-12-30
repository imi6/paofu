"use client";

import Link from "next/link";
import { useMemo, useSyncExternalStore } from "react";
import { useFollows } from "@/components/follows";
import { useMarket } from "@/components/portal-frame";
import { bindingTodos, resumedFollowCount } from "@/lib/account-todos";
import type { BindingView } from "@/lib/binding-types";
import { stationBindingProvider } from "@/lib/station-provider";
import { BOARD_KEY, parseBoardSnapshot } from "@/lib/visit-changes";
import styles from "./account-todos.module.css";

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  return () => window.removeEventListener("storage", notify);
}

function readBoard() {
  try { return localStorage.getItem(BOARD_KEY); } catch { return null; }
}

export function AccountTodos({ bindings, english }: { bindings: BindingView[]; english: boolean }) {
  const { market, failed } = useMarket();
  const { ids } = useFollows();
  const raw = useSyncExternalStore(subscribe, readBoard, () => null);
  const previous = useMemo(() => parseBoardSnapshot(raw), [raw]);
  const resumed = failed ? 0 : resumedFollowCount(previous, market.stations, ids);
  const { pending, retryable } = bindingTodos(bindings);
  if (!pending && !retryable.length && !resumed) return null;

  const retryStation = retryable.length === 1
    ? market.stations.find(s => s.id === retryable[0].stationId)
    : undefined;
  const retryProvider = retryStation ? stationBindingProvider(retryStation) : null;
  const retryTab = retryProvider && retryProvider !== "bykey" ? retryProvider : "apihub";
  const retryHref = retryable.length === 1
    ? `/unsettled?station=${encodeURIComponent(retryable[0].stationId)}&tab=${retryTab}#${retryTab}`
    : `/unsettled?tab=${retryTab}#${retryTab}`;
  return (
    <nav className={styles.todos} aria-label={english ? "Account tasks and alerts" : "个人待办与提醒"}>
      {(pending > 0 || retryable.length > 0) && <div className={styles.row}>
        <strong>{english ? "Account review" : "绑定审核"}</strong>
        {pending > 0 && <a href="/unsettled#apihub">{english ? "Pending" : "待审核"} · {pending}</a>}
        {retryable.length > 0 && <Link href={retryHref}>
          {english ? "Rejected · Resubmit" : "被拒可重提"} · {retryable.length}
        </Link>}
      </div>}
      {resumed > 0 && <div className={styles.row}>
        <strong>{english ? "Following" : "关注提醒"}</strong>
        <Link href="/updates?followed=1">
          {english ? "Followed platforms that resumed intake" : "关注号台恢复收量"} · {resumed} <span aria-hidden="true">→</span>
        </Link>
      </div>}
    </nav>
  );
}

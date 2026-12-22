"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n";
import type { AvailableSeat } from "../../../lib/portal-types";
import { listAvailableSeatsAction } from "./actions";
import { useInventoryDialogOpen } from "./inventory-dialog";
import admin from "../admin.module.css";
import local from "./inventory.module.css";

type LoadState =
  | { status: "idle"; seats: AvailableSeat[] }
  | { status: "loading"; seats: AvailableSeat[] }
  | { status: "ready"; seats: AvailableSeat[] }
  | { status: "error"; seats: AvailableSeat[] };

interface AvailableSeatsProps {
  stationId: string;
  available: number;
}

export function AvailableSeats({ stationId, available }: AvailableSeatsProps) {
  const open = useInventoryDialogOpen();
  const { t } = useI18n();
  const [state, setState] = useState<LoadState>({ status: "idle", seats: [] });
  const [revealed, setRevealed] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) {
      // Drop decrypted credentials from client memory once the dialog closes.
      setState({ status: "idle", seats: [] });
      setRevealed(new Set());
      return;
    }
    let cancelled = false;
    setRevealed(new Set());
    if (available === 0) {
      setState({ status: "ready", seats: [] });
      return;
    }
    setState({ status: "loading", seats: [] });
    listAvailableSeatsAction(stationId).then((result) => {
      if (cancelled) return;
      if ("seats" in result) setState({ status: "ready", seats: result.seats });
      else setState({ status: "error", seats: [] });
    }).catch(() => {
      if (!cancelled) setState({ status: "error", seats: [] });
    });
    return () => { cancelled = true; };
  }, [open, stationId, available]);

  function toggle(code: string) {
    setRevealed((current) => {
      const next = new Set(current);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  return (
    <section className={local.stockBlock} aria-label={t("剩余可领取账号", "Remaining claimable accounts")}>
      <div className={local.stockHeading}>
        <strong>{t("剩余可领取账号", "Remaining claimable accounts")}</strong>
        <span className={local.hint}>
          {t("仅管理员可见，密码默认隐藏，关闭弹窗后不再保留。", "Admin only. Passwords are hidden by default and cleared when the dialog closes.")}
        </span>
      </div>
      {state.status === "loading" && (
        <p className={`${admin.muted} ${local.stockNote}`} role="status">{t("正在加载余量账号…", "Loading available accounts…")}</p>
      )}
      {state.status === "error" && (
        <p className={admin.error} role="alert">{t("加载余量账号失败，请关闭弹窗后重试。", "Could not load available accounts. Close the dialog and try again.")}</p>
      )}
      {state.status === "ready" && state.seats.length === 0 && (
        <p className={`${admin.muted} ${local.stockNote}`}>{t("当前没有剩余可领取账号。", "No claimable accounts remaining.")}</p>
      )}
      {state.status === "ready" && state.seats.length > 0 && (
        <>
          <p className={`${admin.muted} ${local.stockNote}`}>
            {t(`共 ${state.seats.length} 个剩余账号（与余量一致）。`, `${state.seats.length} remaining ${state.seats.length === 1 ? "account" : "accounts"} (matches available stock).`)}
          </p>
          <div className={`${admin.tableWrap} ${local.stockTableWrap}`}>
            <table className={`${admin.table} ${local.stockTable}`} aria-label={t("剩余可领取账号列表", "Remaining claimable accounts")}>
              <thead>
                <tr>
                  <th>{t("账号", "Username")}</th>
                  <th>{t("密码", "Password")}</th>
                  <th>{t("席位编号", "Seat code")}</th>
                </tr>
              </thead>
              <tbody>
                {state.seats.map((seat) => {
                  const password = seat.password ?? "";
                  const visible = revealed.has(seat.code);
                  return (
                    <tr key={seat.code}>
                      <td>
                        {seat.username ? <code>{seat.username}</code> : <span className={local.stockMissing}>{t("仅编号，无账号密码", "Code only, no credentials")}</span>}
                      </td>
                      <td>
                        {password ? (
                          <div className={local.passwordCell}>
                            <code>{visible ? password : "••••••••"}</code>
                            <button
                              type="button"
                              className={local.revealButton}
                              aria-pressed={visible}
                              aria-label={visible ? t(`隐藏 ${seat.username ?? seat.code} 的密码`, `Hide password for ${seat.username ?? seat.code}`) : t(`显示 ${seat.username ?? seat.code} 的密码`, `Show password for ${seat.username ?? seat.code}`)}
                              onClick={() => toggle(seat.code)}
                            >
                              {visible ? t("隐藏", "Hide") : t("显示", "Show")}
                            </button>
                          </div>
                        ) : <span className={local.stockMissing}>—</span>}
                      </td>
                      <td><code>{seat.code}</code></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

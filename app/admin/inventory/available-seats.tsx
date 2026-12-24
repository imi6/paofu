"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n";
import { FeedbackNotice } from "@/components/feedback-popup";
import { localizeMessage } from "@/lib/i18n-messages";
import type { AvailableSeat } from "../../../lib/portal-types";
import { deleteAvailableSeatAction, listAvailableSeatsAction, updateAvailableSeatAction } from "./actions";
import { useInventoryDialogOpen } from "./inventory-dialog";
import admin from "../admin.module.css";
import local from "./inventory.module.css";

type LoadState =
  | { status: "idle"; seats: AvailableSeat[] }
  | { status: "loading"; seats: AvailableSeat[] }
  | { status: "ready"; seats: AvailableSeat[] }
  | { status: "error"; seats: AvailableSeat[] };

interface EditState {
  code: string;
  username: string;
  password: string;
  newCode: string;
}

interface AvailableSeatsProps {
  stationId: string;
  available: number;
}

export function AvailableSeats({ stationId, available }: AvailableSeatsProps) {
  const open = useInventoryDialogOpen();
  const router = useRouter();
  const { locale, t } = useI18n();
  const [state, setState] = useState<LoadState>({ status: "idle", seats: [] });
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<EditState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      // Drop decrypted credentials from client memory once the dialog closes.
      setState({ status: "idle", seats: [] });
      setRevealed(new Set());
      setEditing(null);
      setBusy(null);
      setActionError(null);
      return;
    }
    let cancelled = false;
    setRevealed(new Set());
    setEditing(null);
    setActionError(null);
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

  function displayError(message: string): string {
    if (message === "UNAUTHORIZED") return t("登录已失效，请重新登录后重试。", "Your session expired. Sign in and try again.");
    if (message === "INVALID") return t("请求无效，请刷新页面后重试。", "Invalid request. Refresh the page and try again.");
    if (message === "FAILED") return t("操作失败，请稍后重试。", "The operation failed. Try again later.");
    return localizeMessage(message, locale);
  }

  function startEdit(seat: AvailableSeat) {
    setActionError(null);
    setEditing({
      code: seat.code,
      username: seat.username ?? "",
      password: seat.password ?? "",
      newCode: seat.code,
    });
  }

  async function saveEdit() {
    if (!editing || busy) return;
    const seat = state.seats.find(item => item.code === editing.code);
    if (!seat) return;
    setBusy(editing.code);
    setActionError(null);
    const result = seat.username !== undefined
      ? await updateAvailableSeatAction({
        stationId, code: editing.code, username: editing.username, password: editing.password,
      })
      : await updateAvailableSeatAction({
        stationId, code: editing.code, newCode: editing.newCode,
      });
    setBusy(null);
    if ("error" in result) {
      setActionError(result.error);
      return;
    }
    setState({ status: "ready", seats: result.seats });
    setEditing(null);
    setRevealed(new Set());
    router.refresh();
  }

  async function removeSeat(seat: AvailableSeat) {
    if (busy) return;
    if (!window.confirm(t(
      `确认删除账号 ${seat.code}${seat.username ? `（账号 ${seat.username}）` : ""}？删除后不可恢复。`,
      `Delete seat ${seat.code}${seat.username ? ` (account ${seat.username})` : ""}? This cannot be undone.`,
    ))) return;
    setBusy(seat.code);
    setActionError(null);
    const result = await deleteAvailableSeatAction(stationId, seat.code);
    setBusy(null);
    if ("error" in result) {
      setActionError(result.error);
      return;
    }
    setState({ status: "ready", seats: result.seats });
    if (editing?.code === seat.code) setEditing(null);
    setRevealed(current => {
      const next = new Set(current);
      next.delete(seat.code);
      return next;
    });
    router.refresh();
  }

  return (
    <section className={local.stockBlock} aria-label={t("剩余可领取账号", "Remaining claimable accounts")}>
      <div className={local.stockHeading}>
        <strong>{t("剩余可领取账号", "Remaining claimable accounts")}</strong>
        <span className={local.hint}>
          {t("仅管理员可见，密码默认隐藏，关闭弹窗后不再保留。", "Admin only. Passwords are hidden by default and cleared when the dialog closes.")}
        </span>
      </div>
      {actionError && (
        <FeedbackNotice tone="error" message={displayError(actionError)} />
      )}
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
                  <th>{t("账号编号", "Seat code")}</th>
                  <th>{t("操作", "Actions")}</th>
                </tr>
              </thead>
              <tbody>
                {state.seats.map((seat) => {
                  const isEditing = editing?.code === seat.code;
                  const pending = busy === seat.code;
                  if (isEditing) {
                    return (
                      <tr key={seat.code} className={local.editRow}>
                        {seat.username !== undefined ? (
                          <>
                            <td>
                              <input
                                className={`${admin.input} ${local.editInput}`}
                                aria-label={t("账号", "Username")}
                                value={editing.username}
                                maxLength={128}
                                autoComplete="off"
                                spellCheck={false}
                                onChange={event => setEditing({ ...editing, username: event.target.value })}
                                onKeyDown={event => {
                                  if (event.key === "Enter") { event.preventDefault(); void saveEdit(); }
                                  if (event.key === "Escape") setEditing(null);
                                }}
                              />
                            </td>
                            <td>
                              <input
                                className={`${admin.input} ${local.editInput}`}
                                aria-label={t("密码", "Password")}
                                value={editing.password}
                                maxLength={256}
                                autoComplete="off"
                                spellCheck={false}
                                onChange={event => setEditing({ ...editing, password: event.target.value })}
                                onKeyDown={event => {
                                  if (event.key === "Enter") { event.preventDefault(); void saveEdit(); }
                                  if (event.key === "Escape") setEditing(null);
                                }}
                              />
                            </td>
                            <td><code>{seat.code}</code></td>
                          </>
                        ) : (
                          <>
                            <td colSpan={2}><span className={local.stockMissing}>{t("仅编号，无账号密码", "Code only, no credentials")}</span></td>
                            <td>
                              <input
                                className={`${admin.input} ${local.editInput}`}
                                aria-label={t("账号编号", "Seat code")}
                                value={editing.newCode}
                                maxLength={32}
                                autoComplete="off"
                                spellCheck={false}
                                onChange={event => setEditing({ ...editing, newCode: event.target.value })}
                                onKeyDown={event => {
                                  if (event.key === "Enter") { event.preventDefault(); void saveEdit(); }
                                  if (event.key === "Escape") setEditing(null);
                                }}
                              />
                            </td>
                          </>
                        )}
                        <td>
                          <div className={local.rowActions}>
                            <button type="button" className={local.revealButton} disabled={pending} onClick={() => void saveEdit()}>
                              {pending ? t("保存中…", "Saving…") : t("保存", "Save")}
                            </button>
                            <button type="button" className={local.revealButton} disabled={pending} onClick={() => setEditing(null)}>
                              {t("取消", "Cancel")}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }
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
                      <td>
                        <div className={local.rowActions}>
                          <button type="button" className={local.revealButton} disabled={pending || busy !== null} onClick={() => startEdit(seat)}>
                            {t("编辑", "Edit")}
                          </button>
                          <button type="button" className={`${local.revealButton} ${local.deleteButton}`} disabled={pending || busy !== null} onClick={() => void removeSeat(seat)}>
                            {pending ? t("删除中…", "Deleting…") : t("删除", "Delete")}
                          </button>
                        </div>
                      </td>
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

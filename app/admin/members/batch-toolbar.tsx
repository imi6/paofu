"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/i18n";
import { useAdminFormPending } from "../admin-action-form";
import styles from "../admin.module.css";
import { ConfirmSubmitButton } from "../stations/confirm-submit-button";
import local from "./batch-toolbar.module.css";

type BatchKind = "ban" | "unban" | "release" | "delete";

function selectableMembers() {
  return [...document.querySelectorAll<HTMLInputElement>('input[name="ids"][form="members-bulk-form"]')];
}

export function MemberBatchToolbar() {
  const { t } = useI18n();
  const [selectedCount, setSelectedCount] = useState(0);
  const [kind, setKind] = useState<BatchKind | null>(null);
  const pending = useAdminFormPending();
  const dialog = useRef<HTMLDialogElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const sync = () => setSelectedCount(selectableMembers().filter((input) => input.checked).length);
    document.addEventListener("change", sync);
    sync();
    return () => document.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (pending) dialog.current?.close();
  }, [pending]);

  useEffect(() => {
    if (!kind) return;
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    requestAnimationFrame(() => codeRef.current?.focus());
  }, [kind]);

  function open(next: BatchKind) {
    setKind(next);
  }

  function close() {
    dialog.current?.close();
  }

  const config = kind === "ban" ? {
    title: t("批量封禁", "Ban selected members"),
    description: t("封禁后所选会员在封禁期内无法登录。请输入管理员 6 位验证器动态码。", "Banned members cannot sign in while banned. Enter the admin 6-digit authenticator code."),
    confirmLabel: t("确认封禁", "Ban"),
    confirmMessage: t("确认批量封禁所选会员？封禁期间他们无法登录。", "Ban the selected members? They will not be able to sign in while banned."),
  } : kind === "unban" ? {
    title: t("批量解封", "Unban selected members"),
    description: t("解除所选会员当前的封禁状态。请输入管理员 6 位验证器动态码。", "Lift the current bans on the selected members. Enter the admin 6-digit authenticator code."),
    confirmLabel: t("确认解封", "Unban"),
    confirmMessage: t("确认解除所选会员的封禁？", "Lift the bans on the selected members?"),
  } : kind === "release" ? {
    title: t("批量释放席位", "Release claimed seats"),
    description: t("将所选会员已领席位退回原号台，其他会员可以重新领取。请输入管理员 6 位验证器动态码。", "Return the selected members' claimed seats to their original platforms so others can claim them. Enter the admin 6-digit authenticator code."),
    confirmLabel: t("确认释放", "Release"),
    confirmMessage: t("确认释放所选会员的全部已领席位？席位将退回原号台，其他会员可以重新领取。", "Release all claimed seats of the selected members? Seats return to their original platforms and can be claimed by others."),
  } : kind === "delete" ? {
    title: t("批量删除会员", "Delete selected members"),
    description: t("删除会永久清除所选会员的账号、资料及相关数据，并释放其已领席位，无法恢复。请输入管理员 6 位验证器动态码。", "Deleting permanently removes the selected members' accounts, profiles and related data, and releases their claimed seats. This cannot be undone. Enter the admin 6-digit authenticator code."),
    confirmLabel: t("确认删除", "Delete"),
    confirmMessage: t("确认永久删除所选会员？账号、资料及关联数据将被清除，且无法恢复。", "Permanently delete the selected members? Their accounts, profiles and related data will be removed and cannot be recovered."),
  } : null;

  return (
    <>
      <div className={styles.bulkCopy}>
        <span className={styles.bulkEyebrow}>{t("批量管理", "Bulk actions")}</span>
        <strong>{t("先勾选会员，再执行操作", "Select members before choosing an action")}</strong>
        <span>{t(
          "所有批量操作都必须输入管理员 6 位 2FA 动态码，点击对应功能后在弹窗中输入。封禁后会员无法登录；释放席位会将所选会员已领席位退回原号台；删除会员会永久清除其账号及相关数据并释放席位。",
          "Every bulk action requires the admin 6-digit 2FA code, entered in a dialog after choosing the action. Banned members cannot sign in; releasing seats returns claimed seats to their original platforms; deleting members permanently removes their accounts and related data and releases their seats.",
        )}</span>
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
      </div>
      <div className={styles.bulkActions}>
        <div className={styles.collectionActions}>
          <button type="button" className={styles.buttonDanger} disabled={selectedCount === 0} onClick={() => open("ban")}>
            {t("批量封禁", "Ban selected")}
          </button>
          <button type="button" className={styles.buttonSecondary} disabled={selectedCount === 0} onClick={() => open("unban")}>
            {t("批量解封", "Unban selected")}
          </button>
          <button type="button" className={styles.buttonSecondary} disabled={selectedCount === 0} onClick={() => open("release")}>
            {t("批量释放席位", "Release claimed seats")}
          </button>
          <button type="button" className={styles.buttonDanger} disabled={selectedCount === 0} onClick={() => open("delete")}>
            {t("批量删除", "Delete selected")}
          </button>
        </div>
      </div>
      <dialog
        ref={dialog}
        className={`pf-dialog ${local.dialog}`}
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClose={() => setKind(null)}
        onClick={(event) => { if (event.target === dialog.current) close(); }}
      >
        {kind && config && (
          <div className={local.content}>
            <div className={local.header}>
              <h2 id={titleId}>{config.title}</h2>
            </div>
            <p id={descId} className={local.description}>{config.description}</p>
            {kind === "ban" && (
              <div className={styles.field}>
                <label htmlFor="members-batch-days">{t("封禁时长", "Ban duration")}</label>
                <select id="members-batch-days" className={styles.select} name="days" defaultValue="30">
                  <option value="1">{t("1 天", "1 day")}</option>
                  <option value="7">{t("7 天", "7 days")}</option>
                  <option value="30">{t("30 天", "30 days")}</option>
                  <option value="365">{t("365 天", "365 days")}</option>
                </select>
              </div>
            )}
            <div className={styles.field}>
              <label htmlFor="members-batch-code">{t("6 位验证器动态码", "6-digit authenticator code")}</label>
              <input
                ref={codeRef}
                className={styles.input}
                id="members-batch-code"
                name="code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                autoComplete="one-time-code"
                required
              />
            </div>
            <div className={local.actions}>
              <button type="button" className={styles.buttonSecondary} onClick={close}>
                {t("取消", "Cancel")}
              </button>
              <ConfirmSubmitButton
                className={kind === "delete" || kind === "ban" ? styles.buttonDanger : styles.buttonSecondary}
                data-action-key={kind}
                confirmMessage={config.confirmMessage}
              >
                {config.confirmLabel}
              </ConfirmSubmitButton>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}

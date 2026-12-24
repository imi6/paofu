"use client";

import { useId, useState } from "react";
import { showFeedback } from "@/components/feedback-popup";
import { clearLegacyCredentialsAction, clearSnapshotsAction } from "./privacy-actions";
import css from "./account-privacy.module.css";

export function AccountPrivacy({ memberId, english }: { memberId: string; english: boolean }) {
  const id = useId();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const t = (zh: string, en: string) => english ? en : zh;
  const scope = t(
    "仅清除本站保存的数据。APIHub 站内绑定、账号和日志都会保留，外站授权不会撤销。",
    "Only data saved on this site is cleared. Your APIHub links, seats and logs stay intact. Access granted on other sites is not revoked.",
  );
  const options = [
    {
      key: "credentials",
      label: t("清除已保存密码", "Clear saved passwords"),
      detail: t("移除本站保存的量序账号，以及绑定 APIHub 时保存的账号密码。号台账号和绑定记录会保留，需要时可重新验证并保存密码。",
        "Remove the Liangxu login and the APIHub password saved when linking. Seats and link records stay intact; verify an account again to save its password."),
      done: t("已清除本站保存的密码。", "Saved passwords cleared from this site."),
      action: clearLegacyCredentialsAction,
    },
    {
      key: "snapshots",
      label: t("清除最近查询摘要", "Clear recent query summaries"),
      detail: t("移除最近的外站查询摘要，不影响账单。下次查询后会生成新的摘要。",
        "Remove recent summaries without changing your bills. Your next query will save a new summary."),
      done: t("已清除最近查询摘要。", "Recent query summaries cleared."),
      action: clearSnapshotsAction,
    },
  ];

  async function confirmClear(option: typeof options[number]) {
    const question = t(`确定要${option.label}吗？此操作无法撤销。`, `${option.label}? This cannot be undone.`);
    if (pending || !window.confirm(`${question}\n\n${option.detail}\n${scope}`)) return;
    setPending(true);
    setNotice(t("正在清除…", "Clearing…"));
    const failed = t("暂时无法确认清理结果，请刷新后重试。", "Could not confirm the result. Refresh and try again.");
    try {
      const result = await option.action(memberId);
      if (result.ok) {
        setNotice(option.done);
        showFeedback({ tone: "success", message: option.done });
      } else if (result.reason === "session") {
        const msg = t("登录状态已变化，请刷新并确认当前账号。", "Your session changed. Refresh and check which account is signed in.");
        setNotice(msg);
        showFeedback({ tone: "warning", message: msg });
      } else {
        setNotice(failed);
        showFeedback({ tone: "error", message: failed });
      }
    } catch {
      setNotice(failed);
      showFeedback({ tone: "error", message: failed });
    } finally {
      setPending(false);
    }
  }

  return <section className={css.panel} aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>{t("隐私与数据清理", "Privacy and data")}</h2>
    <p id={`${id}-scope`}>{scope}</p>
    {options.map(option => <div className={css.row} key={option.key}>
      <p id={`${id}-${option.key}`}>{option.detail}</p>
      <button type="button" className="pf-btn pf-secondary" disabled={pending}
        aria-describedby={`${id}-${option.key} ${id}-scope`} onClick={() => confirmClear(option)}>
        {option.label}
      </button>
    </div>)}
    <p role="status" aria-atomic="true">{notice}</p>
  </section>;
}

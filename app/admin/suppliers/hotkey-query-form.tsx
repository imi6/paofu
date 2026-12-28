"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { FeedbackNotice } from "@/components/feedback-popup";
import { localizeMessage } from "@/lib/i18n";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { useAdminActionRedirect } from "../admin-action-form";
import { queryHotkeyAction, type HotkeyAdminQueryResult } from "./hotkey-actions";
import { supplierUserPage } from "./pagination";
import styles from "../admin.module.css";
import local from "../apihub/apihub.module.css";

type SavedCredentials = { configured: boolean; usernameMasked: string; updatedAt?: string | null };
type HotkeyMember = {
  username: string; alias: string; accountCount: number; effectiveAccountCount: number;
  totalUsd: string; settledUsd: string; settleableUsd: string; disabled: boolean;
};
type HotkeyPrincipalSummary = {
  username: string; totalUsd: string; settledUsd: string; unsettledUsd: string;
  entryCount: number; members: HotkeyMember[]; fetchedAt: string;
};

export function HotkeyQuery({ initialCredentials, initialResult }: {
  initialCredentials?: SavedCredentials;
  initialResult?: HotkeyPrincipalSummary | null;
} = {}) {
  const { locale, t } = useI18n();
  const [state, setState] = useState<HotkeyAdminQueryResult | null>(null);
  const [saved, setSaved] = useState<SavedCredentials>(initialCredentials ?? { configured: false, usernameMasked: "" });
  const [latest, setLatest] = useState<HotkeyPrincipalSummary | null>(initialResult ?? null);
  const [memberPage, setMemberPage] = useState(1);
  const [feedback, setFeedback] = useState("");
  const [pending, startTransition] = useTransition();
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const navPending = useAdminActionRedirect(state && !state.ok ? state : null);
  const busy = pending || navPending;
  const error = state && !state.ok ? state.message : "";
  const summary = state?.ok ? (state.result ?? latest) : latest;
  const memberList = supplierUserPage(summary?.members ?? [], memberPage);

  function run(data: FormData, after: (result: HotkeyAdminQueryResult) => void) {
    setState(null);
    startTransition(async () => {
      try {
        const result = await queryHotkeyAction(data);
        after(result);
        setState(result);
      } catch {
        setState({ ok: false, message: "Hotkey 查询失败，请稍后重试。" });
      }
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const username = usernameRef.current?.value ?? "";
    const password = passwordRef.current?.value ?? "";
    setFeedback("");
    if ((!username && !password) && !saved.configured) {
      setState({ ok: false, message: "还没有保存 Hotkey 总供应商账号密码，请先填写并保存。" });
      return;
    }
    if (Boolean(username) !== Boolean(password)) {
      setState({ ok: false, message: "请同时填写 Hotkey 总供应商账号和密码，或使用已保存的账号。" });
      return;
    }
    const data = new FormData();
    data.set("action", "query");
    if (username && password) {
      data.set("username", username);
      data.set("password", password);
    }
    run(data, result => {
      if (passwordRef.current) passwordRef.current.value = "";
      if (result.ok && result.result) {
        setLatest(result.result);
        setMemberPage(1);
      }
      if (!result.ok && usernameRef.current) usernameRef.current.value = "";
    });
  }

  function saveCredentials() {
    if (busy) return;
    const data = new FormData();
    data.set("action", "save");
    data.set("username", usernameRef.current?.value ?? "");
    data.set("password", passwordRef.current?.value ?? "");
    setFeedback("");
    run(data, result => {
      if (result.ok && result.saved) {
        setSaved(result.saved);
        if (passwordRef.current) passwordRef.current.value = "";
        setFeedback("Hotkey 总供应商账号密码已加密保存，后台会定时查询。");
      }
    });
  }

  function clearCredentials() {
    if (busy || !saved.configured) return;
    const data = new FormData();
    data.set("action", "clear");
    setFeedback("");
    run(data, result => {
      if (result.ok && result.saved) {
        setSaved(result.saved);
        if (usernameRef.current) usernameRef.current.value = "";
        if (passwordRef.current) passwordRef.current.value = "";
        setFeedback("已删除保存的 Hotkey 总供应商账号密码。");
      }
    });
  }

  const timeFormat = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });

  return (
    <>
      <div className={local.layout}>
        <div className={local.formPane}>
          <p className={local.eyebrow}>HOTKEY · SUPPLIER USAGE</p>
          <h2 id="hotkey-query-title">{t("查询 Hotkey 总供应商账号", "Query a Hotkey supplier account")}</h2>
          <p className={styles.muted}>
            {t("读取 Hotkey 管理账号下的子账号列表、总跑量和结算汇总。", "Read the subaccounts, total usage and settlement summary under a Hotkey manager account.")}
          </p>
          <form id="hotkey-query" className={local.form} method="post" autoComplete="off"
            aria-labelledby="hotkey-query-title" onSubmit={submit}>
            <fieldset className={local.fields} disabled={busy}>
              <div className={styles.field}>
                <label htmlFor="hotkey-username">{t("Hotkey 总供应商账号", "Hotkey supplier username")}</label>
                <input ref={usernameRef} className={styles.input} id="hotkey-username" name="username" type="text"
                  maxLength={128} autoCapitalize="none" spellCheck={false} autoComplete="off"
                  placeholder={t("输入 Hotkey 管理账号", "Enter the Hotkey manager username")} />
              </div>
              <div className={styles.field}>
                <label htmlFor="hotkey-password">{t("Hotkey 总供应商密码", "Hotkey supplier password")}</label>
                <input ref={passwordRef} className={styles.input} id="hotkey-password" name="password" type="password"
                  maxLength={256} autoComplete="off" placeholder={t("输入 Hotkey 管理密码", "Enter the Hotkey manager password")} />
              </div>
            </fieldset>
            <p className={local.help}>
              {t("账号密码可加密保存到本站数据库，后台每 5 分钟自动查询并同步匹配的会员账号。", "Credentials can be saved encrypted and queried automatically every five minutes; matching member accounts are refreshed.")}
            </p>
            <div className={local.submitRow}>
              <button type="submit" className={`${styles.button} ${local.submit}`} disabled={busy}>
                {busy ? t("正在查询…", "Querying…") : t("查询 Hotkey 汇总", "Get Hotkey summary")}
              </button>
              <button type="button" className={styles.button} onClick={saveCredentials} disabled={busy}>
                {t("加密保存账号密码", "Save credentials encrypted")}
              </button>
              {saved.configured && (
                <button type="button" className={styles.button} onClick={clearCredentials} disabled={busy}>
                  {t("删除已保存账号", "Remove saved credentials")}
                </button>
              )}
              <span className={styles.muted}>{saved.configured
                ? t(`已保存账号：${saved.usernameMasked} · 留空可使用`, `Saved account: ${saved.usernameMasked} · leave fields empty to use it`)
                : t("账号密码可选择加密保存", "Credentials can be saved encrypted")}</span>
            </div>
            {feedback && (
              <FeedbackNotice
                tone={/失败|错误|请输入|填写|无效|未能/.test(feedback) ? "error" : "success"}
                message={localizeMessage(feedback, locale)}
              />
            )}
          </form>
        </div>

        <div className={local.result} data-state={busy ? "loading" : error ? "error" : summary ? "ready" : "idle"}
          aria-live="polite" aria-busy={busy}>
          {busy && (
            <div className={local.placeholder} role="status">
              <span className={local.pulse} aria-hidden="true" />
              <strong>{t("正在读取 Hotkey 数据…", "Reading Hotkey data…")}</strong>
            </div>
          )}
          {!busy && error && (
            <div className={local.failure} role="alert">
              <span className={local.failureMark} aria-hidden="true">!</span>
              <strong>{t("查询未完成", "Query not completed")}</strong>
              <p>{localizeMessage(error, locale)}</p>
            </div>
          )}
          {!busy && !error && summary && (
            <div className={local.summary}>
              <div className={local.summaryHead}>
                <span className={local.kicker}>{t("Hotkey 总跑量", "Hotkey total usage")}</span>
                <span className={local.entryBadge}>
                  {t(`${summary.members.length} 个子账号`, `${summary.members.length} ${summary.members.length === 1 ? "subaccount" : "subaccounts"}`)}
                </span>
              </div>
              <div className={local.amount}>{formatKnifeUsd(summary.totalUsd)}</div>
              <div className={local.meta}>
                <span>{t("已结算", "Settled")} <strong>{formatKnifeUsd(summary.settledUsd)}</strong></span>
                <span>{t("可结算", "Settleable")} <strong>{formatKnifeUsd(summary.unsettledUsd)}</strong></span>
              </div>
              {state?.ok && state.warning && <p className={local.warningNote} role="alert">{localizeMessage(state.warning, locale)}</p>}
              <div className={local.meta}>
                <span>{t("查询账号", "Account")} <strong>{summary.username}</strong></span>
                <span>
                  {t("查询时间（北京时间）", "Queried (Beijing time)")}{" "}
                  <time dateTime={summary.fetchedAt}>{timeFormat.format(new Date(summary.fetchedAt))}</time>
                </span>
              </div>
            </div>
          )}
          {!busy && !error && !summary && (
            <div className={local.placeholder}>
              <span className={local.placeholderMark} aria-hidden="true">$</span>
              <strong>{saved.configured ? t("等待查询", "Ready to query") : t("尚未保存账号", "No saved account")}</strong>
            </div>
          )}
        </div>
      </div>

      {summary && (
        <section className={local.supplierSection} aria-labelledby="hotkey-members-title">
          <div className={local.supplierHead}>
            <div>
              <h2 id="hotkey-members-title">{t("Hotkey 子账号列表", "Hotkey subaccounts")}</h2>
            </div>
            <span className={styles.countPill}>
              {t(`${summary.members.length} 个子账号`, `${summary.members.length} ${summary.members.length === 1 ? "subaccount" : "subaccounts"}`)}
            </span>
          </div>
          {summary.members.length ? (
            <div className={styles.tableWrap}>
              <table className={`${styles.table} ${local.supplierTable}`}>
                <thead>
                  <tr>
                    <th>{t("子账号", "Subaccount")}</th>
                    <th>{t("别名", "Alias")}</th>
                    <th>{t("账号数", "Accounts")}</th>
                    <th>{t("总跑量", "Total usage")}</th>
                    <th>{t("已结算", "Settled")}</th>
                    <th>{t("可结算", "Settleable")}</th>
                    <th>{t("状态", "Status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {memberList.items.map((member, index) => (
                    <tr key={`${member.username}-${memberList.page}-${index}`}>
                      <td><bdi>{member.username}</bdi></td>
                      <td><bdi>{member.alias || "—"}</bdi></td>
                      <td className={local.numberCell}>{member.accountCount} / {member.effectiveAccountCount}</td>
                      <td className={local.numberCell}>{formatKnifeUsd(member.totalUsd)}</td>
                      <td className={local.numberCell}>{formatKnifeUsd(member.settledUsd)}</td>
                      <td className={local.numberCell}>{formatKnifeUsd(member.settleableUsd)}</td>
                      <td>{member.disabled ? t("已停用", "Disabled") : t("正常", "Active")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={local.emptyNote}>{t("Hotkey 未返回子账号。", "Hotkey returned no subaccounts.")}</p>
          )}
          {memberList.pageCount > 1 && (
            <nav className={local.pagination} aria-label={t("Hotkey 子账号列表分页", "Hotkey subaccounts pagination")}>
              {memberList.page > 1 && (
                <button type="button" className={styles.smallButton} onClick={() => setMemberPage(memberList.page - 1)}>
                  {t("上一页", "Previous")}
                </button>
              )}
              <span>{t(`第 ${memberList.page} / ${memberList.pageCount} 页`, `Page ${memberList.page} / ${memberList.pageCount}`)}</span>
              {memberList.page < memberList.pageCount && (
                <button type="button" className={styles.smallButton} onClick={() => setMemberPage(memberList.page + 1)}>
                  {t("下一页", "Next")}
                </button>
              )}
            </nav>
          )}
        </section>
      )}
    </>
  );
}

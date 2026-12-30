"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { FeedbackNotice } from "@/components/feedback-popup";
import { localizeMessage } from "@/lib/i18n";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { useAdminActionRedirect } from "../admin-action-form";
import { queryGateway8088Action, type Gateway8088AdminQueryResult } from "./8088-actions";
import { supplierUserPage } from "./pagination";
import styles from "../admin.module.css";
import local from "../apihub/apihub.module.css";

type SavedCredentials = { configured: boolean; usernameMasked: string; updatedAt?: string | null };
type Gateway8088Member = {
  id: number; username: string; displayName: string; role: string; active: boolean;
  allowFastBrush: boolean; allowedProviders: string[]; canCreateUser: boolean;
  parentId: number | null; depth: number; accountCount: number; accountCountTotal: number;
  costUsd: string; costUsdTotal: string; descendantCount: number; createdAt: string;
};
type Gateway8088Overview = {
  todayCostCny: string; weekCostCny: string; totalCostBeforeCutover: string; totalCostFromCutover: string;
};
type Gateway8088Summary = {
  username: string; totalUsd: string; settledUsd: string; unsettledUsd: string;
  entryCount: number; memberCount: number; activeCount: number;
  members: Gateway8088Member[]; overview: Gateway8088Overview | null; fetchedAt: string;
};

export function Gateway8088Query({ initialCredentials, initialResult }: {
  initialCredentials?: SavedCredentials;
  initialResult?: Gateway8088Summary | null;
} = {}) {
  const { locale, t } = useI18n();
  const [state, setState] = useState<Gateway8088AdminQueryResult | null>(null);
  const [saved, setSaved] = useState<SavedCredentials>(initialCredentials ?? { configured: false, usernameMasked: "" });
  const [latest, setLatest] = useState<Gateway8088Summary | null>(initialResult ?? null);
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

  function run(data: FormData, after: (result: Gateway8088AdminQueryResult) => void) {
    setState(null);
    startTransition(async () => {
      try {
        const result = await queryGateway8088Action(data);
        after(result);
        setState(result);
      } catch {
        setState({ ok: false, message: "8088 查询失败，请稍后重试。" });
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
      setState({ ok: false, message: "还没有保存 8088 总供货商账号密码，请先填写并保存。" });
      return;
    }
    if (Boolean(username) !== Boolean(password)) {
      setState({ ok: false, message: "请同时填写 8088 总供货商账号和密码，或使用已保存的账号。" });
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
        setFeedback("8088 总供货商账号密码已加密保存，后台会定时查询。");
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
        setFeedback("已删除保存的 8088 总供货商账号密码。");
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
          <p className={local.eyebrow}>8088 · SUPPLIER USAGE</p>
          <h2 id="8088-query-title">{t("查询 8088 总供货商账号", "Query an 8088 supplier account")}</h2>
          <p className={styles.muted}>
            {t("读取 8088 平台（202.189.12.178:8088）的成员账号、跑量消耗和概览数据。", "Read member accounts, usage cost and overview data from the 8088 platform (202.189.12.178:8088).")}
          </p>
          <form id="8088-query" className={local.form} method="post" autoComplete="off"
            aria-labelledby="8088-query-title" onSubmit={submit}>
            <fieldset className={local.fields} disabled={busy}>
              <div className={styles.field}>
                <label htmlFor="8088-username">{t("8088 总供货商账号", "8088 supplier username")}</label>
                <input ref={usernameRef} className={styles.input} id="8088-username" name="username" type="text"
                  maxLength={128} autoCapitalize="none" spellCheck={false} autoComplete="off"
                  placeholder={t("输入 8088 管理账号", "Enter the 8088 admin username")} />
              </div>
              <div className={styles.field}>
                <label htmlFor="8088-password">{t("8088 总供货商密码", "8088 supplier password")}</label>
                <input ref={passwordRef} className={styles.input} id="8088-password" name="password" type="password"
                  maxLength={256} autoComplete="off" placeholder={t("输入 8088 管理密码", "Enter the 8088 admin password")} />
              </div>
            </fieldset>
            <p className={local.help}>
              {t("账号密码可加密保存到本站数据库，后台每 20 分钟自动查询并同步匹配的会员账号。", "Credentials can be saved encrypted and queried automatically every 20 minutes; matching member accounts are refreshed.")}
            </p>
            <div className={local.submitRow}>
              <button type="submit" className={`${styles.button} ${local.submit}`} disabled={busy}>
                {busy ? t("正在查询…", "Querying…") : t("查询 8088 汇总", "Get 8088 summary")}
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
              <strong>{t("正在读取 8088 数据…", "Reading 8088 data…")}</strong>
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
                <span className={local.kicker}>{t("8088 总消耗", "8088 total cost")}</span>
                <span className={local.entryBadge}>
                  {t(`${summary.memberCount} 个账号 · ${summary.activeCount} 个正常`, `${summary.memberCount} accounts · ${summary.activeCount} active`)}
                </span>
              </div>
              <div className={local.amount}>{formatKnifeUsd(summary.totalUsd)}</div>
              <div className={local.meta}>
                <span>{t("已结算", "Settled")} <strong>{formatKnifeUsd(summary.settledUsd)}</strong></span>
                <span>{t("未结算", "Unsettled")} <strong>{formatKnifeUsd(summary.unsettledUsd)}</strong></span>
              </div>
              {summary.overview && (
                <div className={local.meta}>
                  <span>{t("今日成本", "Today cost")} <strong>¥{summary.overview.todayCostCny}</strong></span>
                  <span>{t("近 7 天成本", "Last 7 days")} <strong>¥{summary.overview.weekCostCny}</strong></span>
                </div>
              )}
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
              <span className={local.placeholderMark} aria-hidden="true">¥</span>
              <strong>{saved.configured ? t("等待查询", "Ready to query") : t("尚未保存账号", "No saved account")}</strong>
            </div>
          )}
        </div>
      </div>

      {summary && (
        <section className={local.supplierSection} aria-labelledby="8088-members-title">
          <div className={local.supplierHead}>
            <div>
              <h2 id="8088-members-title">{t("8088 成员账号", "8088 member accounts")}</h2>
            </div>
            <span className={styles.countPill}>
              {t(`${summary.members.length} 个账号`, `${summary.members.length} ${summary.members.length === 1 ? "account" : "accounts"}`)}
            </span>
          </div>
          {summary.members.length ? (
            <div className={styles.tableWrap}>
              <table className={`${styles.table} ${local.supplierTable}`}>
                <thead>
                  <tr>
                    <th>{t("成员账号", "Account")}</th>
                    <th>{t("显示名", "Display name")}</th>
                    <th>{t("角色", "Role")}</th>
                    <th>{t("上级 ID", "Parent ID")}</th>
                    <th>{t("账号数", "Accounts")}</th>
                    <th>{t("自身消耗", "Own cost")}</th>
                    <th>{t("累计消耗", "Total cost")}</th>
                    <th>{t("状态", "Status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {memberList.items.map((member, index) => (
                    <tr key={`${member.id}-${memberList.page}-${index}`}>
                      <td><bdi>{member.username}</bdi></td>
                      <td><bdi>{member.displayName || "—"}</bdi></td>
                      <td>{member.role || "—"}</td>
                      <td>{member.parentId === null ? "—" : member.parentId}</td>
                      <td className={local.numberCell}>{member.accountCountTotal}</td>
                      <td className={local.numberCell}>{formatKnifeUsd(member.costUsd)}</td>
                      <td className={local.numberCell}>{formatKnifeUsd(member.costUsdTotal)}</td>
                      <td>{member.active ? t("正常", "Active") : t("已停用", "Disabled")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={local.emptyNote}>{t("8088 未返回成员账号。", "8088 returned no member accounts.")}</p>
          )}
          {memberList.pageCount > 1 && (
            <nav className={local.pagination} aria-label={t("8088 成员账号分页", "8088 member accounts pagination")}>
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

      {summary?.overview && (
        <section className={local.supplierSection} aria-labelledby="8088-overview-title">
          <div className={local.supplierHead}>
            <div>
              <h2 id="8088-overview-title">{t("8088 成本 / 提现参考", "8088 cost / withdrawal reference")}</h2>
            </div>
          </div>
          <div className={styles.tableWrap}>
            <table className={`${styles.table} ${local.supplierTable}`}>
              <thead>
                <tr>
                  <th>{t("今日成本（CNY）", "Today (CNY)")}</th>
                  <th>{t("近 7 天成本（CNY）", "Last 7 days (CNY)")}</th>
                  <th>{t("切换前累计（CNY）", "Before cutover (CNY)")}</th>
                  <th>{t("切换后累计（CNY）", "From cutover (CNY)")}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className={local.numberCell}>¥{summary.overview.todayCostCny}</td>
                  <td className={local.numberCell}>¥{summary.overview.weekCostCny}</td>
                  <td className={local.numberCell}>¥{summary.overview.totalCostBeforeCutover}</td>
                  <td className={local.numberCell}>¥{summary.overview.totalCostFromCutover}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

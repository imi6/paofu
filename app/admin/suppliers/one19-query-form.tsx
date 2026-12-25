"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { FeedbackNotice } from "@/components/feedback-popup";
import { localizeMessage } from "@/lib/i18n";
import { formatKnifeUsd } from "@/lib/knife-usd";
import type { One19KnifeSummary } from "@/lib/one19";
import { useAdminActionRedirect } from "../admin-action-form";
import { queryOne19Action, type One19AdminQueryResult } from "./one19-actions";
import { supplierUserPage } from "./pagination";
import styles from "../admin.module.css";
import local from "../apihub/apihub.module.css";

type SavedCredentials = { configured: boolean; usernameMasked: string; updatedAt?: string | null };

export function One19Query({ initialCredentials, initialResult }: {
  initialCredentials?: SavedCredentials;
  initialResult?: One19KnifeSummary | null;
} = {}) {
  const { locale, t } = useI18n();
  const [state, setState] = useState<One19AdminQueryResult | null>(null);
  const [saved, setSaved] = useState<SavedCredentials>(initialCredentials ?? { configured: false, usernameMasked: "" });
  const [latest, setLatest] = useState<One19KnifeSummary | null>(initialResult ?? null);
  const [childPage, setChildPage] = useState(1);
  const [feedback, setFeedback] = useState("");
  const [pending, startTransition] = useTransition();
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const navPending = useAdminActionRedirect(state && !state.ok ? state : null);
  const busy = pending || navPending;
  const error = state && !state.ok ? state.message : "";
  const summary = state?.ok ? (state.result ?? latest) : latest;
  const childList = supplierUserPage(summary?.children ?? [], childPage);

  function run(data: FormData, after: (result: One19AdminQueryResult) => void) {
    setState(null);
    startTransition(async () => {
      try {
        const result = await queryOne19Action(data);
        after(result);
        setState(result);
      } catch {
        setState({ ok: false, message: "119 查询失败，请稍后重试。" });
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
      setState({ ok: false, message: "还没有保存 119 平台账号密码，请先填写并保存。" });
      return;
    }
    if (Boolean(username) !== Boolean(password)) {
      setState({ ok: false, message: "请同时填写 119 平台账号和密码，或使用已保存的账号。" });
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
        setChildPage(1);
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
        setFeedback("119 平台账号密码已加密保存，后台会定时查询。");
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
        setFeedback("已删除保存的 119 平台账号密码。");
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
          <p className={local.eyebrow}>119 · SUPPLIER FINANCE</p>
          <h2 id="one19-query-title">{t("查询 119 平台账号", "Query a 119 platform account")}</h2>
          <p className={styles.muted}>
            {t("输入 119 平台供应商账号密码，读取「子账号财务概览」「号源日台账」和「子账号结算」，按子账号汇总未结算刀数。", "Enter a 119 platform supplier account to read sub-account finance overview, daily source ledger and sub-account settlements, then total unsettled knife USD by sub-account.")}
          </p>
          <form id="one19-knife-query" className={local.form} method="post" autoComplete="off"
            aria-labelledby="one19-query-title" onSubmit={submit}>
            <fieldset className={local.fields} disabled={busy}>
              <div className={styles.field}>
                <label htmlFor="one19-username">{t("119 平台账号", "119 platform username")}</label>
                <input ref={usernameRef} className={styles.input} id="one19-username" name="username" type="text"
                  maxLength={128} autoCapitalize="none" spellCheck={false} autoComplete="off"
                  placeholder={t("输入 119 平台登录账号", "Enter the 119 platform username")}
                  aria-describedby="one19-credentials-help" />
              </div>
              <div className={styles.field}>
                <label htmlFor="one19-password">{t("119 平台密码", "119 platform password")}</label>
                <input ref={passwordRef} className={styles.input} id="one19-password" name="password" type="password"
                  maxLength={256} autoComplete="off" placeholder={t("输入 119 平台登录密码", "Enter the 119 platform password")}
                  aria-describedby="one19-credentials-help" />
              </div>
            </fieldset>
            <p id="one19-credentials-help" className={local.help}>
              {t("账号密码可加密保存到本站数据库，后台每 5 分钟自动查询；手动查询结束后清空密码框，不写日志。", "Credentials can be saved encrypted in this site’s database and queried automatically every five minutes. Manual queries clear the password field and never log credentials.")}
            </p>
            <div className={local.submitRow}>
              <button type="submit" className={`${styles.button} ${local.submit}`} disabled={busy}>
                {busy ? t("正在查询…", "Querying…") : t("查询 119 未结算刀数", "Get 119 unsettled knife USD")}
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
              <strong>{t("正在读取 119 财务数据…", "Reading 119 finance data…")}</strong>
              <p>{t("正在登录 119 平台并核对子账号财务概览、号源日台账和子账号结算。", "Signing in to the 119 platform and reconciling sub-account overview, daily ledger and settlements.")}</p>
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
                <span className={local.kicker}>{t("119 未结算刀数", "119 unsettled knife USD")}</span>
                <span className={local.entryBadge}>
                  {t(`${summary.entryCount} 条号源日账`, `${summary.entryCount} ${summary.entryCount === 1 ? "ledger row" : "ledger rows"}`)}
                </span>
              </div>
              <div className={local.amount}>{formatKnifeUsd(summary.unsettledUsd)}</div>
              <p className={local.caption}>
                {t("来自 119「子账号财务概览」：模型账单合计 − 已结算（子账号结算中应付 − 未付）", "From 119 sub-account overview: total model bill USD minus settled (payable minus unpaid in sub-account settlements)")}
              </p>
              {state?.ok && state.warning && <p className={local.warningNote} role="alert">{localizeMessage(state.warning, locale)}</p>}
              <dl className={local.breakdown}>
                <div>
                  <dt>{t("模型账单合计", "Total model bill USD")}</dt>
                  <dd>{formatKnifeUsd(summary.totalUsd)}</dd>
                </div>
                <div>
                  <dt>{t("已结算", "Settled")}</dt>
                  <dd>{formatKnifeUsd(summary.settledUsd)}</dd>
                </div>
              </dl>
              {summary.entryCount === 0 && (
                <p className={local.emptyNote}>
                  {t("119 当前没有号源日账，未结算按 0 计算。", "119 returned no ledger rows, so unsettled is 0.")}
                </p>
              )}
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
              <p>{saved.configured
                ? t("可直接点击查询使用已保存账号，也可填写账号密码临时查询。", "Use the saved account directly, or enter credentials for a one-off query.")
                : t("填写左侧 119 平台账号密码并加密保存后，后台会定时查询。", "Save the 119 platform credentials on the left and the background worker will query them periodically.")}</p>
            </div>
          )}
        </div>
      </div>

      {summary && (
        <section className={local.supplierSection} aria-labelledby="one19-children-title">
          <div className={local.supplierHead}>
            <div>
              <h2 id="one19-children-title">{t("子账号财务概览", "Sub-account overview")}</h2>
              <p className={styles.muted}>
                {t("按 119 平台返回的子账号列表展示；金额均为 USD。", "Lists the sub-accounts returned by the 119 platform; all amounts are in USD.")}
              </p>
            </div>
            <span className={styles.countPill}>
              {t(`${summary.children.length} 个子账号`, `${summary.children.length} ${summary.children.length === 1 ? "sub-account" : "sub-accounts"}`)}
            </span>
          </div>
          {summary.children.length ? (
            <div className={styles.tableWrap}>
              <table className={`${styles.table} ${local.supplierTable}`}>
                <thead>
                  <tr>
                    <th>{t("子账号", "Sub-account")}</th>
                    <th>{t("模型账单 USD", "Model bill USD")}</th>
                    <th>{t("已计价应付 USD", "Priced payable USD")}</th>
                    <th>{t("待处理明细", "Pending items")}</th>
                    <th>{t("预付款余额 USD", "Prepaid balance USD")}</th>
                    <th>{t("已结算", "Settled")}</th>
                    <th>{t("未结算", "Unsettled")}</th>
                    <th>{t("账目条数", "Ledger rows")}</th>
                  </tr>
                </thead>
                <tbody>
                  {childList.items.map(child => (
                    <tr key={child.username.toLowerCase()}>
                      <td><bdi>{child.username}</bdi></td>
                      <td className={local.numberCell}>{formatKnifeUsd(child.modelBillUsd)}</td>
                      <td className={local.numberCell}>{child.pricedPayableUsd === null ? "—" : formatKnifeUsd(child.pricedPayableUsd)}</td>
                      <td className={local.numberCell}>{child.pendingCount}</td>
                      <td className={local.numberCell}>{formatKnifeUsd(child.prepaidUsd)}</td>
                      <td className={local.numberCell}>{formatKnifeUsd(child.settledUsd)}</td>
                      <td className={local.numberCell}>{formatKnifeUsd(child.unsettledUsd)}</td>
                      <td className={local.numberCell}>{child.entryCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={local.emptyNote}>{t("119 平台未返回子账号。", "The 119 platform returned no sub-accounts.")}</p>
          )}
          {childList.pageCount > 1 && (
            <nav className={local.pagination} aria-label={t("119 子账号列表分页", "119 sub-accounts pagination")}>
              {childList.page > 1 && (
                <button type="button" className={styles.smallButton} onClick={() => setChildPage(childList.page - 1)}>
                  {t("上一页", "Previous")}
                </button>
              )}
              <span>{t(`第 ${childList.page} / ${childList.pageCount} 页`, `Page ${childList.page} / ${childList.pageCount}`)}</span>
              {childList.page < childList.pageCount && (
                <button type="button" className={styles.smallButton} onClick={() => setChildPage(childList.page + 1)}>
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

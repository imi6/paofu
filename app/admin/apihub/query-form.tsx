"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { localizeMessage } from "@/lib/i18n";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { useAdminActionRedirect } from "../admin-action-form";
import { queryApiHubKnifeAction, type ApiHubQueryResult } from "./actions";
import styles from "../admin.module.css";
import local from "./apihub.module.css";

export function ApiHubQuery() {
  const { locale, t } = useI18n();
  const [state, setState] = useState<ApiHubQueryResult | null>(null);
  const [pending, startTransition] = useTransition();
  const passwordRef = useRef<HTMLInputElement>(null);
  const navPending = useAdminActionRedirect(state && !state.ok ? state : null);
  const busy = pending || navPending;
  const error = state && !state.ok ? state.message : "";
  const summary = state?.ok ? state.result : null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setState(null);
    startTransition(async () => {
      try {
        const result = await queryApiHubKnifeAction(data);
        if (result.ok && passwordRef.current) passwordRef.current.value = "";
        setState(result);
      } catch {
        setState({ ok: false, message: "APIHub 查询失败，请稍后重试。" });
      }
    });
  }

  const timeFormat = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });

  return (
    <div className={local.layout}>
      <div className={local.formPane}>
        <p className={local.eyebrow}>APIHUB · MY BILLS</p>
        <h2 id="apihub-query-title">{t("查询供应商账号", "Query a supplier account")}</h2>
        <p className={styles.muted}>
          {t("仅支持 APIHub 供应商账号。登录后读取「我的账单」，按官网同一口径显示未结算刀数。", "Supplier accounts only. Signs in to APIHub and reads “My bills” to show unsettled knife USD using the same calculation as the site.")}
        </p>
        <form id="apihub-knife-query" className={local.form} method="post" autoComplete="off"
          aria-labelledby="apihub-query-title" onSubmit={submit}>
          <fieldset className={local.fields} disabled={busy}>
            <div className={styles.field}>
              <label htmlFor="apihub-username">{t("APIHub 账号", "APIHub username")}</label>
              <input className={styles.input} id="apihub-username" name="username" type="text"
                required maxLength={128} autoCapitalize="none" spellCheck={false} autoComplete="off"
                placeholder={t("输入 APIHub 供应商账号", "Enter the APIHub supplier username")}
                aria-describedby="apihub-credentials-help" />
            </div>
            <div className={styles.field}>
              <label htmlFor="apihub-password">{t("APIHub 密码", "APIHub password")}</label>
              <input ref={passwordRef} className={styles.input} id="apihub-password" name="password" type="password"
                required maxLength={256} autoComplete="off" placeholder={t("输入 APIHub 登录密码", "Enter the APIHub password")}
                aria-describedby="apihub-credentials-help" />
            </div>
          </fieldset>
          <p id="apihub-credentials-help" className={local.help}>
            {t("账号密码仅用于本次查询，不保存、不写日志；查询完成后清空密码输入框。", "Credentials are used only for this query. They are not saved or logged; the password field is cleared after a successful query.")}
          </p>
          <div className={local.submitRow}>
            <button type="submit" className={`${styles.button} ${local.submit}`} disabled={busy}>
              {busy ? t("正在查询…", "Querying…") : t("查询未结算刀数", "Get unsettled knife USD")}
            </button>
            <span className={styles.muted}>{t("单次只读查询", "One read-only query")}</span>
          </div>
        </form>
      </div>

      <div className={local.result} data-state={busy ? "loading" : error ? "error" : summary ? "ready" : "idle"}
        aria-live="polite" aria-busy={busy}>
        {busy && (
          <div className={local.placeholder} role="status">
            <span className={local.pulse} aria-hidden="true" />
            <strong>{t("正在核对账目…", "Reading the ledger…")}</strong>
            <p>{t("正在登录 APIHub 并读取「我的账单」。", "Signing in to APIHub and reading “My bills”.")}</p>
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
              <span className={local.kicker}>{t("未结算刀数", "Unsettled knife USD")}</span>
              <span className={local.entryBadge}>
                {t(`${summary.entryCount} 笔账目`, `${summary.entryCount} ${summary.entryCount === 1 ? "entry" : "entries"}`)}
              </span>
            </div>
            <div className={local.amount}>{formatKnifeUsd(summary.unsettledUsd)}</div>
            <p className={local.caption}>
              {t("来自「我的账单」全部账目：总供应刀数 − 已结算刀数", "From all entries in “My bills”: total supplied knife USD minus settled knife USD")}
            </p>
            <dl className={local.breakdown}>
              <div>
                <dt>{t("总供应刀数", "Total supplied")}</dt>
                <dd>{formatKnifeUsd(summary.totalUsd)}</dd>
              </div>
              <div>
                <dt>{t("已结算刀数", "Settled")}</dt>
                <dd>{formatKnifeUsd(summary.settledUsd)}</dd>
              </div>
            </dl>
            {summary.entryCount === 0 && (
              <p className={local.emptyNote}>
                {t("APIHub 当前没有账目，未结算按 0 计算。", "APIHub returned no entries, so unsettled is 0.")}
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
            <strong>{t("等待查询", "Ready to query")}</strong>
            <p>{t("填写左侧 APIHub 账号密码，查看该供应商账号的未结算刀数。", "Enter the APIHub credentials on the left to view this supplier account’s unsettled knife USD.")}</p>
          </div>
        )}
      </div>
    </div>
  );
}

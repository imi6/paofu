"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { localizeMessage } from "@/lib/i18n";
import { formatKnifeUsd } from "@/lib/knife-usd";
import styles from "../admin.module.css";
import local from "./apihub.module.css";

type SavedCredentials = { configured: boolean; usernameMasked: string };
type ApiHubResult = {
  ok: boolean;
  message?: string;
  redirectTo?: string;
  result?: { username: string; totalUsd: string; settledUsd: string; unsettledUsd: string; entryCount: number; fetchedAt: string };
  saved?: SavedCredentials;
};

export function ApiHubQuery({ endpoint, initialCredentials }: { endpoint: string; initialCredentials: SavedCredentials }) {
  const { locale, t } = useI18n();
  const [state, setState] = useState<ApiHubResult | null>(null);
  const [pending, startTransition] = useTransition();
  const [saved, setSaved] = useState(initialCredentials);
  const [feedback, setFeedback] = useState("");
  const passwordRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const busy = pending;
  const error = state && !state.ok ? state.message ?? "" : "";
  const summary = state?.ok ? state.result : null;

  function request(body: Record<string, unknown>, after?: (result: ApiHubResult) => void) {
    startTransition(async () => {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(body),
        });
        const result = await response.json() as ApiHubResult;
        if (result.redirectTo) {
          window.location.assign(result.redirectTo);
          return;
        }
        setState(result);
        after?.(result);
      } catch {
        setState({ ok: false, message: "APIHub 查询失败，请稍后重试。" });
        if (body.action === "query" && passwordRef.current) passwordRef.current.value = "";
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
      setState({ ok: false, message: "还没有保存 APIHub 账号密码，请先填写并保存。" });
      return;
    }
    if (Boolean(username) !== Boolean(password)) {
      setState({ ok: false, message: "请同时填写 APIHub 账号和密码，或使用已保存的账号。" });
      return;
    }
    setState(null);
    request(username && password
      ? { action: "query", username, password }
      : { action: "query", useSaved: true }, result => {
      if (passwordRef.current) passwordRef.current.value = "";
      if (!result.ok && usernameRef.current) usernameRef.current.value = "";
    });
  }

  function saveCredentials() {
    if (busy) return;
    const username = usernameRef.current?.value ?? "";
    const password = passwordRef.current?.value ?? "";
    setFeedback("");
    setState(null);
    request({ action: "save", username, password }, result => {
      if (result.ok && result.saved) {
        setSaved(result.saved);
        if (passwordRef.current) passwordRef.current.value = "";
        setFeedback("APIHub 账号密码已加密保存，之后可以留空直接查询。");
      }
    });
  }

  function clearCredentials() {
    if (busy || !saved.configured) return;
    setFeedback("");
    setState(null);
    request({ action: "clear" }, result => {
      if (result.ok && result.saved) {
        setSaved(result.saved);
        if (usernameRef.current) usernameRef.current.value = "";
        if (passwordRef.current) passwordRef.current.value = "";
        setFeedback("已删除保存的 APIHub 账号密码。");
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
        <p className={local.eyebrow}>APIHUB · DOWNSTREAM BILLS</p>
        <h2 id="apihub-query-title">{t("查询供应商账号", "Query a supplier account")}</h2>
        <p className={styles.muted}>
          {t("仅支持 APIHub 供应商账号。登录后读取「对下结账（给子供应商）」的下游账单，按官网同一口径显示未结算刀数。", "Supplier accounts only. Signs in to APIHub and reads downstream bills from “Settle downstream (to sub-suppliers)” to show unsettled knife USD using the same calculation as the site.")}
        </p>
        <form id="apihub-knife-query" className={local.form} method="post" autoComplete="off"
          aria-labelledby="apihub-query-title" onSubmit={submit}>
          <fieldset className={local.fields} disabled={busy}>
            <div className={styles.field}>
              <label htmlFor="apihub-username">{t("APIHub 账号", "APIHub username")}</label>
              <input ref={usernameRef} className={styles.input} id="apihub-username" name="username" type="text"
                maxLength={128} autoCapitalize="none" spellCheck={false} autoComplete="off"
                placeholder={t("输入 APIHub 供应商账号", "Enter the APIHub supplier username")}
                aria-describedby="apihub-credentials-help" />
            </div>
            <div className={styles.field}>
              <label htmlFor="apihub-password">{t("APIHub 密码", "APIHub password")}</label>
              <input ref={passwordRef} className={styles.input} id="apihub-password" name="password" type="password"
                maxLength={256} autoComplete="off" placeholder={t("输入 APIHub 登录密码", "Enter the APIHub password")}
                aria-describedby="apihub-credentials-help" />
            </div>
          </fieldset>
          <p id="apihub-credentials-help" className={local.help}>
            {t("默认不保存账号密码。点击“加密保存账号密码”后会存入本站数据库；查询结束后清空密码输入框。", "Credentials are not saved by default. Select “Save credentials encrypted” to store them in this site’s database. The password field is cleared after each query.")}
          </p>
          <div className={local.submitRow}>
            <button type="submit" className={`${styles.button} ${local.submit}`} disabled={busy}>
              {busy ? t("正在查询…", "Querying…") : t("查询未结算刀数", "Get unsettled knife USD")}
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
          {feedback && <p className={local.help} role="status">{localizeMessage(feedback, locale)}</p>}
        </form>
      </div>

      <div className={local.result} data-state={busy ? "loading" : error ? "error" : summary ? "ready" : "idle"}
        aria-live="polite" aria-busy={busy}>
        {busy && (
          <div className={local.placeholder} role="status">
            <span className={local.pulse} aria-hidden="true" />
            <strong>{t("正在核对账目…", "Reading the ledger…")}</strong>
            <p>{t("正在登录 APIHub 并读取「对下结账（给子供应商）」。", "Signing in to APIHub and reading “Settle downstream (to sub-suppliers)”.")}</p>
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
              {t("来自「对下结账（给子供应商）」全部下游账单：总供应刀数 − 已结算刀数", "From all downstream bills in “Settle downstream (to sub-suppliers)”: total supplied knife USD minus settled knife USD")}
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

"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { localizeMessage } from "@/lib/i18n";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { useAdminActionRedirect } from "../admin-action-form";
import { queryOne19Action, type One19AdminQueryResult } from "./one19-actions";
import styles from "../admin.module.css";
import local from "../apihub/apihub.module.css";

export function One19Query() {
  const { locale, t } = useI18n();
  const [state, setState] = useState<One19AdminQueryResult | null>(null);
  const [pending, startTransition] = useTransition();
  const passwordRef = useRef<HTMLInputElement>(null);
  const navPending = useAdminActionRedirect(state && !state.ok ? state : null);
  const busy = pending || navPending;
  const error = state && !state.ok ? state.message : "";
  const summary = state?.ok ? state.result : null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setState(null);
    startTransition(async () => {
      try {
        const result = await queryOne19Action(data);
        if (result.ok && passwordRef.current) passwordRef.current.value = "";
        setState(result);
      } catch {
        setState({ ok: false, message: "119 查询失败，请稍后重试。" });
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
                <input className={styles.input} id="one19-username" name="username" type="text"
                  required maxLength={128} autoCapitalize="none" spellCheck={false} autoComplete="off"
                  placeholder={t("输入 119 平台登录账号", "Enter the 119 platform username")}
                  aria-describedby="one19-credentials-help" />
              </div>
              <div className={styles.field}>
                <label htmlFor="one19-password">{t("119 平台密码", "119 platform password")}</label>
                <input ref={passwordRef} className={styles.input} id="one19-password" name="password" type="password"
                  required maxLength={256} autoComplete="off" placeholder={t("输入 119 平台登录密码", "Enter the 119 platform password")}
                  aria-describedby="one19-credentials-help" />
              </div>
            </fieldset>
            <p id="one19-credentials-help" className={local.help}>
              {t("账号密码只用于本次查询，不保存、不写日志；查询成功后清空密码框。", "Credentials are used only for this lookup. They are not saved or logged, and the password field is cleared after success.")}
            </p>
            <div className={local.submitRow}>
              <button type="submit" className={`${styles.button} ${local.submit}`} disabled={busy}>
                {busy ? t("正在查询…", "Querying…") : t("查询 119 未结算刀数", "Get 119 unsettled knife USD")}
              </button>
              <span className={styles.muted}>{t("查询 119 平台子账号财务数据", "Reads 119 platform sub-account finance data")}</span>
            </div>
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
              <strong>{t("等待查询", "Ready to query")}</strong>
              <p>{t("填写左侧 119 平台账号密码，查看各子账号的模型账单与未结算刀数。", "Enter the 119 platform credentials on the left to view each sub-account’s model bill and unsettled knife USD.")}</p>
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
                  {summary.children.map(child => (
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
        </section>
      )}
    </>
  );
}

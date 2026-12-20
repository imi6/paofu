"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { localizeMessage } from "@/lib/i18n";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { useAdminActionRedirect } from "../admin-action-form";
import { queryBykeyAction, type BykeyQueryResult } from "./actions";
import styles from "../admin.module.css";
import local from "../apihub/apihub.module.css";

export function BykeyQuery({ configured }: { configured: boolean }) {
  const { locale, t } = useI18n();
  const [state, setState] = useState<BykeyQueryResult | null>(null);
  const [pending, startTransition] = useTransition();
  const passwordRef = useRef<HTMLInputElement>(null);
  const navPending = useAdminActionRedirect(state && !state.ok ? state : null);
  const busy = pending || navPending;
  const error = state && !state.ok ? state.message : "";
  const summary = state?.ok ? state.result : null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !configured) return;
    const data = new FormData(event.currentTarget);
    setState(null);
    startTransition(async () => {
      try {
        const result = await queryBykeyAction(data);
        if (result.ok && passwordRef.current) passwordRef.current.value = "";
        setState(result);
      } catch {
        setState({ ok: false, message: "量序查询失败，请稍后重试。" });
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
        <p className={local.eyebrow}>LIANGXU · CLOUDFLARE TASK S3</p>
        <h2 id="bykey-query-title">{t("查询量序账号", "Query a Liangxu account")}</h2>
        <p className={styles.muted}>
          {t("先用 YesCaptcha 通过 Cloudflare 5 秒盾，再用同一代理读取量序「我的账单」中的未结算刀数。", "Solve the Cloudflare 5-second challenge with YesCaptcha first, then use the same proxy to read unsettled knife USD from Liangxu “My bills”.")}
        </p>
        <form id="bykey-knife-query" className={local.form} method="post" autoComplete="off"
          aria-labelledby="bykey-query-title" onSubmit={submit}>
          <fieldset className={local.fields} disabled={busy || !configured}>
            <div className={styles.field}>
              <label htmlFor="bykey-username">{t("量序账号", "Liangxu username")}</label>
              <input className={styles.input} id="bykey-username" name="username" type="text"
                required maxLength={128} autoCapitalize="none" spellCheck={false} autoComplete="off"
                placeholder={t("输入量序登录账号", "Enter the Liangxu username")}
                aria-describedby="bykey-credentials-help" />
            </div>
            <div className={styles.field}>
              <label htmlFor="bykey-password">{t("量序密码", "Liangxu password")}</label>
              <input ref={passwordRef} className={styles.input} id="bykey-password" name="password" type="password"
                required maxLength={256} autoComplete="off" placeholder={t("输入量序登录密码", "Enter the Liangxu password")}
                aria-describedby="bykey-credentials-help" />
            </div>
          </fieldset>
          <p id="bykey-credentials-help" className={local.help}>
            {t("过盾成功后才向量序提交账号密码；账号密码只用于本次查询，不保存、不写日志，成功后清空密码框。", "Liangxu credentials are sent only after clearance succeeds. They are not saved or logged, and the password field is cleared after success.")}
          </p>
          {!configured && (
            <p className={styles.notice}>{t("请先在上方保存 YesCaptcha Client Key 和过盾代理，再查询量序账号。", "Save the YesCaptcha Client Key and solver proxy above before querying Liangxu.")}</p>
          )}
          <div className={local.submitRow}>
            <button type="submit" className={`${styles.button} ${local.submit}`} disabled={busy || !configured}>
              {busy ? t("过盾并查询中…", "Solving and querying…") : t("过盾并查询未结算刀数", "Solve and get unsettled knife USD")}
            </button>
            <span className={styles.muted}>{t("过盾可能耗时约 6–35 秒", "The challenge usually takes about 6–35 seconds")}</span>
          </div>
        </form>
      </div>

      <div className={local.result} data-state={busy ? "loading" : error ? "error" : summary ? "ready" : "idle"}
        aria-live="polite" aria-busy={busy}>
        {busy && (
          <div className={local.placeholder} role="status">
            <span className={local.pulse} aria-hidden="true" />
            <strong>{t("正在过盾并读取账单…", "Solving the challenge and reading bills…")}</strong>
            <p>{t("YesCaptcha 正在通过 Cloudflare 5 秒盾；通过后会登录量序并核对账单。", "YesCaptcha is passing the Cloudflare 5-second challenge; next we sign in to Liangxu and reconcile the bills.")}</p>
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
              <span className={local.kicker}>{t("量序未结算刀数", "Liangxu unsettled knife USD")}</span>
              <span className={local.entryBadge}>
                {t(`${summary.entryCount} 笔账单`, `${summary.entryCount} ${summary.entryCount === 1 ? "bill" : "bills"}`)}
              </span>
            </div>
            <div className={local.amount}>{formatKnifeUsd(summary.unsettledUsd)}</div>
            <p className={local.caption}>
              {t("来自量序「我的账单」：未结算账单合计", "From Liangxu “My bills”: total unsettled bills")}
            </p>
            <dl className={local.breakdown}>
              <div>
                <dt>{t("账单总额", "Total billed")}</dt>
                <dd>{formatKnifeUsd(summary.totalUsd)}</dd>
              </div>
              <div>
                <dt>{t("已结算", "Settled")}</dt>
                <dd>{formatKnifeUsd(summary.settledUsd)}</dd>
              </div>
            </dl>
            {summary.entryCount === 0 && (
              <p className={local.emptyNote}>
                {t("量序当前没有账单，未结算按 0 计算。", "Liangxu returned no bills, so unsettled is 0.")}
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
            <strong>{configured ? t("等待过盾查询", "Ready to solve and query") : t("尚未配置过盾", "Captcha solver not configured")}</strong>
            <p>{configured
              ? t("填写左侧量序账号密码，先过 Cloudflare 5 秒盾，再获取该账号的未结算刀数。", "Enter the Liangxu credentials on the left to pass the Cloudflare challenge and view unsettled knife USD.")
              : t("请先保存 YesCaptcha Client Key 和过盾代理；密钥会以加密形式保存。", "Save the YesCaptcha Client Key and solver proxy first; both are stored encrypted.")}</p>
          </div>
        )}
      </div>
    </div>
  );
}

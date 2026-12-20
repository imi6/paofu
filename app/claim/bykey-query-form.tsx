"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { queryMemberBykeyAction, type MemberBykeyResult } from "./bykey-actions";
import css from "./binding.module.css";

export function BykeyQueryForm({ memberId, english }: { memberId: string; english: boolean }) {
  const t = (zh: string, en: string) => english ? en : zh;
  const [state, setState] = useState<MemberBykeyResult | null>(null);
  const [pending, startTransition] = useTransition();
  const passwordRef = useRef<HTMLInputElement>(null);
  const error = state && !state.ok ? state.message : "";
  const summary = state?.ok ? state.result : null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    setState(null);
    startTransition(async () => {
      try {
        const result = await queryMemberBykeyAction(memberId, data);
        if (result.ok && passwordRef.current) passwordRef.current.value = "";
        setState(result);
      } catch {
        setState({ ok: false, message: t("量序查询失败，请稍后重试。", "The Liangxu query failed. Try again later.") });
      }
    });
  }

  const timeFormat = new Intl.DateTimeFormat(english ? "en" : "zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });

  return (
    <div aria-busy={pending}>
      <p id="member-bykey-hint">
        {t(
          "填写量序账号和密码。系统会使用管理员配置的过盾服务通过 Cloudflare 验证，再登录量序读取「我的账单」并显示未结算刀数；账号和密码会加密保存，本页不显示已保存的密码，成功后清空密码框。",
          "Enter your Liangxu username and password. The configured challenge solver passes Cloudflare verification, then signs in to Liangxu and reads “My bills” to show unsettled knife USD. The credentials are stored encrypted; saved passwords are never shown on this page, and the password field is cleared after success.",
        )}
      </p>
      <form id="member-bykey-query" className={css.queryFields} method="post" autoComplete="off"
        aria-describedby="member-bykey-hint" onSubmit={submit}>
        <label>
          {t("量序账号", "Liangxu username")}
          <input id="member-bykey-username" name="username" type="text" required maxLength={128}
            autoCapitalize="none" spellCheck={false} autoComplete="off" disabled={pending} />
        </label>
        <label>
          {t("量序密码", "Liangxu password")}
          <input ref={passwordRef} id="member-bykey-password" name="password" type="password" required maxLength={256}
            autoCapitalize="none" spellCheck={false} autoComplete="off" disabled={pending} />
        </label>
        <button type="submit" className="pf-btn pf-primary" disabled={pending}>
          {pending ? t("正在过盾并查询…", "Solving and querying…") : t("查询量序未结算", "Get Liangxu unsettled USD")}
        </button>
      </form>
      {error && <p className={css.notice} role="alert">{error}</p>}
      {summary && (
        <section className={css.result} aria-label={t("量序未结算查询结果", "Liangxu unsettled query result")}>
          <p className={css.resultLabel}>{t("量序未结算刀数", "Liangxu unsettled knife USD")}</p>
          <strong className={css.resultAmount}>{formatKnifeUsd(summary.unsettledUsd)}</strong>
          <dl className={css.resultBreakdown}>
            <div><dt>{t("总供应刀数", "Total supplied")}</dt><dd>{formatKnifeUsd(summary.totalUsd)}</dd></div>
            <div><dt>{t("已结算刀数", "Settled")}</dt><dd>{formatKnifeUsd(summary.settledUsd)}</dd></div>
          </dl>
          <p className={css.resultMeta}>
            {t("查询账号", "Account")} <strong>{summary.username}</strong>
            {" · "}{t(`${summary.entryCount} 笔账单`, `${summary.entryCount} ${summary.entryCount === 1 ? "bill" : "bills"}`)}
            {" · "}{t("查询时间（北京时间）", "Queried (Beijing time)")}{" "}
            <time dateTime={summary.fetchedAt}>{timeFormat.format(new Date(summary.fetchedAt))}</time>
          </p>
        </section>
      )}
    </div>
  );
}

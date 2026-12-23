"use client";

import Link from "next/link";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { localizeMessage } from "@/lib/i18n";
import { formatKnifeUsd } from "@/lib/knife-usd";
import type { BykeyKnifeSummary, BykeyUsagePerson, BykeyUsageSummary } from "@/lib/bykey";
import type { BykeyUsagePage } from "@/lib/bykey-usage";
import { useAdminActionRedirect } from "../admin-action-form";
import { queryBykeyAction, type BykeyQueryResult } from "./actions";
import styles from "../admin.module.css";
import local from "../apihub/apihub.module.css";

type SavedCredentials = { configured: boolean; usernameMasked: string; updatedAt?: string | null };
const USAGE_PAGE_SIZE = 20;

export function BykeyQuery({ configured, basePath, initialCredentials, initialResult, initialUsagePage }: {
  configured: boolean;
  basePath: string;
  initialCredentials?: SavedCredentials;
  initialResult?: BykeyKnifeSummary | null;
  initialUsagePage: BykeyUsagePage;
}) {
  const { locale, t } = useI18n();
  const [state, setState] = useState<BykeyQueryResult | null>(null);
  const [saved, setSaved] = useState<SavedCredentials>(initialCredentials ?? { configured: false, usernameMasked: "" });
  const [latest, setLatest] = useState<BykeyKnifeSummary | null>(initialResult ?? null);
  const [queriedUsage, setQueriedUsage] = useState<BykeyUsageSummary | null>(null);
  const [queriedUsagePage, setQueriedUsagePage] = useState(1);
  const [feedback, setFeedback] = useState("");
  const [pending, startTransition] = useTransition();
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const navPending = useAdminActionRedirect(state && !state.ok ? state : null);
  const busy = pending || navPending;
  const error = state && !state.ok ? state.message : "";
  const summary = state?.ok ? (state.result ?? latest) : latest;
  const usage = state?.ok && state.usage ? state.usage : queriedUsage;

  function run(data: FormData, after: (result: BykeyQueryResult) => void) {
    setState(null);
    startTransition(async () => {
      try {
        const result = await queryBykeyAction(data);
        after(result);
        setState(result);
      } catch {
        setState({ ok: false, message: "量序查询失败，请稍后重试。" });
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
      setState({ ok: false, message: "还没有保存量序账号密码，请先填写并保存。" });
      return;
    }
    if (Boolean(username) !== Boolean(password)) {
      setState({ ok: false, message: "请同时填写量序账号和密码，或使用已保存的账号。" });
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
      if (result.ok && result.result) setLatest(result.result);
      if (result.ok && result.usage) {
        setQueriedUsage(result.usage);
        setQueriedUsagePage(1);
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
        setFeedback("量序账号密码已加密保存，后台会定时查询。");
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
        setFeedback("已删除保存的量序账号密码。");
      }
    });
  }

  const timeFormat = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const listPeople: BykeyUsagePerson[] = queriedUsage ? queriedUsage.people : initialUsagePage.people;
  const listTotal = queriedUsage ? queriedUsage.people.length : initialUsagePage.total;
  const listPageCount = queriedUsage
    ? Math.max(1, Math.ceil(queriedUsage.people.length / USAGE_PAGE_SIZE))
    : Math.max(1, initialUsagePage.pageCount);
  const listPage = queriedUsage
    ? Math.min(queriedUsagePage, listPageCount)
    : Math.max(1, Math.min(initialUsagePage.page, listPageCount));
  const visiblePeople = queriedUsage
    ? queriedUsage.people.slice((listPage - 1) * USAGE_PAGE_SIZE, listPage * USAGE_PAGE_SIZE)
    : initialUsagePage.people;
  const listFetchedAt = queriedUsage ? queriedUsage.fetchedAt : initialUsagePage.latestFetchedAt;
  const listLatestTime = listFetchedAt && Number.isFinite(Date.parse(listFetchedAt))
    ? timeFormat.format(new Date(listFetchedAt)) : null;
  const usagePageHref = (page: number) => `${basePath}?tab=bykey${page > 1 ? `&page=${page}` : ""}`;

  return (
    <>
    <div className={local.layout}>
      <div className={local.formPane}>
        <p className={local.eyebrow}>LIANGXU · BILLS</p>
        <h2 id="bykey-query-title">{t("查询量序账号", "Query a Liangxu account")}</h2>
        <p className={styles.muted}>
          {t("直接请求量序「我的账单」；只有遇到 Cloudflare 验证时才会调用 YesCaptcha 过盾后重试。", "Requests Liangxu “My bills” directly; YesCaptcha is only used to pass a Cloudflare challenge when one is returned.")}
        </p>
        <form id="bykey-knife-query" className={local.form} method="post" autoComplete="off"
          aria-labelledby="bykey-query-title" onSubmit={submit}>
          <fieldset className={local.fields} disabled={busy}>
            <div className={styles.field}>
              <label htmlFor="bykey-username">{t("量序账号", "Liangxu username")}</label>
              <input ref={usernameRef} className={styles.input} id="bykey-username" name="username" type="text"
                maxLength={128} autoCapitalize="none" spellCheck={false} autoComplete="off"
                placeholder={t("输入量序登录账号", "Enter the Liangxu username")}
                aria-describedby="bykey-credentials-help" />
            </div>
            <div className={styles.field}>
              <label htmlFor="bykey-password">{t("量序密码", "Liangxu password")}</label>
              <input ref={passwordRef} className={styles.input} id="bykey-password" name="password" type="password"
                maxLength={256} autoComplete="off" placeholder={t("输入量序登录密码", "Enter the Liangxu password")}
                aria-describedby="bykey-credentials-help" />
            </div>
          </fieldset>
          <p id="bykey-credentials-help" className={local.help}>
            {t("账号密码可加密保存到本站数据库，后台每 5 分钟自动查询；手动查询结束后清空密码框，不写日志。", "Credentials can be saved encrypted in this site’s database and queried automatically every five minutes. Manual queries clear the password field and never log credentials.")}
          </p>
          {!configured && (
            <p className={styles.notice}>{t("尚未完整配置 YesCaptcha（Client Key 与过盾代理）：直接请求通常可用，但遇到 Cloudflare 验证时将无法自动过盾。", "YesCaptcha is not fully configured (Client Key and solver proxy). Direct requests usually work, but a Cloudflare challenge cannot be solved automatically.")}</p>
          )}
          <div className={local.submitRow}>
            <button type="submit" className={`${styles.button} ${local.submit}`} disabled={busy}>
              {busy ? t("查询中…", "Querying…") : t("查询未结算刀数", "Get unsettled knife USD")}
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

      <div className={local.result} data-state={busy ? "loading" : error ? "error" : summary || usage ? "ready" : "idle"}
        aria-live="polite" aria-busy={busy}>
        {busy && (
          <div className={local.placeholder} role="status">
            <span className={local.pulse} aria-hidden="true" />
            <strong>{t("正在读取账单…", "Reading bills…")}</strong>
            <p>{t("正在登录量序并核对「我的账单」；如遇 Cloudflare 验证会自动过盾后重试。", "Signing in to Liangxu and reconciling “My bills”; a Cloudflare challenge is solved and retried automatically.")}</p>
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
            {state?.ok && state.warning && <p className={local.warningNote} role="alert">{localizeMessage(state.warning, locale)}</p>}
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
        {!busy && !error && usage?.total && (
          <div className={local.usageSection}>
            <div className={local.summaryHead}>
              <span className={local.kicker}>{t("按人用量（近 30 天）", "Per-person usage (last 30 days)")}</span>
              <span className={local.entryBadge}>{t(`${usage.personRows} 人`, `${usage.personRows} people`)}</span>
            </div>
            <dl className={local.breakdown}>
              <div>
                <dt>{t("用量合计 USD", "Total usage USD")}</dt>
                <dd>{usage.total.usd}</dd>
              </div>
              <div>
                <dt>{t("请求 / 账号", "Requests / accounts")}</dt>
                <dd>{usage.total.requests.toLocaleString(locale)} / {usage.total.accounts.toLocaleString(locale)}</dd>
              </div>
            </dl>
            <p className={local.caption}>
              {t(`统计区间 ${usage.from} 至 ${usage.to}，明细见下方用户列表。`, `Range ${usage.from} to ${usage.to}; see the user list below.`)}
            </p>
          </div>
        )}
        {!busy && !error && !summary && !usage && (
          <div className={local.placeholder}>
            <span className={local.placeholderMark} aria-hidden="true">$</span>
            <strong>{saved.configured ? t("等待查询", "Ready to query") : t("尚未保存账号", "No saved account")}</strong>
            <p>{saved.configured
              ? t("可直接点击查询使用已保存账号，也可填写账号密码临时查询。", "Use the saved account directly, or enter credentials for a one-off query.")
              : t("填写左侧量序账号密码并加密保存后，后台会定时查询。", "Save the Liangxu credentials on the left and the background worker will query them periodically.")}</p>
          </div>
        )}
      </div>
    </div>
    <section className={local.supplierSection} aria-labelledby="bykey-users-title">
      <div className={local.supplierHead}>
        <div>
          <h2 id="bykey-users-title">{t("量序用户列表", "Liangxu users")}</h2>
          <p className={styles.muted}>
            {t("后台拉取的全部量序用户名及对应近 30 天用量，已写入本站数据库。", "All Liangxu usernames and 30-day usage pulled by the admin panel, saved to this site’s database.")}
          </p>
        </div>
        <div className={local.supplierMeta}>
          <span className={local.latestFetch}>
            {t("最新拉取时间：", "Latest pull: ")}
            {listFetchedAt && listLatestTime
              ? <time dateTime={listFetchedAt}>{listLatestTime}</time>
              : "—"}
          </span>
          <span className={styles.countPill}>
            {t(`${listTotal} 个用户`, `${listTotal} ${listTotal === 1 ? "user" : "users"}`)}
          </span>
        </div>
      </div>
      {visiblePeople.length ? (
        <div className={styles.tableWrap}>
          <table className={`${styles.table} ${local.supplierTable}`}>
            <thead>
              <tr>
                <th>{t("用户名", "Username")}</th>
                <th>{t("团队", "Team")}</th>
                <th>{t("账号数", "Accounts")}</th>
                <th>{t("请求数", "Requests")}</th>
                <th>Tokens</th>
                <th>{t("用量 USD", "Usage USD")}</th>
              </tr>
            </thead>
            <tbody>
              {visiblePeople.map(person => (
                <tr key={person.username}>
                  <td>
                    <bdi>{person.username}</bdi>
                    {person.name && person.name !== person.username && <small> · {person.name}</small>}
                  </td>
                  <td>{person.team || "—"}</td>
                  <td className={local.numberCell}>{person.accounts.toLocaleString(locale)}</td>
                  <td className={local.numberCell}>{person.requests.toLocaleString(locale)}</td>
                  <td className={local.numberCell}>{person.tokens.toLocaleString(locale)}</td>
                  <td className={local.numberCell}>{person.usd}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className={local.emptyNote}>
          {t("暂无已保存的量序用户。点击上方查询后会写入并在此展示。", "No Liangxu users saved yet. Run a query above to save and show them here.")}
        </p>
      )}
      {listPageCount > 1 && (
        <nav className={local.pagination} aria-label={t("量序用户列表分页", "Liangxu users pagination")}>
          {listPage > 1 && (queriedUsage
            ? <button type="button" className={styles.smallButton} onClick={() => setQueriedUsagePage(listPage - 1)}>{t("上一页", "Previous")}</button>
            : <Link className={styles.smallButton} href={usagePageHref(listPage - 1)}>{t("上一页", "Previous")}</Link>)}
          <span>{t(`第 ${listPage} / ${listPageCount} 页`, `Page ${listPage} / ${listPageCount}`)}</span>
          {listPage < listPageCount && (queriedUsage
            ? <button type="button" className={styles.smallButton} onClick={() => setQueriedUsagePage(listPage + 1)}>{t("下一页", "Next")}</button>
            : <Link className={styles.smallButton} href={usagePageHref(listPage + 1)}>{t("下一页", "Next")}</Link>)}
        </nav>
      )}
    </section>
    </>
  );
}

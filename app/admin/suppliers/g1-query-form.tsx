"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { FeedbackNotice } from "@/components/feedback-popup";
import { localizeMessage } from "@/lib/i18n";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { useAdminActionRedirect } from "../admin-action-form";
import { queryG1Action, type G1AdminQueryResult } from "./g1-actions";
import { supplierUserPage } from "./pagination";
import styles from "../admin.module.css";
import local from "../apihub/apihub.module.css";

type SavedCredentials = { configured: boolean; usernameMasked: string; updatedAt?: string | null };
type G1User = { username: string; totalUsd: string };
type G1Summary = { username: string; totalUsd: string; users: G1User[]; fetchedAt: string };

export function G1Query({ initialCredentials, initialResult }: {
  initialCredentials?: SavedCredentials;
  initialResult?: G1Summary | null;
} = {}) {
  const { locale, t } = useI18n();
  const [state, setState] = useState<G1AdminQueryResult | null>(null);
  const [saved, setSaved] = useState<SavedCredentials>(initialCredentials ?? { configured: false, usernameMasked: "" });
  const [latest, setLatest] = useState<G1Summary | null>(initialResult ?? null);
  const [userPage, setUserPage] = useState(1);
  const [feedback, setFeedback] = useState("");
  const [pending, startTransition] = useTransition();
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const navPending = useAdminActionRedirect(state && !state.ok ? state : null);
  const busy = pending || navPending;
  const error = state && !state.ok ? state.message : "";
  const summary = state?.ok ? (state.result ?? latest) : latest;
  const userList = supplierUserPage(summary?.users ?? [], userPage);

  function run(data: FormData, after: (result: G1AdminQueryResult) => void) {
    setState(null);
    startTransition(async () => {
      try {
        const result = await queryG1Action(data);
        after(result);
        setState(result);
      } catch {
        setState({ ok: false, message: "G1 查询失败，请稍后重试。" });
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
      setState({ ok: false, message: "还没有保存 G1 平台账号密码，请先填写并保存。" });
      return;
    }
    if (Boolean(username) !== Boolean(password)) {
      setState({ ok: false, message: "请同时填写 G1 平台账号和密码，或使用已保存的账号。" });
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
        setUserPage(1);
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
        setFeedback("G1 平台账号密码已加密保存，后台会定时查询。");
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
        setFeedback("已删除保存的 G1 平台账号密码。");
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
          <p className={local.eyebrow}>G1 · SUPPLIER USAGE</p>
          <h2 id="g1-query-title">{t("查询 G1 平台账号", "Query a G1 platform account")}</h2>
          <p className={styles.muted}>
            {t("读取 G1 平台「子供应商」消耗总额和每个子供应商的总消耗。", "Read the G1 platform sub-supplier usage total and each sub-supplier’s total consumption.")}
          </p>
          <form id="g1-query" className={local.form} method="post" autoComplete="off"
            aria-labelledby="g1-query-title" onSubmit={submit}>
            <fieldset className={local.fields} disabled={busy}>
              <div className={styles.field}>
                <label htmlFor="g1-username">{t("G1 平台账号", "G1 platform username")}</label>
                <input ref={usernameRef} className={styles.input} id="g1-username" name="username" type="text"
                  maxLength={128} autoCapitalize="none" spellCheck={false} autoComplete="off"
                  placeholder={t("输入 G1 平台登录账号", "Enter the G1 platform username")}
                  aria-describedby="g1-credentials-help" />
              </div>
              <div className={styles.field}>
                <label htmlFor="g1-password">{t("G1 平台密码", "G1 platform password")}</label>
                <input ref={passwordRef} className={styles.input} id="g1-password" name="password" type="password"
                  maxLength={256} autoComplete="off" placeholder={t("输入 G1 平台登录密码", "Enter the G1 platform password")}
                  aria-describedby="g1-credentials-help" />
              </div>
            </fieldset>
            <p id="g1-credentials-help" className={local.help}>
              {t("账号密码可加密保存到本站数据库，后台每 5 分钟自动查询；手动查询结束后清空密码框，不写日志。", "Credentials can be saved encrypted in this site’s database and queried automatically every five minutes. Manual queries clear the password field and never log credentials.")}
            </p>
            <div className={local.submitRow}>
              <button type="submit" className={`${styles.button} ${local.submit}`} disabled={busy}>
                {busy ? t("正在查询…", "Querying…") : t("查询 G1 消耗总额", "Get G1 total consumption")}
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
              <strong>{t("正在读取 G1 消耗数据…", "Reading G1 usage…")}</strong>
              <p>{t("正在登录 G1 平台并读取「子供应商」消耗。", "Signing in to the G1 platform and reading sub-supplier consumption.")}</p>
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
                <span className={local.kicker}>{t("G1 消耗总额", "G1 total consumption")}</span>
                <span className={local.entryBadge}>
                  {t(`${summary.users.length} 个用户`, `${summary.users.length} ${summary.users.length === 1 ? "user" : "users"}`)}
                </span>
              </div>
              <div className={local.amount}>{formatKnifeUsd(summary.totalUsd)}</div>
              <p className={local.caption}>
                {t("来自 G1「子供应商」消耗总额", "From the G1 sub-supplier usage total")}
              </p>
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
              <p>{saved.configured
                ? t("可直接点击查询使用已保存账号，也可填写账号密码临时查询。", "Use the saved account directly, or enter credentials for a one-off query.")
                : t("填写左侧 G1 平台账号密码并加密保存后，后台会定时查询。", "Save the G1 platform credentials on the left and the background worker will query them periodically.")}</p>
            </div>
          )}
        </div>
      </div>

      {summary && (
        <section className={local.supplierSection} aria-labelledby="g1-users-title">
          <div className={local.supplierHead}>
            <div>
              <h2 id="g1-users-title">{t("G1 用户列表", "G1 users")}</h2>
            </div>
            <span className={styles.countPill}>
              {t(`${summary.users.length} 个用户`, `${summary.users.length} ${summary.users.length === 1 ? "user" : "users"}`)}
            </span>
          </div>
          {summary.users.length ? (
            <div className={styles.tableWrap}>
              <table className={`${styles.table} ${local.supplierTable}`}>
                <thead>
                  <tr>
                    <th>{t("用户名", "Username")}</th>
                    <th>{t("总消耗", "Total consumption")}</th>
                  </tr>
                </thead>
                <tbody>
                  {userList.items.map((user, index) => (
                    <tr key={`${user.username}-${userList.page}-${index}`}>
                      <td><bdi>{user.username}</bdi></td>
                      <td className={local.numberCell}>{formatKnifeUsd(user.totalUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={local.emptyNote}>{t("G1 平台未返回子供应商。", "The G1 platform returned no sub-suppliers.")}</p>
          )}
          {userList.pageCount > 1 && (
            <nav className={local.pagination} aria-label={t("G1 用户列表分页", "G1 users pagination")}>
              {userList.page > 1 && (
                <button type="button" className={styles.smallButton} onClick={() => setUserPage(userList.page - 1)}>
                  {t("上一页", "Previous")}
                </button>
              )}
              <span>{t(`第 ${userList.page} / ${userList.pageCount} 页`, `Page ${userList.page} / ${userList.pageCount}`)}</span>
              {userList.page < userList.pageCount && (
                <button type="button" className={styles.smallButton} onClick={() => setUserPage(userList.page + 1)}>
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

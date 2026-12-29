"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useI18n } from "@/components/i18n";
import { FeedbackNotice } from "@/components/feedback-popup";
import { localizeMessage } from "@/lib/i18n";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { useAdminActionRedirect } from "../admin-action-form";
import { queryOaiAction, type OaiAdminQueryResult } from "./oai-actions";
import { supplierUserPage } from "./pagination";
import styles from "../admin.module.css";
import local from "../apihub/apihub.module.css";

type SavedCredentials = { configured: boolean; usernameMasked: string; updatedAt?: string | null };
type OaiMember = {
  id: number; username: string; displayName: string; principalName: string; status: string;
  enabledKeyTypes: string[]; totalUsage: string; pendingUsage: string; paidByCurrency: Record<string, string>;
};
type OaiSettlement = {
  id: number; targetId: number; targetName: string; principalName: string; billingMode: string;
  incrementalUsage: string; settledAmount: string; currencyCode: string; status: string; remark: string; createdAt: string;
};
type OaiSummary = {
  username: string; totalUsd: string; settledUsd: string; unsettledUsd: string;
  entryCount: number; memberCount: number; activeCount: number; paidByCurrency: Record<string, string>;
  members: OaiMember[]; settlements: OaiSettlement[]; fetchedAt: string;
};

function paidText(map: Record<string, string>): string {
  const entries = Object.entries(map ?? {});
  return entries.length ? entries.map(([currency, amount]) => `${currency} ${amount}`).join(" · ") : "—";
}

export function OaiQuery({ initialCredentials, initialResult }: {
  initialCredentials?: SavedCredentials;
  initialResult?: OaiSummary | null;
} = {}) {
  const { locale, t } = useI18n();
  const [state, setState] = useState<OaiAdminQueryResult | null>(null);
  const [saved, setSaved] = useState<SavedCredentials>(initialCredentials ?? { configured: false, usernameMasked: "" });
  const [latest, setLatest] = useState<OaiSummary | null>(initialResult ?? null);
  const [memberPage, setMemberPage] = useState(1);
  const [settlementPage, setSettlementPage] = useState(1);
  const [feedback, setFeedback] = useState("");
  const [pending, startTransition] = useTransition();
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const navPending = useAdminActionRedirect(state && !state.ok ? state : null);
  const busy = pending || navPending;
  const error = state && !state.ok ? state.message : "";
  const summary = state?.ok ? (state.result ?? latest) : latest;
  const memberList = supplierUserPage(summary?.members ?? [], memberPage);
  const settlementList = supplierUserPage(summary?.settlements ?? [], settlementPage);

  function run(data: FormData, after: (result: OaiAdminQueryResult) => void) {
    setState(null);
    startTransition(async () => {
      try {
        const result = await queryOaiAction(data);
        after(result);
        setState(result);
      } catch {
        setState({ ok: false, message: "OAI 查询失败，请稍后重试。" });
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
      setState({ ok: false, message: "还没有保存 OAI 总供应商账号密码，请先填写并保存。" });
      return;
    }
    if (Boolean(username) !== Boolean(password)) {
      setState({ ok: false, message: "请同时填写 OAI 总供应商账号和密码，或使用已保存的账号。" });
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
        setSettlementPage(1);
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
        setFeedback("OAI 总供应商账号密码已加密保存，后台会定时查询。");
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
        setFeedback("已删除保存的 OAI 总供应商账号密码。");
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
          <p className={local.eyebrow}>OAI · SUPPLIER USAGE</p>
          <h2 id="oai-query-title">{t("查询 OAI 总供应商账号", "Query an OAI supplier account")}</h2>
          <p className={styles.muted}>
            {t("读取 OAI 平台（k.hotkey.top）的成员账号、跑量和结算/提现记录。", "Read member accounts, usage and settlement/withdrawal records from the OAI platform (k.hotkey.top).")}
          </p>
          <form id="oai-query" className={local.form} method="post" autoComplete="off"
            aria-labelledby="oai-query-title" onSubmit={submit}>
            <fieldset className={local.fields} disabled={busy}>
              <div className={styles.field}>
                <label htmlFor="oai-username">{t("OAI 总供应商账号", "OAI supplier username")}</label>
                <input ref={usernameRef} className={styles.input} id="oai-username" name="username" type="text"
                  maxLength={128} autoCapitalize="none" spellCheck={false} autoComplete="off"
                  placeholder={t("输入 OAI 管理账号", "Enter the OAI admin username")} />
              </div>
              <div className={styles.field}>
                <label htmlFor="oai-password">{t("OAI 总供应商密码", "OAI supplier password")}</label>
                <input ref={passwordRef} className={styles.input} id="oai-password" name="password" type="password"
                  maxLength={256} autoComplete="off" placeholder={t("输入 OAI 管理密码", "Enter the OAI admin password")} />
              </div>
            </fieldset>
            <p className={local.help}>
              {t("账号密码可加密保存到本站数据库，后台每 20 分钟自动查询并同步匹配的会员账号。", "Credentials can be saved encrypted and queried automatically every 20 minutes; matching member accounts are refreshed.")}
            </p>
            <div className={local.submitRow}>
              <button type="submit" className={`${styles.button} ${local.submit}`} disabled={busy}>
                {busy ? t("正在查询…", "Querying…") : t("查询 OAI 汇总", "Get OAI summary")}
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
              <strong>{t("正在读取 OAI 数据…", "Reading OAI data…")}</strong>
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
                <span className={local.kicker}>{t("OAI 总跑量", "OAI total usage")}</span>
                <span className={local.entryBadge}>
                  {t(`${summary.memberCount} 个账号 · ${summary.activeCount} 个正常`, `${summary.memberCount} accounts · ${summary.activeCount} active`)}
                </span>
              </div>
              <div className={local.amount}>{formatKnifeUsd(summary.totalUsd)}</div>
              <div className={local.meta}>
                <span>{t("已结算跑量", "Settled usage")} <strong>{formatKnifeUsd(summary.settledUsd)}</strong></span>
                <span>{t("待结算跑量", "Pending usage")} <strong>{formatKnifeUsd(summary.unsettledUsd)}</strong></span>
              </div>
              <div className={local.meta}>
                <span>{t("已付款", "Paid")} <strong>{paidText(summary.paidByCurrency)}</strong></span>
                <span>{t("提现/结算记录", "Settlement records")} <strong>{summary.settlements.length}</strong></span>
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
              <span className={local.placeholderMark} aria-hidden="true">¥</span>
              <strong>{saved.configured ? t("等待查询", "Ready to query") : t("尚未保存账号", "No saved account")}</strong>
            </div>
          )}
        </div>
      </div>

      {summary && (
        <section className={local.supplierSection} aria-labelledby="oai-members-title">
          <div className={local.supplierHead}>
            <div>
              <h2 id="oai-members-title">{t("OAI 成员账号", "OAI member accounts")}</h2>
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
                    <th>{t("显示名 / 供应商主体", "Display name / principal")}</th>
                    <th>{t("渠道", "Channels")}</th>
                    <th>{t("总跑量", "Total usage")}</th>
                    <th>{t("待结算", "Pending")}</th>
                    <th>{t("已付款", "Paid")}</th>
                    <th>{t("状态", "Status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {memberList.items.map((member, index) => (
                    <tr key={`${member.id}-${memberList.page}-${index}`}>
                      <td><bdi>{member.username}</bdi></td>
                      <td><bdi>{[member.displayName, member.principalName].filter(Boolean).join(" · ") || "—"}</bdi></td>
                      <td><bdi>{member.enabledKeyTypes.join(", ") || "—"}</bdi></td>
                      <td className={local.numberCell}>{formatKnifeUsd(member.totalUsage)}</td>
                      <td className={local.numberCell}>{formatKnifeUsd(member.pendingUsage)}</td>
                      <td className={local.numberCell}>{paidText(member.paidByCurrency)}</td>
                      <td>{member.status === "active" ? t("正常", "Active") : t("已停用", "Disabled")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={local.emptyNote}>{t("OAI 未返回成员账号。", "OAI returned no member accounts.")}</p>
          )}
          {memberList.pageCount > 1 && (
            <nav className={local.pagination} aria-label={t("OAI 成员账号分页", "OAI member accounts pagination")}>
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

      {summary && (
        <section className={local.supplierSection} aria-labelledby="oai-settlements-title">
          <div className={local.supplierHead}>
            <div>
              <h2 id="oai-settlements-title">{t("OAI 提现 / 结算记录", "OAI withdrawal / settlement records")}</h2>
            </div>
            <span className={styles.countPill}>
              {t(`${summary.settlements.length} 条记录`, `${summary.settlements.length} ${summary.settlements.length === 1 ? "record" : "records"}`)}
            </span>
          </div>
          {summary.settlements.length ? (
            <div className={styles.tableWrap}>
              <table className={`${styles.table} ${local.supplierTable}`}>
                <thead>
                  <tr>
                    <th>{t("记录 ID", "ID")}</th>
                    <th>{t("成员", "Member")}</th>
                    <th>{t("结算方式", "Mode")}</th>
                    <th>{t("结算跑量", "Settled usage")}</th>
                    <th>{t("提现金额", "Amount")}</th>
                    <th>{t("状态", "Status")}</th>
                    <th>{t("备注", "Remark")}</th>
                    <th>{t("时间", "Time")}</th>
                  </tr>
                </thead>
                <tbody>
                  {settlementList.items.map((record, index) => (
                    <tr key={`${record.id}-${settlementList.page}-${index}`}>
                      <td>{record.id}</td>
                      <td><bdi>{record.targetName || `#${record.targetId}`}</bdi></td>
                      <td>{record.billingMode || "—"}</td>
                      <td className={local.numberCell}>{formatKnifeUsd(record.incrementalUsage)}</td>
                      <td className={local.numberCell}>{record.currencyCode || ""} {formatKnifeUsd(record.settledAmount)}</td>
                      <td>{record.status === "voided" ? t("已冲正", "Voided") : t("已确认", "Confirmed")}</td>
                      <td><bdi>{record.remark || "—"}</bdi></td>
                      <td>{record.createdAt ? record.createdAt : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={local.emptyNote}>{t("OAI 未返回提现/结算记录，或当前账号没有结算权限。", "OAI returned no withdrawal or settlement records, or this account lacks settlement access.")}</p>
          )}
          {settlementList.pageCount > 1 && (
            <nav className={local.pagination} aria-label={t("OAI 提现记录分页", "OAI settlement records pagination")}>
              {settlementList.page > 1 && (
                <button type="button" className={styles.smallButton} onClick={() => setSettlementPage(settlementList.page - 1)}>
                  {t("上一页", "Previous")}
                </button>
              )}
              <span>{t(`第 ${settlementList.page} / ${settlementList.pageCount} 页`, `Page ${settlementList.page} / ${settlementList.pageCount}`)}</span>
              {settlementList.page < settlementList.pageCount && (
                <button type="button" className={styles.smallButton} onClick={() => setSettlementPage(settlementList.page + 1)}>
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

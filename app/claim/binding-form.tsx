"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { StationMark } from "@/components/station-mark";
import { formatKnifeUsd } from "@/lib/knife-usd";
import type { BindingKnifeSummary, BindingView } from "@/lib/binding-types";
import { bindingAction } from "./binding-actions";
import css from "./binding.module.css";

type Props = {
  memberId: string;
  english: boolean;
  stations: { id: string; name: string }[];
  selected?: string;
  requests: Pick<BindingView, "id" | "stationId" | "stationName" | "masked" | "status">[] | null;
};

export function BindingForm({ memberId, english, stations, selected, requests }: Props) {
  const t = (zh: string, en: string) => english ? en : zh;
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [working, setWorking] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [summary, setSummary] = useState<BindingKnifeSummary | null>(null);
  const busy = working !== null || refreshing;
  const refresh = () => startRefresh(() => router.refresh());
  const format = t("限 1–128 位英文字母、数字、下划线或短横线。", "Use 1–128 letters (A–Z, a–z), digits, underscores or hyphens.");
  const statusLabels = {
    pending: t("待人工核实", "Pending review"),
    approved: t("已绑定", "Linked"),
    rejected: t("未通过", "Rejected"),
  };

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const submitting = data.get("action") === "submit";
    if (submitting) {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(data.get("accountId") ?? ""))) {
        setNotice({ error: true, text: format });
        return;
      }
      const password = String(data.get("password") ?? "");
      if (!password || password.length > 256 || /[\u0000-\u001f\u007f]/.test(password)) {
        setNotice({ error: true, text: t("请填写有效的 APIHub 密码。", "Enter a valid APIHub password.") });
        return;
      }
    }
    setWorking(submitting ? "submit" : `cancel:${data.get("id")}`);
    setNotice(null);
    setSummary(null);
    try {
      const result = await bindingAction(memberId, data);
      if (!result.ok || result.error) {
        setNotice({ error: true, text: result.error || t("操作未完成，请刷新重试。", "Request failed. Refresh and try again.") });
      } else {
        if (submitting) form.reset();
        setSummary(submitting ? result.summary ?? null : null);
        setNotice({ error: false, text: submitting
          ? t("已查询并提交绑定申请，请等待管理员人工核实。", "Query complete and linking request sent. An administrator will review it.")
          : t("申请已取消。", "Request cancelled.") });
      }
    } catch {
      setNotice({ error: true, text: t("未能确认操作结果，请刷新核对申请状态。", "Could not confirm the result. Refresh to check your request.") });
    } finally {
      setWorking(null);
      refresh();
    }
  }

  const timeFormat = new Intl.DateTimeFormat(english ? "en" : "zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });

  if (requests === null) return <div className={css.retry}>
    <p role="alert">{t("暂时无法读取绑定申请。", "Could not load your linking requests.")}</p>
    <button type="button" className="pf-btn pf-secondary" onClick={refresh} disabled={busy}>
      {refreshing ? t("刷新中…", "Refreshing…") : t("重试", "Retry")}
    </button>
  </div>;

  return <div aria-busy={busy}>
    {stations.length ? <form method="post" onSubmit={handleSubmit} autoComplete="off">
      <p id="account-hint">{t("填写 APIHub 账号和密码后提交：系统会立即查询并显示该账号当前未结算刀数，同时创建绑定申请供管理员审核。密码加密保存，仅管理员审核时可查看；本页不会显示已保存的密码。", "Enter your APIHub account and password and submit: the account’s current unsettled knife USD is queried and shown immediately, and a linking request is created for administrator review. The password is stored encrypted and visible only to administrators during review; saved passwords are never shown on this page.")} {format}</p>
      <div className={css.fields}>
        <input type="hidden" name="action" value="submit" />
        <label>{t("号台", "Platform")}
          <select name="stationId" required defaultValue={selected ?? ""} disabled={busy}>
            <option value="" disabled>{t("请选择号台", "Choose a platform")}</option>
            {stations.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label>{t("APIHub 账号", "APIHub account")}
          <input type="text" name="accountId" required minLength={1} maxLength={128} pattern={"[A-Za-z0-9_\\-]{1,128}"}
            aria-describedby="account-hint" title={format} autoCapitalize="none" autoComplete="off" spellCheck={false} disabled={busy} />
        </label>
        <label>{t("APIHub 密码", "APIHub password")}
          <input type="password" name="password" required maxLength={256}
            aria-describedby="account-hint" autoCapitalize="none" autoComplete="off" spellCheck={false} disabled={busy} />
        </label>
        <button type="submit" className="pf-btn pf-primary" disabled={busy}>
          {working === "submit" ? t("正在查询并提交…", "Querying and submitting…") : t("查询未结算并提交绑定", "Get unsettled USD and request linking")}
        </button>
      </div>
    </form> : <p>{t("暂无已发布的号台，暂不能申请绑定。", "No published platforms are available for linking yet.")}</p>}
    {notice && <p role={notice.error ? "alert" : "status"} className={css.notice}>{notice.text}</p>}
    {summary && <section className={css.result} aria-label={t("APIHub 未结算查询结果", "APIHub unsettled query result")}>
      <p className={css.resultLabel}>{t("APIHub 未结算刀数", "APIHub unsettled knife USD")}</p>
      <strong className={css.resultAmount}>{formatKnifeUsd(summary.unsettledUsd)}</strong>
      <dl className={css.resultBreakdown}>
        <div><dt>{t("总供应刀数", "Total supplied")}</dt><dd>{formatKnifeUsd(summary.totalUsd)}</dd></div>
        <div><dt>{t("已结算刀数", "Settled")}</dt><dd>{formatKnifeUsd(summary.settledUsd)}</dd></div>
      </dl>
      <p className={css.resultMeta}>
        {t(`${summary.entryCount} 笔账目`, `${summary.entryCount} ${summary.entryCount === 1 ? "entry" : "entries"}`)}
        {" · "}{t("查询时间（北京时间）", "Queried (Beijing time)")}{" "}
        <time dateTime={summary.fetchedAt}>{timeFormat.format(new Date(summary.fetchedAt))}</time>
      </p>
    </section>}
    <h3 className={css.heading}>{t("我的绑定申请", "My linking requests")}</h3>
    {!requests.length ? <p>{t("暂无绑定申请。", "No linking requests yet.")}</p> : <ul className={css.list}>
      {requests.map(r => <li key={r.id}>
        <div className={css.account} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <StationMark stationId={r.stationId} name={r.stationName} size={18} />
          <strong>{r.stationName}</strong> <bdi>{r.masked}</bdi>
        </div>
        <span className={css.status} data-status={r.status}>{statusLabels[r.status]}</span>
        {r.status === "pending" && <form method="post" onSubmit={handleSubmit}>
          <input type="hidden" name="action" value="cancel" />
          <input type="hidden" name="id" value={r.id} />
          <button type="submit" className="pf-btn pf-secondary" disabled={busy}
            aria-label={t(`取消申请：${r.stationName} ${r.masked}`, `Cancel request: ${r.stationName} ${r.masked}`)}>
            {working === `cancel:${r.id}` ? t("取消中…", "Cancelling…") : t("取消申请", "Cancel request")}
          </button>
        </form>}
      </li>)}
    </ul>}
  </div>;
}

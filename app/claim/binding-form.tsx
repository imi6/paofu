"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ExternalResult } from "@/components/external-result";
import { StationMark } from "@/components/station-mark";
import { bindingReasonText, type BindingView } from "@/lib/binding-types";
import type { ExternalSummary } from "@/lib/external-summary";
import { bindingAction } from "./binding-actions";
import css from "./binding.module.css";

type Props = {
  memberId: string;
  english: boolean;
  stations: { id: string; name: string }[];
  selected?: string;
  requests: BindingView[] | null;
  initial: ExternalSummary | null;
};

type QueryState = {
  summary: ExternalSummary | null;
  previous: boolean;
  error?: string;
  warning?: string;
  proof?: string;
};

export function BindingForm(props: Props) {
  return <MemberForm key={props.memberId} {...props} />;
}

function MemberForm({ memberId, english, stations, selected, requests, initial }: Props) {
  const t = (zh: string, en: string) => english ? en : zh;
  const router = useRouter();
  const account = useRef<HTMLInputElement>(null);
  const [refreshing, startRefresh] = useTransition();
  const [working, setWorking] = useState<string | null>(null);
  const [query, setQuery] = useState<QueryState>({ summary: initial, previous: !!initial });
  const [stationId, setStationId] = useState(selected ?? "");
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [sessionError, setSessionError] = useState("");
  const busy = working !== null || refreshing;
  const refresh = () => startRefresh(() => router.refresh());
  const active = new Set(requests?.filter(r => r.status !== "rejected").map(r => r.stationId));
  const available = stations.filter(s => !active.has(s.id));
  const chosen = available.some(s => s.id === stationId) ? stationId : "";
  const statusLabels = {
    pending: t("待人工核实", "Pending review"),
    approved: t("已绑定", "Linked"),
    rejected: t("未通过", "Rejected"),
  };

  function invalidateQuery() {
    if (query.summary && !query.previous) setQuery({ summary: query.summary, previous: true });
  }

  function reapply(request: BindingView) {
    invalidateQuery();
    setStationId(request.stationId);
    setNotice({ error: false, text: t(`已预选号台「${request.stationName}」，请重新查询本人账号后再申请。`, `Selected ${request.stationName}. Check your own account again to reapply.`) });
    account.current?.form?.reset();
    account.current?.focus();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const action = data.get("action");
    if (action === "query") {
      setQuery({ summary: query.summary, previous: !!query.summary });
    } else if (action === "submit") {
      if (!requests || !query.proof || !chosen || data.get("stationId") !== chosen) return;
      data.set("proof", query.proof);
    } else if (action !== "cancel") return;

    setWorking(action === "cancel" ? `cancel:${data.get("id")}` : action);
    setNotice(null);
    try {
      const result = await bindingAction(memberId, data);
      if (!result.ok && result.sessionChanged) {
        setSessionError(result.error);
        setQuery({ summary: null, previous: false });
        refresh();
        return;
      }
      if (action === "query") {
        if (result.ok && result.summary) {
          form.reset();
          setQuery({ summary: result.summary, previous: false, warning: result.warning, proof: result.proof });
        } else {
          setQuery({ summary: query.summary, previous: !!query.summary,
            error: result.ok ? t("未收到查询结果，请重试。", "No result received. Please try again.") : result.error });
        }
        return;
      }
      if (!result.ok) {
        setNotice({ error: true, text: result.error });
      } else {
        if (action === "submit") setQuery({ ...query, proof: undefined });
        setNotice({ error: false, text: action === "submit"
          ? t("已提交绑定申请，请等待管理员人工核实。", "Linking request sent. An administrator will review it.")
          : t("申请已取消。", "Request cancelled.") });
      }
      refresh();
    } catch {
      if (action === "query") {
        setQuery({ summary: query.summary, previous: !!query.summary,
          error: t("暂时无法查询 APIHub，请稍后重试。", "Could not query APIHub. Please try again later.") });
      } else {
        setNotice({ error: true, text: t("未能确认操作结果，请刷新核对申请状态。", "Could not confirm the result. Refresh to check your request.") });
        refresh();
      }
    } finally {
      setWorking(null);
    }
  }

  const retry = <button type="button" className="pf-btn pf-secondary" onClick={refresh} disabled={busy}>
    {refreshing ? t("刷新中…", "Refreshing…") : t("重试", "Retry")}
  </button>;
  if (sessionError) return <div className={css.retry}><p role="alert">{sessionError}</p>{retry}</div>;

  return <div lang={english ? "en" : "zh-CN"}>
    <div className={css.queryLayout}>
      <form id="member-apihub-query" method="post" onSubmit={handleSubmit} onChange={invalidateQuery}
        autoComplete="off" aria-label={t("查询本人 APIHub 供应商账单", "Check your APIHub supplier balance")}>
        <p id="account-hint">{t("未结算刀数仅支持 APIHub 供应商账号查询，请使用本人供应商账号。密码仅用于本次只读查询，不会保存。查询不会自动提交绑定申请。", "Unsettled balances are available only for APIHub supplier accounts. Use your own supplier account. Your password is used for this read-only query and is not saved. Checking your balance does not request linking.")}</p>
        <input type="hidden" name="action" value="query" />
        <div className={css.queryFields}>
          <label>{t("APIHub 账号", "APIHub account")}
            <input ref={account} type="text" name="accountId" required maxLength={128}
              aria-describedby="account-hint" autoCapitalize="none" autoComplete="off" spellCheck={false} disabled={busy} />
          </label>
          <label>{t("APIHub 密码", "APIHub password")}
            <input type="password" name="password" required maxLength={256}
              aria-describedby="account-hint" autoCapitalize="none" autoComplete="off" spellCheck={false} disabled={busy} />
          </label>
          <button type="submit" className="pf-btn pf-primary" disabled={busy}>
            {working === "query" ? t("查询中…", "Checking…") : t("查询未结算金额", "Check unsettled USD")}
          </button>
        </div>
      </form>
      <ExternalResult provider="apihub" english={english} summary={query.summary} previous={query.previous}
        pending={working === "query"} error={query.error} warning={query.warning} />
    </div>

    {query.proof && requests && available.length > 0 && <div className={css.linkPanel}>
      <form className={css.bindRow} method="post" onSubmit={handleSubmit} aria-label={t("申请绑定（可选）", "Request linking (optional)")}>
        <input type="hidden" name="action" value="submit" />
        <label>{t("号台", "Platform")}
          <select name="stationId" required value={chosen} onChange={event => setStationId(event.target.value)}
            aria-describedby="binding-hint" disabled={busy}>
            <option value="" disabled>{t("请选择号台", "Choose a platform")}</option>
            {available.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <button type="submit" className="pf-btn pf-primary" disabled={busy || !chosen}>
          {working === "submit" ? t("提交中…", "Submitting…") : t("提交绑定申请", "Submit linking request")}
        </button>
        <p id="binding-hint">{t("绑定为可选操作。本次查询凭证 10 分钟内有效，过期请重新查询。申请由管理员人工核实，无需再次提交密码。", "Linking is optional. This confirmation is valid for 10 minutes. Check again if it expires. An administrator reviews your request without your password.")}</p>
      </form>
    </div>}
    {!stations.length ? <p>{t("暂无已发布的号台，仍可单独查询。", "No published platforms yet. You can still check your balance.")}</p>
      : requests && !available.length && <p>{t("所有号台均已绑定或正在审核，无需重复申请。", "All platforms are linked or under review. No further request is needed.")}</p>}
    {notice && <p role={notice.error ? "alert" : "status"} className={css.notice}>{notice.text}</p>}

    <h3 id="applications" className={css.heading}>{t("我的绑定申请", "My linking requests")}</h3>
    {requests === null ? <div className={css.retry}>
      <p role="alert">{t("暂时无法读取绑定申请，仍可单独查询。", "Could not load linking requests. You can still check your balance.")}</p>
      {retry}
    </div> : !requests.length ? <p>{t("暂无绑定申请。", "No linking requests yet.")}</p> : <ul className={css.list}>
      {requests.map(r => <li key={r.id}>
        <div className={css.account}>
          <StationMark stationId={r.stationId} name={r.stationName} size={18} />
          <strong>{r.stationName}</strong> <bdi>{r.masked}</bdi>
          {r.status === "rejected" && <p>{t("拒绝原因：", "Reason: ")}{bindingReasonText(r.rejectionReason, english)}</p>}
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
        {r.status === "rejected" && available.some(s => s.id === r.stationId) && <button type="button"
          className="pf-btn pf-secondary" disabled={busy} onClick={() => reapply(r)} aria-controls="member-apihub-query"
          aria-label={t(`重新申请：${r.stationName} ${r.masked}`, `Reapply: ${r.stationName} ${r.masked}`)}>
          {t("重新申请", "Reapply")}
        </button>}
      </li>)}
    </ul>}
  </div>;
}

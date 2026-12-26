"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ExternalResult } from "@/components/external-result";
import { FeedbackNotice } from "@/components/feedback-popup";
import { StationMark } from "@/components/station-mark";
import type { BindingView } from "@/lib/binding-types";
import type { ExternalSummary } from "@/lib/external-summary";
import { nonoapiBindingAction } from "./nonoapi-actions";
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

export function NonoapiBindingForm(props: Props) {
  return <MemberForm key={props.memberId} {...props} />;
}

function MemberForm({ memberId, english, stations, selected, requests, initial }: Props) {
  const t = (zh: string, en: string) => english ? en : zh;
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [working, setWorking] = useState<string | null>(null);
  const [query, setQuery] = useState<QueryState>({ summary: initial, previous: !!initial });
  const [stationId, setStationId] = useState(selected ?? "");
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [sessionError, setSessionError] = useState("");
  const busy = working !== null || refreshing;
  const refresh = () => startRefresh(() => router.refresh());
  const active = new Set(requests?.filter(r => r.status === "approved").map(r => r.stationId));
  const chosen = stations.some(s => s.id === stationId) ? stationId : "";
  const statusLabels = {
    pending: t("待处理", "Pending"),
    approved: t("已绑定", "Linked"),
    rejected: t("未通过", "Rejected"),
  };
  const optionLabel = (s: { id: string; name: string }) =>
    active.has(s.id) ? t(`${s.name}（已绑定，可更新密码）`, `${s.name} (linked — update password)`) : s.name;

  function invalidateQuery() {
    if (query.summary && !query.previous) setQuery({ summary: query.summary, previous: true });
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
    } else return;

    setWorking(action);
    setNotice(null);
    try {
      const result = await nonoapiBindingAction(memberId, data);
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
        setQuery({ ...query, proof: undefined });
        setNotice({ error: false, text: active.has(String(data.get("stationId")))
          ? t("账号验证通过，已更新该号台保存的 NonoAPI 总供应商账号和密码，可在「我的账号」查看。", "Account verified. The saved NonoAPI supplier username and password for this platform are updated and available in My Account.")
          : t("账号验证通过，已绑定到所选号台，可在「我的账号」查看 NonoAPI 总供应商账号和密码。", "Account verified and linked to the selected platform. Find the NonoAPI supplier username and password in My Account.") });
      }
      refresh();
    } catch {
      if (action === "query") {
        setQuery({ summary: query.summary, previous: !!query.summary,
          error: t("暂时无法查询 NonoAPI 总供应商，请稍后重试。", "Could not query the NonoAPI supplier. Please try again later.") });
      } else {
        setNotice({ error: true, text: t("未能确认操作结果，请刷新核对绑定状态。", "Could not confirm the result. Refresh to check your link.") });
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
      <form id="member-nonoapi-query" method="post" onSubmit={handleSubmit} onChange={invalidateQuery}
        autoComplete="off" aria-label={t("查询本人 NonoAPI 总供应商账号账单", "Check your NonoAPI supplier balance")}>
        <p id="nonoapi-account-hint">{t("使用本人 NonoAPI 总供应商账号查询。登录验证成功后，选择号台即可立即绑定。验证通过的密码会加密保存，仅本人可在「我的账号」查看；管理员和其他会员看不到密码。", "Use your own NonoAPI supplier account. After sign-in is verified, choose a platform to link it immediately. The verified password is saved encrypted and visible only to you in My Account; administrators and other members never see it.")}</p>
        <input type="hidden" name="action" value="query" />
        <div className={css.queryFields}>
          <label>{t("NonoAPI 总供应商账号", "NonoAPI supplier account")}
            <input type="text" name="accountId" required maxLength={128}
              aria-describedby="nonoapi-account-hint" autoCapitalize="none" autoComplete="off" spellCheck={false} disabled={busy} />
          </label>
          <label>{t("NonoAPI 总供应商密码", "NonoAPI supplier password")}
            <input type="password" name="password" required maxLength={256}
              aria-describedby="nonoapi-account-hint" autoCapitalize="none" autoComplete="off" spellCheck={false} disabled={busy} />
          </label>
          <button type="submit" className="pf-btn pf-primary" disabled={busy}>
            {working === "query" ? t("查询中…", "Checking…") : t("查询未结算金额", "Check unsettled USD")}
          </button>
        </div>
      </form>
      <ExternalResult provider="nonoapi" english={english} summary={query.summary} previous={query.previous}
        pending={working === "query"} error={query.error} warning={query.warning} />
    </div>

    {query.proof && requests && stations.length > 0 && <div className={css.linkPanel}>
      <form className={css.bindRow} method="post" onSubmit={handleSubmit} aria-label={t("绑定到号台", "Link to a platform")}>
        <input type="hidden" name="action" value="submit" />
        <label>{t("号台", "Platform")}
          <select name="stationId" required value={chosen} onChange={event => setStationId(event.target.value)}
            aria-describedby="nonoapi-binding-hint" disabled={busy}>
            <option value="" disabled>{t("请选择号台", "Choose a platform")}</option>
            {stations.map(s => <option key={s.id} value={s.id}>{optionLabel(s)}</option>)}
          </select>
        </label>
        <button type="submit" className="pf-btn pf-primary" disabled={busy || !chosen}>
          {working === "submit" ? t("绑定中…", "Linking…") : active.has(chosen)
            ? t("更新绑定账号", "Update linked account") : t("立即绑定账号", "Link account now")}
        </button>
        <p id="nonoapi-binding-hint">{active.has(chosen)
          ? t("该号台已绑定账号。重新验证并提交后，会更新保存的账号和密码，绑定记录不变。本次验证 10 分钟内有效。", "This platform already has a linked account. Submitting another verified account updates the saved username and password without changing the link record. This verification is valid for 10 minutes.")
          : t("提交后立即完成绑定，无需管理员审核。本次验证 10 分钟内有效，过期请重新查询。", "Linking completes immediately without administrator review. This verification is valid for 10 minutes. Run the lookup again if it expires.")}</p>
      </form>
    </div>}
    {!stations.length && <p>{t("暂无已发布的号台，仍可单独查询。", "No published platforms yet. You can still check your balance.")}</p>}
    {notice && <FeedbackNotice tone={notice.error ? "error" : "success"} message={notice.text} />}

    <h3 id="nonoapi-applications" className={css.heading}>{t("我的NonoAPI 总供应商绑定记录", "My NonoAPI supplier links")}</h3>
    {requests === null ? <div className={css.retry}>
      <p role="alert">{t("暂时无法读取绑定记录，仍可单独查询。", "Could not load linked accounts. You can still check your balance.")}</p>
      {retry}
    </div> : !requests.length ? <p>{t("暂无NonoAPI 总供应商绑定记录。", "No NonoAPI supplier links yet.")}</p> : <ul className={css.list}>
      {requests.map(r => <li key={r.id}>
        <div className={css.account}>
          <StationMark stationId={r.stationId} name={r.stationName} size={18} />
          <strong>{r.stationName}</strong>
          <span>{t("绑定账号：", "Account: ")}<bdi>{r.accountId}</bdi></span>
        </div>
        <span className={css.status} data-status={r.status}>{statusLabels[r.status]}</span>
      </li>)}
    </ul>}
  </div>;
}

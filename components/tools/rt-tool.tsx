"use client";

import { useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n";
import { FeedbackNotice } from "@/components/feedback-popup";
import {
  RT_REDIRECT_URI,
  RT_TOKEN_URL,
  RT_USERINFO_URL,
  OUTPUT_FORMATS,
  buildAuthUrl,
  buildRecordPayload,
  parseCallbackInput,
  parseConverterInput,
  randomStateHex,
  safeFilename,
  type OutputFormat,
  type RecordItem,
} from "@/lib/rt-format";
import styles from "./toolbox.module.css";

type ResultFormat = "json_std" | "json_arr" | "json_full" | "combo";

const RESULT_FORMATS: ResultFormat[] = ["json_std", "json_arr", "json_full", "combo"];
const CLIENT_KEY = "pf.rt.client";

function download(filename: string, text: string) {
  const blob = new Blob([text], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function RtTool() {
  const { t } = useI18n();

  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [authUrl, setAuthUrl] = useState("");
  const [expectedState, setExpectedState] = useState("");
  const [callback, setCallback] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [refreshToken, setRefreshToken] = useState("");
  const [resultFormat, setResultFormat] = useState<ResultFormat>("json_std");
  const [notice, setNotice] = useState("");

  const [convInput, setConvInput] = useState("");
  const [convFormat, setConvFormat] = useState<OutputFormat>("json_std");
  const [convOutput, setConvOutput] = useState("");
  const [convHint, setConvHint] = useState("");
  const [convNotice, setConvNotice] = useState("");

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CLIENT_KEY) ?? "null") as { clientId?: string; clientSecret?: string } | null;
      if (saved && typeof saved.clientId === "string" && typeof saved.clientSecret === "string") {
        setClientId(saved.clientId.slice(0, 200));
        setClientSecret(saved.clientSecret.slice(0, 200));
      }
    } catch {
      // Ignore unreadable storage.
    }
  }, []);

  useEffect(() => {
    if (!clientId && !clientSecret) return;
    try {
      localStorage.setItem(CLIENT_KEY, JSON.stringify({ clientId, clientSecret }));
    } catch {
      // Storage may be blocked.
    }
  }, [clientId, clientSecret]);

  function makeAuthUrl() {
    if (!clientId.trim()) {
      setError(t("请先填写 Google OAuth 客户端 ID。", "Enter your Google OAuth client ID first."));
      return "";
    }
    const state = randomStateHex(16);
    const url = buildAuthUrl(clientId, state);
    setExpectedState(state);
    setAuthUrl(url);
    setError("");
    return url;
  }

  async function copy(text: string, label: string) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setNotice(t(`已复制${label}`, `${label} copied`));
    } catch {
      setNotice(t("无法写入剪贴板，请手动选择复制。", "Clipboard unavailable. Select and copy manually."));
    }
    window.setTimeout(() => setNotice(""), 2200);
  }

  async function copyAuth() {
    const url = authUrl || makeAuthUrl();
    if (url) await copy(url, t("授权链接", "Auth link"));
  }

  async function exchange() {
    setError("");
    if (!clientId.trim() || !clientSecret.trim()) {
      setError(t("请先填写客户端 ID 和客户端密钥。", "Enter the client ID and client secret first."));
      return;
    }
    const raw = callback.trim();
    if (!raw) {
      setError(t("请先粘贴 localhost 回调链接或授权码 (code)", "Paste the localhost callback link or the authorization code first"));
      return;
    }
    const parsed = parseCallbackInput(raw);
    if (parsed.error) {
      setError(t(`Google 授权返回错误：${parsed.error}`, `Google returned an error: ${parsed.error}`));
      return;
    }
    if (!parsed.code) {
      setError(t("未在输入内容中找到 code 参数，请确认复制了包含 code= 的完整地址", "No code parameter found. Make sure the full URL with code= was copied"));
      return;
    }
    if (expectedState && parsed.urlState && parsed.urlState !== expectedState) {
      setError(t("校验失败：回调中的 state 与当前生成的授权链接不匹配，请重新生成链接后再试", "State mismatch: the callback does not match the generated link. Generate a new link and retry"));
      return;
    }
    setBusy(true);
    try {
      const tokenRes = await fetch(RT_TOKEN_URL, {
        method: "POST",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: clientId.trim(),
          client_secret: clientSecret.trim(),
          code: parsed.code,
          redirect_uri: RT_REDIRECT_URI,
          grant_type: "authorization_code",
        }),
      });
      const tokenData: { refresh_token?: string; access_token?: string; error?: string; error_description?: string } =
        await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok) {
        const desc = tokenData.error_description || tokenData.error || `HTTP ${tokenRes.status}`;
        throw new Error(t(`换取 Token 失败：${desc}（请确保授权码未过期且未重复使用）`, `Token exchange failed: ${desc} (make sure the code is fresh and unused)`));
      }
      if (!tokenData.refresh_token) {
        throw new Error(t("Google 未返回 refresh_token，请使用步骤 1 重新生成带 consent 的授权链接后再试", "Google returned no refresh_token. Regenerate the consent link in step 1 and retry"));
      }
      let accountEmail = "";
      if (tokenData.access_token) {
        try {
          const info = await fetch(RT_USERINFO_URL, {
            credentials: "omit",
            referrerPolicy: "no-referrer",
            headers: { Authorization: `Bearer ${tokenData.access_token}` },
          });
          if (info.ok) {
            const json = (await info.json().catch(() => ({}))) as { email?: string };
            if (json?.email) accountEmail = json.email;
          }
        } catch {
          // Email is optional; the token is still shown.
        }
      }
      setEmail(accountEmail);
      setRefreshToken(tokenData.refresh_token);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("提取失败，请检查网络后重试", "Extraction failed. Check the network and retry"));
    } finally {
      setBusy(false);
    }
  }

  const formatted = useMemo(() => {
    if (!refreshToken) return "";
    const items: RecordItem[] = [{ email, refresh_token: refreshToken }];
    return buildRecordPayload(items, resultFormat, { clientId: clientId.trim(), clientSecret: clientSecret.trim() });
  }, [email, refreshToken, resultFormat, clientId, clientSecret]);

  function reset() {
    setCallback("");
    setError("");
    setExpectedState("");
    setAuthUrl("");
    setEmail("");
    setRefreshToken("");
  }

  function convert() {
    const items = parseConverterInput(convInput);
    if (!items.length) {
      setConvOutput("");
      setConvHint("");
      setError(t("请先在转换输入框粘贴 1//... 或 JSON 数据", "Paste 1//... or JSON data into the converter first"));
      return;
    }
    setError("");
    setConvOutput(buildRecordPayload(items, convFormat, { clientId: clientId.trim(), clientSecret: clientSecret.trim() }));
    setConvHint(t(`已识别并转换 ${items.length} 条记录（纯本地转换，未发送任何网络请求）`, `${items.length} record(s) converted locally. No network request was made.`));
  }

  const resultFormatLabels: Record<ResultFormat, string> = {
    json_std: t("标准 JSON", "Standard JSON"),
    json_arr: t("数组 JSON", "Array JSON"),
    json_full: t("完整 OAuth JSON", "Full OAuth JSON"),
    combo: t("邮箱----RT", "email----RT"),
  };

  const outputFormatLabels: Record<OutputFormat, string> = {
    json_std: t("转为：标准 JSON（email + refresh_token）", "To: standard JSON (email + refresh_token)"),
    json_arr: t("转为：数组 JSON（批量导入）", "To: array JSON (batch import)"),
    json_full: t("转为：完整 OAuth JSON（含 client_id / client_secret）", "To: full OAuth JSON (with client_id / client_secret)"),
    rt_lines: t("转为：纯 1// 格式（每行一个）", "To: plain 1// lines (one per line)"),
    combo_lines: t("转为：邮箱----RT（每行一个）", "To: email----RT (one per line)"),
  };

  return <div className={styles.stack}>
    <section className={styles.card}>
      <div className={styles.row}>
        <h2>{t("① 你的 Google OAuth 客户端", "1. Your Google OAuth client")}</h2>
        <span className={styles.badge}>{t("仅存本机", "Stored locally")}</span>
      </div>
      <p>{t("本站不提供任何 Google 凭据。请在 Google Cloud Console 创建「桌面应用」类型的 OAuth 客户端，回调地址填 http://localhost:8045/auth/callback，把 client_id 和 client_secret 填在下面（只保存在本浏览器 localStorage）。", "This site ships no Google credentials. Create a Desktop-app OAuth client in Google Cloud Console with redirect http://localhost:8045/auth/callback, then paste its client_id and client_secret below (kept only in this browser's localStorage).")}</p>
      <div className={styles.fields}>
        <label>{t("客户端 ID（client_id）", "Client ID")}
          <input value={clientId} onChange={event => setClientId(event.target.value)} spellCheck={false} autoComplete="off"
            placeholder={t("粘贴你的 client_id", "Paste your client_id")} />
        </label>
        <label>{t("客户端密钥（client_secret）", "Client secret")}
          <input type="password" value={clientSecret} onChange={event => setClientSecret(event.target.value)} spellCheck={false} autoComplete="off"
            placeholder={t("粘贴你的 client_secret", "Paste your client_secret")} />
        </label>
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.primary} onClick={() => { const url = makeAuthUrl(); if (url) window.open(url, "_blank", "noopener,noreferrer"); }}>{t("打开 Google 授权", "Open Google authorization")}</button>
        <button type="button" className={styles.secondary} onClick={copyAuth}>{t("复制授权链接", "Copy link")}</button>
      </div>
      {authUrl && <pre className={styles.code}>{authUrl}</pre>}
      <p>{t("回调地址：", "Redirect URI: ")}<code>{RT_REDIRECT_URI}</code></p>
    </section>

    <section className={styles.card}>
      <h2>{t("② 粘贴授权回调", "2. Paste the callback")}</h2>
      <p>{t("回调链接含敏感信息，请勿截图或转发。", "The callback link is sensitive. Do not screenshot or share it.")}</p>
      <textarea className={styles.textarea} value={callback} onChange={event => setCallback(event.target.value)}
        spellCheck={false} autoComplete="off" aria-label={t("授权回调链接或授权码", "Callback link or authorization code")}
        placeholder={t("粘贴回调链接或授权码", "Paste the callback link or authorization code")} />
      <details className={styles.help}>
        <summary>{t("回调页提示「无法访问此网站」？", "Callback page says the site can't be reached?")}</summary>
        <p>{t("本地回调页打不开是正常的，请核对地址栏是否以 http://localhost:8045/auth/callback 开头，然后整条复制回来。", "The local callback page is expected to fail. Make sure the address starts with http://localhost:8045/auth/callback and copy the whole URL back.")}</p>
      </details>
      <div className={styles.actions}>
        <button type="button" className={styles.primary} disabled={busy} onClick={exchange}>{busy ? t("正在直连 Google 提取…", "Extracting from Google…") : t("提取 Refresh Token", "Extract refresh token")}</button>
        <button type="button" className={styles.secondary} onClick={reset}>{t("清空重置", "Reset")}</button>
      </div>
      {error && <FeedbackNotice tone="error" message={error} />}
    </section>

    {refreshToken && <section className={styles.card}>
      <div className={styles.row}>
        <h2>{t("③ 提取结果（仅保存在当前页面内存）", "3. Result (kept in page memory only)")}</h2>
      </div>
      <dl className={styles.metrics}>
        <div>
          <dt>{t("Google 账号邮箱", "Google account")}</dt>
          <dd>{email || t("未获取到邮箱", "Email unavailable")}</dd>
        </div>
        <div>
          <dt>Refresh Token</dt>
          <dd className={styles.mono}>{refreshToken}</dd>
        </div>
      </dl>
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} onClick={() => copy(email, t("邮箱", "email"))}>{t("复制邮箱", "Copy email")}</button>
        <button type="button" className={styles.secondary} onClick={() => copy(refreshToken, "Refresh Token")}>{t("复制 RT", "Copy RT")}</button>
        <button type="button" className={styles.secondary} onClick={() => copy(email ? `${email}----${refreshToken}` : refreshToken, t("邮箱----RT", "email----RT"))}>{t("复制 邮箱----RT", "Copy email----RT")}</button>
      </div>
      <div className={styles.formatTabs} role="tablist" aria-label={t("输出格式", "Output format")}>
        {RESULT_FORMATS.map(item => <button type="button" key={item} role="tab" aria-selected={resultFormat === item}
          onClick={() => setResultFormat(item)}>{resultFormatLabels[item]}</button>)}
      </div>
      <textarea className={styles.textarea} readOnly value={formatted} aria-label={t("格式化结果", "Formatted result")} />
      <div className={styles.actions}>
        <button type="button" className={styles.primary} onClick={() => copy(formatted, t("当前格式内容", "current format"))}>{t("复制当前格式", "Copy current format")}</button>
        <button type="button" className={styles.secondary} onClick={() => { if (!formatted) return; const fmt = resultFormat === "combo" ? "json_std" : resultFormat; download(safeFilename(email), buildRecordPayload([{ email, refresh_token: refreshToken }], fmt, { clientId: clientId.trim(), clientSecret: clientSecret.trim() })); }}>{t("下载 .json", "Download .json")}</button>
      </div>
      {notice && <FeedbackNotice tone={/失败|错误/.test(notice) ? "error" : "success"} message={notice} />}
    </section>}

    <section className={styles.card}>
      <div className={styles.row}>
        <h2>{t("批量格式转换（1// ⇄ JSON）", "Batch converter (1// ⇄ JSON)")}</h2>
        <span className={styles.badge}>{t("纯本地", "Local only")}</span>
      </div>
      <p>{t("支持单条或多行 1//...、邮箱----1//...、邮箱,1//... 与 JSON 对象/数组互转，不会发送任何网络请求。", "Convert one or many lines of 1//..., email----1//..., email,1//... or JSON objects/arrays. Nothing is sent over the network.")}</p>
      <textarea className={styles.textarea} value={convInput} onChange={event => setConvInput(event.target.value)} spellCheck={false}
        aria-label={t("转换输入", "Converter input")}
        placeholder={t("粘贴 1//...、邮箱----1//...（每行一条），或粘贴 JSON 对象/数组", "Paste 1//..., email----1//... (one per line) or a JSON object/array")} />
      <div className={styles.actions}>
        <label className={styles.inlineField}>
          <span>{t("输出格式", "Output format")}</span>
          <select value={convFormat} onChange={event => setConvFormat(event.target.value as OutputFormat)}>
            {OUTPUT_FORMATS.map(item => <option key={item} value={item}>{outputFormatLabels[item]}</option>)}
          </select>
        </label>
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.primary} onClick={convert}>{t("一键转换", "Convert")}</button>
        <button type="button" className={styles.secondary} onClick={() => { setConvInput(""); setConvOutput(""); setConvHint(""); }}>{t("清空", "Clear")}</button>
      </div>
      {convHint && <p role="status">{convHint}</p>}
      <textarea className={styles.textarea} readOnly value={convOutput} aria-label={t("转换结果", "Converter output")}
        placeholder={t("转换结果将显示在这里…", "Converted output appears here…")} />
      <div className={styles.actions}>
        <button type="button" className={styles.primary} onClick={() => copy(convOutput, t("转换结果", "converted output"))}>{t("复制结果", "Copy result")}</button>
        <button type="button" className={styles.secondary} disabled={!convOutput.trim()} onClick={() => {
          const value = convOutput.trim();
          if (!value) return;
          let jsonText = value;
          if (convFormat === "rt_lines" || convFormat === "combo_lines") {
            jsonText = buildRecordPayload(parseConverterInput(convInput), "json_arr", { clientId: clientId.trim(), clientSecret: clientSecret.trim() });
          }
          download("pf-refresh-tokens.json", jsonText);
        }}>{t("下载 .json", "Download .json")}</button>
      </div>
      {convNotice && <FeedbackNotice tone={/失败|错误/.test(convNotice) ? "error" : "success"} message={convNotice} />}
    </section>

    <section className={styles.card}>
      <h2>{t("注意", "Notes")}</h2>
      <p>{t("仅处理本人有权操作的账号。授权码、回调链接与 Refresh Token 只在本页面内存中处理，请及时清理剪贴板与下载文件。", "Only use accounts you are allowed to manage. Codes, callback links and refresh tokens stay in this page's memory; clear your clipboard and downloaded files afterwards.")}</p>
    </section>
  </div>;
}

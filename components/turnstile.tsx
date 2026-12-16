"use client";

import { useEffect, useRef, useState } from "react";
import type { TurnstileAction } from "@/lib/turnstile";
import { useI18n } from "./i18n";
import styles from "./turnstile.module.css";

type TurnstileProps = {
  siteKey: string;
  action: TurnstileAction;
  onToken?: (value: string) => void;
  resetKey?: number;
};

type TurnstileApi = {
  render(host: HTMLElement, options: {
    sitekey: string;
    action: TurnstileAction;
    language: string;
    size: "compact" | "flexible";
    "response-field": false;
    retry: "never";
    callback: (token: string) => void;
    "error-callback": () => boolean;
    "expired-callback": () => void;
    "timeout-callback": () => void;
    "unsupported-callback": () => void;
  }): string | undefined;
  remove(id: string): void;
};

let loading: Promise<TurnstileApi> | undefined;

function loadTurnstile(): Promise<TurnstileApi> {
  const browser = window as Window & { turnstile?: TurnstileApi };
  if (browser.turnstile) return Promise.resolve(browser.turnstile);
  if (loading) return loading;

  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    const nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce;
    if (nonce) script.nonce = nonce;
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    const timer = window.setTimeout(fail, 15_000);
    function fail() {
      window.clearTimeout(timer);
      script.remove();
      reject(new Error("Turnstile unavailable"));
    }
    script.onerror = fail;
    script.onload = () => {
      window.clearTimeout(timer);
      if (browser.turnstile) resolve(browser.turnstile);
      else fail();
    };
    document.head.appendChild(script);
  }).finally(() => { loading = undefined; });
  return loading;
}

export function Turnstile({ siteKey, action, onToken, resetKey }: TurnstileProps) {
  const { locale, t } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const response = useRef<HTMLInputElement>(null);
  const listener = useRef(onToken);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => { listener.current = onToken; }, [onToken]);

  useEffect(() => {
    const container = host.current!;
    const input = response.current!;
    let active = true;
    let removeWidget: (() => void) | undefined;
    function publish(value: string) {
      if (input.value === value) return;
      input.value = value;
      listener.current?.(value);
    }
    function fail() {
      if (!active) return;
      active = false;
      publish("");
      setStatus("failed");
    }

    setStatus("loading");
    loadTurnstile().then(api => {
      if (!active) return;
      const id = api.render(container, {
        sitekey: siteKey, action, language: locale === "en" ? "en" : "zh-cn",
        size: container.clientWidth < 300 ? "compact" : "flexible",
        "response-field": false, retry: "never",
        callback: token => { if (active) publish(token); },
        "error-callback": () => { fail(); return true; },
        "expired-callback": fail,
        "timeout-callback": fail,
        "unsupported-callback": fail,
      });
      if (!id) return fail();
      removeWidget = () => api.remove(id);
      if (active) setStatus("ready");
    }).catch(fail);

    // Recreate on reset or language change; ignore late callbacks from the old instance.
    return () => {
      active = false;
      publish("");
      try { removeWidget?.(); } catch { /* Widget may already be detached. */ }
      container.replaceChildren();
    };
  }, [siteKey, action, locale, resetKey, attempt]);

  return <div className={styles.root}>
    <input ref={response} type="hidden" name="cf-turnstile-response" />
    <div ref={host} hidden={status === "failed"} />
    {status === "loading" && <span role="status">{t("正在加载安全验证…", "Loading security check…")}</span>}
    {status === "failed" && <div className={styles.error} role="alert">
      <span>{t("安全验证未完成。", "Security check incomplete.")}</span>
      <button type="button" onClick={() => { setStatus("loading"); setAttempt(n => n + 1); }}>
        {t("重试", "Retry")}
      </button>
    </div>}
  </div>;
}

"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useI18n } from "./i18n";
import styles from "./feedback-popup.module.css";

export type FeedbackTone = "success" | "error" | "warning" | "info";

export interface FeedbackPayload {
  tone?: FeedbackTone;
  title?: string;
  message: string;
}

interface QueuedFeedback {
  id: number;
  tone: FeedbackTone;
  title?: string;
  message: string;
}

const FEEDBACK_EVENT = "pf:feedback-popup";
let nextFeedbackId = 1;

export function showFeedback(payload: FeedbackPayload | string) {
  if (typeof window === "undefined") return;
  const normalized: FeedbackPayload = typeof payload === "string"
    ? { tone: "info", message: payload }
    : payload;
  const text = normalized.message.trim();
  if (!text) return;
  window.dispatchEvent(
    new CustomEvent<FeedbackPayload>(FEEDBACK_EVENT, {
      detail: { ...normalized, message: text },
    }),
  );
}

function ToneIcon({ tone }: { tone: FeedbackTone }) {
  if (tone === "success") {
    return (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 6 9 17l-5-5" />
      </svg>
    );
  }
  if (tone === "error") {
    return (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9.5" />
        <path d="M12 7.5v5.5" />
        <circle cx="12" cy="16.2" r="0.8" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (tone === "warning") {
    return (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10.3 3.9 1.8 18.4A2 2 0 0 0 3.5 21.4h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4.5" />
        <circle cx="12" cy="16.7" r="0.8" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 11v5.5" />
      <circle cx="12" cy="7.8" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [queue, setQueue] = useState<QueuedFeedback[]>([]);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descId = useId();
  const active = queue[0] ?? null;

  useEffect(() => {
    const onFeedback = (event: Event) => {
      const detail = (event as CustomEvent<FeedbackPayload>).detail;
      if (!detail?.message?.trim()) return;
      const tone: FeedbackTone = detail.tone ?? "info";
      const message = detail.message.trim();
      const title = detail.title?.trim() || undefined;
      setQueue((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.tone === tone && last.message === message && last.title === title) {
          return prev;
        }
        return [...prev, { id: nextFeedbackId++, tone, title, message }];
      });
    };
    window.addEventListener(FEEDBACK_EVENT, onFeedback);
    return () => window.removeEventListener(FEEDBACK_EVENT, onFeedback);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (active) {
      if (!dialog.open) {
        try {
          dialog.showModal();
        } catch {
          // Ignore if detached during route transition.
        }
      }
      requestAnimationFrame(() => confirmRef.current?.focus());
    } else if (dialog.open) {
      dialog.close();
    }
  }, [active]);

  const dismiss = useCallback(() => {
    setQueue((prev) => prev.slice(1));
  }, []);

  const defaultTitle = (tone: FeedbackTone) => {
    switch (tone) {
      case "success":
        return t("操作成功", "Success");
      case "error":
        return t("操作失败", "Action failed");
      case "warning":
        return t("提示", "Notice");
      default:
        return t("提示", "Notice");
    }
  };

  return (
    <>
      {children}
      <dialog
        ref={dialogRef}
        className={styles.dialog}
        role={active?.tone === "error" ? "alertdialog" : "dialog"}
        aria-labelledby={titleId}
        aria-describedby={descId}
        onCancel={(event) => {
          event.preventDefault();
          event.stopPropagation();
          dismiss();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            event.stopPropagation();
            dismiss();
          }
        }}
      >
        {active && (
          <div className={styles.sheet}>
            <button
              type="button"
              className={styles.closeBtn}
              aria-label={t("关闭提示", "Close")}
              onClick={dismiss}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
            <span className={styles.iconBadge} data-tone={active.tone} aria-hidden="true">
              <ToneIcon tone={active.tone} />
            </span>
            <h2 id={titleId} className={styles.title}>
              {active.title ?? defaultTitle(active.tone)}
            </h2>
            <p id={descId} className={styles.message}>
              {active.message}
            </p>
            <div className={styles.actions}>
              <button
                ref={confirmRef}
                type="button"
                className={styles.confirmBtn}
                data-tone={active.tone}
                onClick={dismiss}
              >
                {t("知道了", "OK")}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}

/**
 * Declarative bridge component usable in both Server and Client Components.
 * Displays the message in the global centered feedback popup and optionally strips
 * flash query parameters from the URL so refreshing does not replay stale alerts.
 */
export function FeedbackNotice({
  tone = "success",
  message,
  title,
  clearParams,
  triggerKey,
}: {
  tone?: FeedbackTone;
  message: string | null | undefined;
  title?: string;
  clearParams?: string[];
  triggerKey?: string | number;
}) {
  const cleanKey = clearParams?.join(",") ?? "";
  const lastFired = useRef<string>("");

  useEffect(() => {
    const text = message?.trim();
    if (!text) {
      lastFired.current = "";
      return;
    }
    const token = `${tone}::${title ?? ""}::${text}::${triggerKey ?? ""}`;
    if (lastFired.current === token) return;
    lastFired.current = token;

    showFeedback({ tone, title, message: text });

    if (cleanKey && typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        let changed = false;
        for (const param of cleanKey.split(",")) {
          if (param && url.searchParams.has(param)) {
            url.searchParams.delete(param);
            changed = true;
          }
        }
        if (changed) {
          const search = url.searchParams.toString();
          const next = `${url.pathname}${search ? `?${search}` : ""}${url.hash}`;
          window.history.replaceState(window.history.state, "", next);
        }
      } catch {
        // Ignore URL cleanup errors.
      }
    }
  }, [tone, title, message, cleanKey, triggerKey]);

  if (!message?.trim()) return null;
  return (
    <span className={styles.srOnly} role={tone === "error" ? "alert" : "status"}>
      {message}
    </span>
  );
}

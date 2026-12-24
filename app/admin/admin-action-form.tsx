"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import { useI18n } from "@/components/i18n";
import { showFeedback } from "@/components/feedback-popup";
import styles from "./admin.module.css";

export interface AdminActionResult {
  redirectTo?: string;
  error?: string;
  scroll?: boolean;
  seq?: number;
}

const AdminFormPendingContext = createContext(false);

export function useAdminFormPending(): boolean {
  return useContext(AdminFormPendingContext);
}

const unsafePath = /^\/\/|[\\\u0000-\u001f\u007f]/;

function localRedirect(target: string): URL | null {
  if (typeof target !== "string" || !target.startsWith("/") || unsafePath.test(target)) return null;
  try {
    const url = new URL(target, window.location.origin);
    // Normalizing dot segments can leave a protocol-relative path.
    if (url.origin !== window.location.origin || unsafePath.test(decodeURIComponent(url.pathname))) return null;
    return url;
  } catch {
    return null;
  }
}

export function useAdminNavigate() {
  const router = useRouter();
  const [navPending, startNavTransition] = useTransition();

  const navigate = useCallback((target: string, scroll = false, onBeforeNavigate?: () => void) => {
    if (typeof window === "undefined") return false;
    const url = localRedirect(target);
    if (!url) return false;
    const href = `${url.pathname}${url.search}${url.hash}`;
    const sameRoute =
      url.pathname === window.location.pathname &&
      url.search === window.location.search;

    onBeforeNavigate?.();
    // React runs the transition callback immediately, but captures errors thrown inside it.
    let dispatched = false;
    startNavTransition(() => {
      try {
        if (sameRoute) {
          if (url.hash && url.hash !== window.location.hash) {
            window.history.replaceState(window.history.state, "", href);
          }
          router.refresh();
        } else {
          router.replace(href, { scroll });
        }
        dispatched = true;
      } catch (error) {
        unstable_rethrow(error);
      }
    });
    return dispatched;
  }, [router]);

  return { navigate, navPending };
}

/**
 * Watches a useActionState result containing `{ redirectTo, seq, scroll }` and
 * performs a seamless React transition navigation without triggering Next.js
 * RedirectErrorBoundary (which unmounts the whole page and flashes white).
 */
export function useAdminActionRedirect(
  state: Pick<AdminActionResult, "redirectTo" | "scroll" | "seq"> | null | undefined,
  onBeforeNavigate?: () => void,
) {
  const { navigate, navPending } = useAdminNavigate();
  const handledRef = useRef<string>("");

  useEffect(() => {
    const target = state?.redirectTo;
    if (!target) return;
    const token = `${state?.seq ?? 0}::${target}`;
    if (handledRef.current === token) return;
    handledRef.current = token;
    navigate(target, state?.scroll ?? false, onBeforeNavigate);
  }, [state?.redirectTo, state?.seq, state?.scroll, navigate, onBeforeNavigate]);

  return navPending;
}

type ServerFormAction = (formData: FormData) => Promise<AdminActionResult | void>;

interface AdminActionFormProps {
  action: ServerFormAction;
  actionsByButton?: Record<string, ServerFormAction>;
  id?: string;
  className?: string;
  scrollOnRedirect?: boolean;
  resetOnSuccess?: boolean;
  children: ReactNode;
}

export function AdminActionForm({
  action,
  actionsByButton,
  id,
  className,
  scrollOnRedirect = false,
  resetOnSuccess = false,
  children,
}: AdminActionFormProps) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const { navigate, navPending } = useAdminNavigate();
  const [actionPending, startActionTransition] = useTransition();
  const pending = actionPending || navPending;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as
      | HTMLButtonElement
      | HTMLInputElement
      | null;
    const actionKey = submitter?.dataset?.actionKey;
    const runner = (actionKey && actionsByButton?.[actionKey]) || action;

    setFailed(false);
    startActionTransition(async () => {
      try {
        const formData = new FormData(form, submitter ?? undefined);
        const result = await runner(formData);
        const dispatched = result?.redirectTo !== undefined
          ? navigate(result.redirectTo, result.scroll ?? scrollOnRedirect)
          : !result?.error && navigate(window.location.pathname + window.location.search, false);
        if (!dispatched) {
          setFailed(true);
          showFeedback({
            tone: "error",
            message: t("无法确认提交结果，输入已保留。请核对后重试。", "Could not confirm the submission. Your input is still here. Check the result before retrying."),
          });
          return;
        }
        if (resetOnSuccess && !result?.error) form.reset();
      } catch (error) {
        unstable_rethrow(error);
        setFailed(true);
        showFeedback({
          tone: "error",
          message: t("无法确认提交结果，输入已保留。请核对后重试。", "Could not confirm the submission. Your input is still here. Check the result before retrying."),
        });
      }
    });
  }

  return (
    <AdminFormPendingContext.Provider value={pending}>
      <form id={id} className={className} onSubmit={onSubmit} aria-busy={pending}>
        {children}
      </form>
    </AdminFormPendingContext.Provider>
  );
}

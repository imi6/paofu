"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";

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

export function useAdminNavigate() {
  const router = useRouter();
  const [navPending, startNavTransition] = useTransition();

  const navigate = useCallback((target: string, scroll = false) => {
    if (typeof window === "undefined") return;
    let url: URL;
    try {
      url = new URL(target, window.location.origin);
    } catch {
      startNavTransition(() => {
        router.replace(target, { scroll });
      });
      return;
    }
    const sameRoute =
      url.pathname === window.location.pathname &&
      url.search === window.location.search;

    startNavTransition(() => {
      if (sameRoute) {
        if (url.hash && url.hash !== window.location.hash) {
          window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
        }
        router.refresh();
      } else {
        router.replace(target, { scroll });
      }
    });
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
    onBeforeNavigate?.();
    navigate(target, state?.scroll ?? false);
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
    const formData = new FormData(form, submitter ?? undefined);

    startActionTransition(async () => {
      const result = await runner(formData);
      if (result && typeof result === "object" && result.redirectTo) {
        if (resetOnSuccess && !result.error) form.reset();
        navigate(result.redirectTo, result.scroll ?? scrollOnRedirect);
        return;
      }
      if (resetOnSuccess && !result?.error) form.reset();
      navigate(window.location.pathname + window.location.search, false);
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

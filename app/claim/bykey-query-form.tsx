"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { ExternalResult } from "@/components/external-result";
import type { ExternalSummary } from "@/lib/external-summary";
import { queryMemberBykeyAction } from "./bykey-actions";
import css from "./binding.module.css";

export function BykeyQueryForm({ memberId, english, initial }: { memberId: string; english: boolean; initial: ExternalSummary | null }) {
  const t = (zh: string, en: string) => english ? en : zh;
  const [reading, setReading] = useState<{ result: ExternalSummary; warning?: string } | null>(null);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const passwordRef = useRef<HTMLInputElement>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    setError("");
    startTransition(async () => {
      try {
        const result = await queryMemberBykeyAction(memberId, data);
        if (!result.ok) {
          if (result.sessionChanged) { window.location.reload(); return; }
          setError(result.message);
          return;
        }
        passwordRef.current?.form?.reset();
        setReading(result);
      } catch {
        setError(t("量序查询失败，请稍后重试。", "The Liangxu query failed. Try again later."));
      }
    });
  }

  return (
    <div className={css.queryLayout} aria-busy={pending}>
      <div>
      <p id="member-bykey-hint">
        {t(
          "只查询本人账单，不创建绑定。直接请求量序，遇到 Cloudflare 验证时会自动过盾重试；账号和密码不保存。",
          "Check your own bills without linking an account. Liangxu is requested directly and a Cloudflare challenge is solved automatically; sign-in details are not saved.",
        )}
      </p>
      <form id="member-bykey-query" className={css.queryFields} method="post" autoComplete="off"
        aria-describedby="member-bykey-hint" onSubmit={submit}>
        <label>
          {t("量序账号", "Liangxu username")}
          <input id="member-bykey-username" name="username" type="text" required maxLength={128}
            autoCapitalize="none" spellCheck={false} autoComplete="off" disabled={pending} />
        </label>
        <label>
          {t("量序密码", "Liangxu password")}
          <input ref={passwordRef} id="member-bykey-password" name="password" type="password" required maxLength={256}
            autoCapitalize="none" spellCheck={false} autoComplete="off" disabled={pending} />
        </label>
        <button type="submit" className="pf-btn pf-primary" disabled={pending}>
          {pending ? t("正在核对账单…", "Checking bills…") : t("查询量序未结算", "Check Liangxu balance")}
        </button>
      </form>
      </div>
      <ExternalResult provider="bykey" summary={reading?.result ?? initial} english={english} pending={pending}
        error={error} warning={reading?.warning} previous={!reading || !!error || pending} />
    </div>
  );
}

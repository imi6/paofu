"use server";

import { headers } from "next/headers";
import { createPartnerApplication, PartnerApplicationError } from "@/lib/partner-applications";
import { admitPartnerApplication } from "@/lib/partner-rate-limit";
import { clientAddress } from "@/lib/request-body";
import { verifyTurnstile } from "@/lib/turnstile";

export type PartnerApplicationState = { ok: boolean; message: string; seq: number } | null;

export async function submitPartnerApplicationAction(
  _previous: PartnerApplicationState,
  formData: FormData,
): Promise<PartnerApplicationState> {
  const seq = Date.now();
  // Older client bundles may invoke the action with only the FormData payload.
  const payload: FormData | null =
    formData instanceof FormData
      ? formData
      : (_previous as unknown) instanceof FormData
        ? (_previous as unknown as FormData)
        : null;
  if (!payload) {
    return { ok: false, message: "提交失败，请刷新页面后重试。", seq };
  }
  const trap = payload.get("website");
  if (typeof trap === "string" && trap.trim()) {
    return { ok: true, message: "已收到合作工单，我们会尽快联系你。", seq };
  }
  const english = payload.get("locale") === "en";
  const ip = clientAddress(await headers());
  if (await admitPartnerApplication(ip) === "rate_limited") {
    return {
      ok: false,
      message: english
        ? "Too many submissions. Please try again later."
        : "提交过于频繁，请稍后再试。",
      seq,
    };
  }
  if (!(await verifyTurnstile(payload.get("cf-turnstile-response"), "partner_application", ip))) {
    return {
      ok: false,
      message: english
        ? "Security check failed. Complete the verification and try again."
        : "安全验证未通过，请重新完成验证后再试。",
      seq,
    };
  }
  try {
    await createPartnerApplication({
      teamName: typeof payload.get("teamName") === "string" ? String(payload.get("teamName")) : "",
      contactMethod: typeof payload.get("contactMethod") === "string" ? String(payload.get("contactMethod")) : "",
      contactAccount: typeof payload.get("contactAccount") === "string" ? String(payload.get("contactAccount")) : "",
      tracks: payload.getAll("tracks").filter((item): item is string => typeof item === "string"),
      details: typeof payload.get("details") === "string" ? String(payload.get("details")) : "",
    });
    return {
      ok: true,
      message: english
        ? "Partnership ticket submitted. We will contact you soon."
        : "合作工单已提交，我们会尽快联系你。",
      seq,
    };
  } catch (error) {
    if (error instanceof PartnerApplicationError) {
      return { ok: false, message: english ? error.en : error.zh, seq };
    }
    return {
      ok: false,
      message: english ? "Could not submit the ticket. Try again later." : "提交失败，请稍后重试。",
      seq,
    };
  }
}

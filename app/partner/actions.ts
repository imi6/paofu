"use server";

import { createPartnerApplication, PartnerApplicationError } from "@/lib/partner-applications";

export type PartnerApplicationState = { ok: boolean; message: string; seq: number } | null;

export async function submitPartnerApplicationAction(
  _previous: PartnerApplicationState,
  formData: FormData,
): Promise<PartnerApplicationState> {
  const seq = Date.now();
  const trap = formData.get("website");
  if (typeof trap === "string" && trap.trim()) {
    return { ok: true, message: "已收到合作工单，我们会尽快联系你。", seq };
  }
  const english = formData.get("locale") === "en";
  try {
    await createPartnerApplication({
      teamName: typeof formData.get("teamName") === "string" ? String(formData.get("teamName")) : "",
      contactMethod: typeof formData.get("contactMethod") === "string" ? String(formData.get("contactMethod")) : "",
      contactAccount: typeof formData.get("contactAccount") === "string" ? String(formData.get("contactAccount")) : "",
      tracks: formData.getAll("tracks").filter((item): item is string => typeof item === "string"),
      details: typeof formData.get("details") === "string" ? String(formData.get("details")) : "",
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

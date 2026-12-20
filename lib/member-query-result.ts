import "server-only";
import { revalidatePath } from "next/cache";
import { saveSnapshot } from "./external-snapshots";
import type { ExternalSummary } from "./external-summary";

// A valid reading remains useful even if history is temporarily unavailable.
export async function rememberReading(memberId: string, summary: ExternalSummary, t: (zh: string, en: string) => string) {
  try {
    await saveSnapshot(memberId, summary);
  } catch {
    return { warning: t("本次查询成功，但未能保存摘要。离开页面后可能仍显示上次记录。", "The lookup succeeded, but the summary could not be saved. You may see the previous result when you return.") };
  }
  revalidatePath("/me");
  return {};
}

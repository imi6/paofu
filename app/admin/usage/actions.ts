"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { DataValidationError, VersionConflictError } from "@/lib/db";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { closeUsageBill } from "@/lib/usage-billing";
import { createMeter, reviewMeter, stopMeter, syncMeter } from "@/lib/usage-meters";

function invalid(): never {
  throw new DataValidationError("表单不完整，请刷新后重试。");
}

function parseChoice(text: string) {
  let ids: unknown;
  try { ids = JSON.parse(text); } catch { invalid(); }
  if (!Array.isArray(ids) || ids.length !== 3 || !ids.every(id => typeof id === "string" && id && id.length <= 128)) invalid();
  const [memberId, stationId, quoteId] = ids;
  return { memberId, stationId, quoteId };
}

export interface UsageActionState {
  error: string;
  redirectTo?: string;
  scroll?: boolean;
  seq?: number;
}

export async function usageAction(_previous: UsageActionState, form: FormData): Promise<UsageActionState> {
  const target = await adminAccessRedirect();
  if (target) {
    return { error: "", redirectTo: target, scroll: true, seq: Date.now() };
  }
  const adminPath = await getRequestAdminPath();

  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  const action = field("action");
  const actor = process.env.ADMIN_USERNAME?.trim() || "管理员";
  const path = `${adminPath}/usage`;
  try {
    if (action === "create") {
      const source = field("source");
      if (source !== "manual" && source !== "agentdata") invalid();
      await createMeter({
        ...parseChoice(field("choice")), source, accountId: field("accountId"),
        tiers: field("tiers"), initial: source === "manual" ? field("initial") : "",
      }, actor);
    } else {
      const meterId = field("meterId");
      if (!meterId || meterId.length > 36) invalid();
      if (action === "bill") {
        const day = field("day");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) invalid();
        await closeUsageBill(meterId, day);
      } else {
        const revision = Number(field("revision"));
        if (!Number.isSafeInteger(revision) || revision < 1) invalid();
        const manualValue = field("manualValue") || undefined;
        if (action === "sync") await syncMeter(meterId, manualValue, revision);
        else if (action === "stop") await stopMeter(meterId, manualValue, revision);
        else if (action === "review") await reviewMeter(meterId, revision, field("finalValue"), field("note"), actor);
        else invalid();
      }
    }
  } catch (error) {
    // An unsuccessful capture may still commit a review flag and a new revision.
    revalidatePath("/admin/usage");
    revalidatePath(path);
    revalidatePath("/bills");
    return {
      error: error instanceof DataValidationError || error instanceof VersionConflictError
        ? error.message : "保存失败，请刷新后重试。",
      seq: Date.now(),
    };
  }
  revalidatePath("/admin/usage");
  revalidatePath(path);
  revalidatePath("/bills");
  revalidatePath(`${adminPath}/billing`);
  revalidatePath(`${adminPath}/stations`);
  return { error: "", redirectTo: `${path}?saved=${action}`, scroll: false, seq: Date.now() };
}

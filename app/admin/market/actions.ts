"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { adminAccessRedirect } from "@/lib/admin-access";
import { DataValidationError, getPublicStation, VersionConflictError } from "../../../lib/db";
import { getI18n } from "@/lib/i18n-server";
import { publishNotice, saveModelDirectory, saveRate, withdrawNotice } from "../../../lib/market-admin";
import { cancelSchedule, createSchedule, ScheduleValidationError } from "@/lib/quote-schedule";
import { getRequestAdminPath } from "../../../lib/request-admin-path";

function text(value: FormDataEntryValue | null): string {
  if (typeof value !== "string") throw new DataValidationError("表单内容不完整，请刷新后重试。");
  return value;
}

async function saveModels(stationId: string, data: FormData) {
  const names = data.getAll("name");
  const formats = data.getAll("formats");
  const revision = text(data.get("revision"));
  if (!/^\d+$/.test(revision) || names.length !== formats.length || String(names.length) !== data.get("count")) {
    throw new DataValidationError("目录数据不完整，请刷新后重试。");
  }
  const models = names.map((name, index) => ({
    name: text(name),
    formats: text(formats[index]).split(/[,，、;；]/).map((item) => item.trim()).filter(Boolean),
  }));
  await saveModelDirectory(stationId, models, Number(revision));
}

export interface SaveMarketState {
  error: string;
  redirectTo?: string;
  scroll?: boolean;
  seq?: number;
}

export async function saveMarketAction(_state: SaveMarketState, data: FormData): Promise<SaveMarketState> {
  const target = await adminAccessRedirect();
  if (target) {
    return { error: "", redirectTo: target, scroll: true, seq: Date.now() };
  }
  const adminPath = await getRequestAdminPath();

  let stationId: string;
  let action: string;
  let noticeId: string | undefined;
  try {
    stationId = text(data.get("stationId"));
    action = text(data.get("action"));
    switch (action) {
      case "publish":
        noticeId = await publishNotice(stationId, text(data.get("title")), text(data.get("body")), text(data.get("publishedAt")));
        break;
      case "withdraw":
        noticeId = text(data.get("noticeId"));
        await withdrawNotice(stationId, noticeId);
        break;
      case "models":
        await saveModels(stationId, data);
        break;
      case "rate":
        await saveRate(text(data.get("rate")));
        break;
      default:
        throw new DataValidationError("操作无效，请刷新后重试。");
    }
  } catch (error) {
    return { error: error instanceof DataValidationError || error instanceof VersionConflictError
      ? error.message : "保存失败，请刷新后重试。" };
  }
  revalidatePath("/");
  let destination: string;
  if (noticeId) {
    revalidatePath("/updates");
    revalidatePath(`/updates/${encodeURIComponent(noticeId)}`);
    revalidatePath("/platforms");
    revalidatePath(`/stations/${encodeURIComponent(stationId)}`);
    revalidatePath("/admin/announcements");
    revalidatePath(adminPath + "/announcements");
    const params = new URLSearchParams({ station: stationId, saved: action });
    destination = `${adminPath}/announcements?${params}#notices`;
  } else {
    revalidatePath("/admin/market");
    const params = new URLSearchParams({ saved: action });
    if (stationId) params.set("station", stationId);
    destination = `${adminPath}/market?${params}#${action}`;
  }
  return { error: "", redirectTo: destination, scroll: false, seq: Date.now() };
}

async function saveSchedule(data: FormData, operation: "create" | "cancel"): Promise<SaveMarketState> {
  const target = await adminAccessRedirect();
  if (target) return { error: "", redirectTo: target, scroll: true, seq: Date.now() };
  const adminPath = await getRequestAdminPath();
  const actor = process.env.ADMIN_USERNAME?.trim() || "管理员";
  let stationId: string;
  try {
    stationId = text(data.get("stationId"));
    if (operation === "create") {
      const tier = text(data.get("tier"));
      const station = await getPublicStation(stationId);
      if (!station) throw new DataValidationError("该号台不存在或尚未发布。");
      const quote = station.quotes.find(({ label, unitText }) => JSON.stringify([label, unitText]) === tier);
      if (!quote) throw new VersionConflictError();
      await createSchedule({
        stationId, label: quote.label, unitText: quote.unitText, actor,
        amount: text(data.get("amount")), effectiveDate: text(data.get("effectiveDate")), note: text(data.get("note") ?? ""),
      });
    } else {
      await cancelSchedule(text(data.get("scheduleId")), actor);
    }
  } catch (error) {
    if (error instanceof ScheduleValidationError) {
      const { t } = await getI18n();
      return { error: t(error.message, error.english) };
    }
    return { error: error instanceof DataValidationError || error instanceof VersionConflictError
      ? error.message : "保存失败，请刷新后重试。" };
  }

  revalidatePath("/");
  revalidatePath(`/stations/${encodeURIComponent(stationId)}`);
  revalidatePath("/admin/market");
  const params = new URLSearchParams({ station: stationId, saved: "schedules" });
  // Revalidation removes the canceled row, so its client redirect hook may already be gone.
  redirect(`${adminPath}/market?${params}#schedules`);
}

export async function createScheduleAction(_state: SaveMarketState, data: FormData): Promise<SaveMarketState> {
  return saveSchedule(data, "create");
}

export async function cancelScheduleAction(_state: SaveMarketState, data: FormData): Promise<SaveMarketState> {
  return saveSchedule(data, "cancel");
}

"use server";

import { revalidatePath } from "next/cache";
import { hasAdminSession } from "../../../lib/auth";
import { DataValidationError, VersionConflictError } from "../../../lib/db";
import { publishNotice, saveModelDirectory, saveRate, withdrawNotice } from "../../../lib/market-admin";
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
  const adminPath = await getRequestAdminPath();
  if (!(await hasAdminSession())) {
    return { error: "", redirectTo: adminPath + "/login", scroll: true, seq: Date.now() };
  }

  let destination: string;
  try {
    const stationId = text(data.get("stationId"));
    const action = text(data.get("action"));
    let section: string;
    switch (action) {
      case "publish":
        await publishNotice(stationId, text(data.get("title")), text(data.get("body")), text(data.get("publishedAt")));
        section = "notices";
        break;
      case "withdraw":
        await withdrawNotice(stationId, text(data.get("noticeId")));
        section = "notices";
        break;
      case "models":
        await saveModels(stationId, data);
        section = "models";
        break;
      case "rate":
        await saveRate(text(data.get("rate")));
        section = "rate";
        break;
      default:
        throw new DataValidationError("操作无效，请刷新后重试。");
    }
    const params = new URLSearchParams({ saved: action });
    if (stationId) params.set("station", stationId);
    destination = `${adminPath}/market?${params}#${section}`;
  } catch (error) {
    return { error: error instanceof DataValidationError || error instanceof VersionConflictError
      ? error.message : "保存失败，请刷新后重试。" };
  }
  revalidatePath("/");
  revalidatePath("/admin/market");
  return { error: "", redirectTo: destination, scroll: false, seq: Date.now() };
}

"use server";

import { adminAccessRedirect } from "@/lib/admin-access";
import {
  clearSupplierCredentials,
  getSavedSupplierCredentials,
  saveSupplierCredentials,
  type SupplierCredentialsSummary,
} from "@/lib/admin-supplier-credentials";
import { BykeyError, bykeyErrorMessage, readBykeyBills, readBykeyUsage, type BykeyKnifeSummary, type BykeyUsageSummary } from "@/lib/bykey";
import { saveBykeyUsage } from "@/lib/bykey-usage";
import { persistBykeyAdminResult } from "@/lib/supplier-sync-worker";
import { YesCaptchaConfigError } from "@/lib/yescaptcha-config";
import { getYesCaptchaConfig } from "@/lib/yescaptcha-settings";

export type BykeyQueryResult =
  | { ok: true; result?: BykeyKnifeSummary; usage?: BykeyUsageSummary; saved?: SupplierCredentialsSummary; warning?: string }
  | { ok: false; message: string; redirectTo?: string; scroll?: boolean; seq?: number };

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export async function queryBykeyAction(formData: FormData): Promise<BykeyQueryResult> {
  const target = await adminAccessRedirect();
  if (target) return { ok: false, message: "", redirectTo: target, scroll: true, seq: Date.now() };
  const action = field(formData, "action") || "query";
  if (action === "save") {
    try {
      const saved = await saveSupplierCredentials("bykey", field(formData, "username"), field(formData, "password"));
      return { ok: true, saved };
    } catch (error) {
      const message = error instanceof Error && error.message.startsWith("请填写")
        ? error.message : "量序账号密码保存失败，请稍后重试。";
      return { ok: false, message };
    }
  }
  if (action === "clear") {
    try {
      await clearSupplierCredentials("bykey");
      return { ok: true, saved: { configured: false, usernameMasked: "", updatedAt: null } };
    } catch {
      return { ok: false, message: "删除已保存的量序账号失败，请稍后重试。" };
    }
  }
  if (action !== "query") return { ok: false, message: "请求操作无效。" };

  try {
    let username = field(formData, "username");
    let password = field(formData, "password");
    if (!username && !password) {
      const saved = await getSavedSupplierCredentials("bykey");
      if (!saved) return { ok: false, message: "还没有保存量序账号密码，请先填写并保存。" };
      username = saved.username;
      password = saved.password;
    } else if (!username || !password) {
      return { ok: false, message: "请同时填写量序账号和密码，或使用已保存的账号。" };
    }
    let config = null;
    try {
      config = await getYesCaptchaConfig();
    } catch (error) {
      if (!(error instanceof YesCaptchaConfigError)) throw error;
    }
    const result = await readBykeyBills(username, password, config);
    let warning: string | undefined;
    try {
      await persistBykeyAdminResult(result);
    } catch {
      // Never log database details: they may belong to encrypted supplier records.
      console.warn("Liangxu query save failed");
      warning = "量序数据已拉取，但保存到数据库失败，请稍后重试。";
    }
    // Per-person usage is a separate upstream endpoint from bills; fetch and store it on
    // manual queries too so the person list is refreshed without waiting for the worker.
    let usage: BykeyUsageSummary | undefined;
    try {
      usage = await readBykeyUsage(username, password, config);
      try {
        await saveBykeyUsage(usage, username);
      } catch {
        console.warn("Liangxu usage save failed");
        warning = warning ?? "量序按人用量已拉取，但保存到数据库失败，请稍后重试。";
      }
    } catch {
      console.warn("Liangxu usage query failed");
      warning = warning ?? "量序账单已拉取，但按人用量查询失败，请稍后重试。";
    }
    return { ok: true, result, ...(usage ? { usage } : {}), ...(warning ? { warning } : {}) };
  } catch (error) {
    if (error instanceof BykeyError) return { ok: false, message: bykeyErrorMessage(error.code) };
    return { ok: false, message: "量序查询失败，请稍后重试。" };
  }
}

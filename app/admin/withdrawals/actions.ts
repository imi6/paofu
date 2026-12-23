"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { DataValidationError } from "@/lib/db";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { setStationSettlementPrice } from "@/lib/settlement-pricing";
import { reviewWithdrawalRequest } from "@/lib/withdrawal-requests";
import type { AdminActionResult } from "../admin-action-form";

const filters = ["pending", "approved", "rejected", "all"] as const;

export async function reviewWithdrawalAction(form: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const adminPath = await getRequestAdminPath();
  const path = adminPath + "/withdrawals";

  function single(key: string): string | null {
    const values = form instanceof FormData ? form.getAll(key) : [];
    return values.length === 1 && typeof values[0] === "string" ? values[0] : null;
  }

  const filterValue = single("filter");
  const filter = filters.find(item => item === filterValue) ?? "pending";
  const stationValue = single("station");
  const station = typeof stationValue === "string" && /^[^\s\0]{1,128}$/.test(stationValue) ? stationValue : null;
  const query = (key: "result" | "price", value: string) => {
    const params = new URLSearchParams({ status: filter });
    if (station) params.set("station", station);
    params.set(key, value);
    return `${path}?${params}`;
  };
  const invalid = { redirectTo: query("result", "invalid") };
  if (!(form instanceof FormData)) return invalid;
  const id = single("id");
  const decision = single("decision");
  if (!id || !id.trim() || (decision !== "approve" && decision !== "reject")) return invalid;

  const actor = process.env.ADMIN_USERNAME?.trim() || "管理员";
  try {
    await reviewWithdrawalRequest(id.trim(), decision, actor);
  } catch (error) {
    if (error instanceof DataValidationError) return invalid;
    return { redirectTo: query("result", "failed") };
  }

  revalidatePath("/bills");
  revalidatePath("/me");
  revalidatePath("/admin/members");
  revalidatePath(adminPath + "/members");
  revalidatePath("/admin/withdrawals");
  revalidatePath(path);
  return { redirectTo: query("result", decision === "approve" ? "approved" : "rejected") };
}

export async function setStationSettlementPriceAction(form: FormData): Promise<AdminActionResult> {
  const target = await adminAccessRedirect();
  if (target) return { redirectTo: target, scroll: true };
  const adminPath = await getRequestAdminPath();
  const path = adminPath + "/withdrawals";

  function single(key: string): string | null {
    const values = form instanceof FormData ? form.getAll(key) : [];
    return values.length === 1 && typeof values[0] === "string" ? values[0] : null;
  }

  const filterValue = single("filter");
  const filter = filters.find(item => item === filterValue) ?? "pending";
  const stationValue = single("station");
  const station = typeof stationValue === "string" && /^[^\s\0]{1,128}$/.test(stationValue) ? stationValue : null;
  const query = (result: string) => {
    const params = new URLSearchParams({ status: filter });
    if (station) params.set("station", station);
    params.set("price", result);
    return `${path}?${params}`;
  };
  const invalid = { redirectTo: query("invalid") };
  if (!(form instanceof FormData)) return invalid;
  const stationId = single("stationId");
  const priceCny = single("priceCny");
  if (!stationId || !priceCny || !stationId.trim() || !priceCny.trim() ||
      stationId.length > 128 || /[\s\0]/.test(stationId)) return invalid;

  const actor = process.env.ADMIN_USERNAME?.trim() || "管理员";
  try {
    await setStationSettlementPrice(stationId, priceCny, actor);
  } catch (error) {
    if (error instanceof DataValidationError) return invalid;
    return { redirectTo: query("failed") };
  }

  revalidatePath("/bills");
  revalidatePath("/me");
  revalidatePath("/admin/members");
  revalidatePath(adminPath + "/members");
  revalidatePath("/admin/stations");
  revalidatePath(adminPath + "/stations");
  revalidatePath("/admin/withdrawals");
  revalidatePath(path);
  return { redirectTo: query("saved") };
}

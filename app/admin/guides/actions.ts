"use server";

import { revalidatePath } from "next/cache";
import { adminAccessRedirect } from "@/lib/admin-access";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { DataValidationError, VersionConflictError } from "@/lib/db";
import {
  bindGuideStation,
  deleteGuide,
  importDefaultGuides,
  saveGuide,
  type GuideInput,
  type GuideMode,
  type GuidePublicationStatus,
} from "@/lib/guides";
import type { AdminActionResult } from "../admin-action-form";

function readText(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "");
}

function safeError(error: unknown): string {
  if (error instanceof DataValidationError || error instanceof VersionConflictError) return error.message;
  return "保存失败，请刷新后重试。";
}

function revalidateGuides() {
  revalidatePath("/", "layout");
  revalidatePath("/tools/guides");
  revalidatePath("/guides");
  revalidatePath("/stations", "layout");
  revalidatePath("/admin/guides");
}

async function guard(): Promise<{ actor: string; adminPath: string } | { result: AdminActionResult }> {
  const target = await adminAccessRedirect();
  if (target) return { result: { redirectTo: target, scroll: true, seq: Date.now() } };
  return {
    actor: process.env.ADMIN_USERNAME?.trim() || "管理员",
    adminPath: await getRequestAdminPath(),
  };
}

export interface SaveGuideState {
  error: string;
  redirectTo?: string;
  scroll?: boolean;
  seq?: number;
}

export async function saveGuideAction(
  _previousState: SaveGuideState,
  formData: FormData,
): Promise<SaveGuideState> {
  const auth = await guard();
  if ("result" in auth) return { error: "", ...auth.result };
  const { actor, adminPath } = auth;
  const id = readText(formData, "id");
  const versionText = readText(formData, "version");
  const stepTitles = formData.getAll("stepTitle").map(String);
  const stepBodies = formData.getAll("stepBody").map(String);
  const stepImages = formData.getAll("stepImageUrl").map(String);
  const stepCount = Math.max(stepTitles.length, stepBodies.length, stepImages.length);
  const sortOrderText = readText(formData, "sortOrder").trim();
  const input: GuideInput = {
    id: id || undefined,
    version: id && versionText ? Number(versionText) : undefined,
    title: readText(formData, "title"),
    platform: readText(formData, "platform"),
    model: readText(formData, "model"),
    summary: readText(formData, "summary"),
    content: readText(formData, "content"),
    mode: (readText(formData, "mode") === "link" ? "link" : "native") as GuideMode,
    externalUrl: readText(formData, "externalUrl"),
    stationId: readText(formData, "stationId") || null,
    publicationStatus: (readText(formData, "publicationStatus") === "published" ? "published" : "draft") as GuidePublicationStatus,
    sortOrder: sortOrderText ? Number(sortOrderText) : 0,
    steps: Array.from({ length: stepCount }, (_, index) => ({
      title: stepTitles[index] ?? "",
      body: stepBodies[index] ?? "",
      imageUrl: stepImages[index] ?? "",
    })),
  };
  try {
    await saveGuide(input, actor);
    revalidateGuides();
    return { error: "", redirectTo: `${adminPath}/guides?saved=1`, scroll: true, seq: Date.now() };
  } catch (error) {
    return { error: safeError(error), seq: Date.now() };
  }
}

export async function deleteGuideAction(formData: FormData): Promise<AdminActionResult> {
  const auth = await guard();
  if ("result" in auth) return auth.result;
  const id = readText(formData, "id");
  try {
    await deleteGuide(id);
    revalidateGuides();
    return { redirectTo: `${auth.adminPath}/guides?deleted=1`, scroll: true, seq: Date.now() };
  } catch (error) {
    return { error: safeError(error), seq: Date.now() };
  }
}

export async function bindGuideAction(formData: FormData): Promise<AdminActionResult> {
  const auth = await guard();
  if ("result" in auth) return auth.result;
  const id = readText(formData, "id");
  const stationId = readText(formData, "stationId") || null;
  const versionText = readText(formData, "version");
  try {
    await bindGuideStation(id, stationId, versionText ? Number(versionText) : undefined);
    revalidateGuides();
    return { redirectTo: `${auth.adminPath}/guides?bound=1`, scroll: false, seq: Date.now() };
  } catch (error) {
    return { error: safeError(error), seq: Date.now() };
  }
}

export async function importDefaultGuidesAction(): Promise<AdminActionResult> {
  const auth = await guard();
  if ("result" in auth) return auth.result;
  try {
    const created = await importDefaultGuides();
    revalidateGuides();
    return { redirectTo: `${auth.adminPath}/guides?imported=${created}`, scroll: true, seq: Date.now() };
  } catch (error) {
    return { error: safeError(error), seq: Date.now() };
  }
}

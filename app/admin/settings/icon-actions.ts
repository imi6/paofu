"use server";

import { revalidatePath } from "next/cache";
import { hasAdminSession } from "@/lib/auth";
import { VersionConflictError } from "@/lib/db";
import { isIconKey } from "@/lib/icon-catalog";
import { normalizeIcon } from "@/lib/icon-image";
import { getI18n } from "@/lib/i18n-server";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { writeSiteIcon } from "@/lib/site-icons";

type IconResult = { error?: string; redirectTo?: string; url?: string | null };

export async function saveIconAction(formData: FormData): Promise<IconResult> {
  if (!(await hasAdminSession())) return { redirectTo: (await getRequestAdminPath()) + "/login" };
  const { t } = await getI18n();
  const key = formData.get("key");
  const expectedUrl = formData.get("expectedUrl");
  const reset = formData.get("reset") === "1";
  const file = formData.get("image");
  if (typeof key !== "string" || !isIconKey(key) || typeof expectedUrl !== "string" ||
      expectedUrl.length > 256 || (reset && file !== null)) {
    return { error: t("图标设置无效，请刷新后重试。", "Invalid icon settings. Refresh and try again.") };
  }

  let png: Buffer | null = null;
  if (!reset) {
    if (!(file instanceof File)) return { error: t("请选择图标文件。", "Choose an icon file.") };
    try {
      png = await normalizeIcon(file);
    } catch {
      return { error: t("无法读取图标，请重新选择图片。", "Could not read this icon. Choose another image.") };
    }
  }

  const actor = process.env.ADMIN_USERNAME?.trim() || "管理员";
  let url: string | null;
  try {
    url = await writeSiteIcon(key, png, expectedUrl, actor);
  } catch (error) {
    return { error: error instanceof VersionConflictError
      ? t("此图标已在其他页面更新，请刷新后再保存。", "This icon has changed. Refresh before saving again.")
      : t("图标保存失败，请稍后重试。", "Could not save the icon. Try again later.") };
  }
  revalidatePath("/", "layout");
  return { url };
}

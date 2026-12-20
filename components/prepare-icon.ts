"use client";

export const ICON_ACCEPT = ".png,.jpg,.jpeg,.webp,.ico,.svg,image/png,image/jpeg,image/webp,image/x-icon,image/vnd.microsoft.icon,image/svg+xml";
export const ICON_FILE_LIMIT = 2 * 1024 * 1024;
const iconSize = 256;

async function iconSource(file: File): Promise<Blob> {
  // File pickers may omit the MIME type, especially for ICO and SVG.
  const header = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (header.startsWith("\x89PNG\r\n\x1a\n")) return file.slice(0, file.size, "image/png");
  if (header.startsWith("\xff\xd8\xff")) return file.slice(0, file.size, "image/jpeg");
  if (header.startsWith("RIFF") && header.slice(8) === "WEBP") return file.slice(0, file.size, "image/webp");
  if (header.startsWith("\x00\x00\x01\x00")) return file.slice(0, file.size, "image/x-icon");
  if (file.type === "image/svg+xml" || /\.svg$/i.test(file.name)) return file.slice(0, file.size, "image/svg+xml");
  throw new Error("请选择 PNG、JPEG、WebP、ICO 或 SVG 图标。");
}

export async function prepareIcon(file: File): Promise<File> {
  if (!file.size) throw new Error("图标文件不能为空。");
  if (file.size > ICON_FILE_LIMIT) throw new Error("图标文件不能超过 2 MiB。");

  const url = URL.createObjectURL(await iconSource(file));
  try {
    // SVG stays in an image context and never becomes part of the document.
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height) throw new Error("无法读取图标尺寸。");

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = iconSize;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器不支持图标转换。");
    const scale = iconSize / Math.max(width, height);
    const w = width * scale;
    const h = height * scale;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, (iconSize - w) / 2, (iconSize - h) / 2, w, h);

    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("图标转换失败。");
    return new File([png], "icon.png", { type: "image/png" });
  } finally {
    URL.revokeObjectURL(url);
  }
}

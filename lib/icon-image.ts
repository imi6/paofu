import "server-only";

const iconSize = 256;
const maxIconBytes = 512 * 1024;

export async function normalizeIcon(file: File): Promise<Buffer> {
  if (file.type !== "image/png" || !file.size) throw new Error("请上传转换后的 PNG 图标。");
  if (file.size > maxIconBytes) throw new Error("转换后的图标不能超过 512 KiB。");

  const input = Buffer.from(await file.arrayBuffer());
  if (input.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("PNG 图标无效。");

  const { default: sharp } = await import("sharp");
  const image = sharp(input, { failOn: "warning", limitInputPixels: 1024 * 1024 });
  const { format, width, height, pages } = await image.metadata();
  if (format !== "png" || width > 1024 || height > 1024 || (pages ?? 1) !== 1) {
    throw new Error("图标必须是边长不超过 1024 像素的单帧 PNG。");
  }

  // Re-encode only the decoded pixels; sharp strips input metadata by default.
  return image.resize(iconSize, iconSize, { fit: "contain", background: "transparent" }).png().toBuffer();
}

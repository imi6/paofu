import "server-only";

const iconSize = 256;
const maxIconBytes = 512 * 1024;
const maxFetchedIconBytes = 1024 * 1024;
const pngMagic = "89504e470d0a1a0a";

export async function normalizeIcon(file: File): Promise<Buffer> {
  if (file.type !== "image/png" || !file.size) throw new Error("请上传转换后的 PNG 图标。");
  if (file.size > maxIconBytes) throw new Error("转换后的图标不能超过 512 KiB。");

  const input = Buffer.from(await file.arrayBuffer());
  if (input.subarray(0, 8).toString("hex") !== pngMagic) throw new Error("PNG 图标无效。");

  const { default: sharp } = await import("sharp");
  const image = sharp(input, { failOn: "warning", limitInputPixels: 1024 * 1024 });
  const { format, width, height, pages } = await image.metadata();
  if (format !== "png" || width > 1024 || height > 1024 || (pages ?? 1) !== 1) {
    throw new Error("图标必须是边长不超过 1024 像素的单帧 PNG。");
  }

  // Re-encode only the decoded pixels; sharp strips input metadata by default.
  return image.resize(iconSize, iconSize, { fit: "contain", background: "transparent" }).png().toBuffer();
}

function decodeIcoBmp(dib: Buffer, fallbackWidth: number, fallbackHeight: number): { rgba: Buffer; width: number; height: number } | null {
  if (dib.length < 40) return null;
  const headerSize = dib.readUInt32LE(0);
  if (headerSize < 40 || headerSize > dib.length) return null;
  const rawW = dib.readInt32LE(4);
  const rawH = dib.readInt32LE(8);
  const planes = dib.readUInt16LE(12);
  const bpp = dib.readUInt16LE(14);
  const compression = dib.readUInt32LE(16);
  const colorsUsed = dib.readUInt32LE(32);

  if (planes !== 1 || compression !== 0) return null;
  const width = rawW > 0 ? rawW : fallbackWidth;
  const topDown = rawH < 0;
  const height = Math.floor(Math.abs(rawH) / 2) || fallbackHeight;
  if (width <= 0 || height <= 0 || width > 512 || height > 512) return null;
  if (![1, 4, 8, 24, 32].includes(bpp)) return null;

  const paletteCount = bpp <= 8 ? (colorsUsed || (1 << bpp)) : 0;
  const paletteOffset = headerSize;
  const xorOffset = paletteOffset + paletteCount * 4;
  const rowStride = Math.ceil((width * bpp) / 32) * 4;
  const xorSize = rowStride * height;
  if (xorOffset + xorSize > dib.length) return null;

  const andOffset = xorOffset + xorSize;
  const andStride = Math.ceil(width / 32) * 4;
  const hasAndMask = andOffset + andStride * height <= dib.length;

  const rgba = Buffer.alloc(width * height * 4);
  let anyAlpha = false;
  for (let y = 0; y < height; y++) {
    const srcRow = topDown ? y : height - 1 - y;
    const rowStart = xorOffset + srcRow * rowStride;
    const maskStart = andOffset + srcRow * andStride;
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, a = 255;
      if (bpp === 32) {
        const idx = rowStart + x * 4;
        b = dib[idx];
        g = dib[idx + 1];
        r = dib[idx + 2];
        a = dib[idx + 3];
        if (a !== 0) anyAlpha = true;
      } else if (bpp === 24) {
        const idx = rowStart + x * 3;
        b = dib[idx];
        g = dib[idx + 1];
        r = dib[idx + 2];
      } else {
        let colorIndex = 0;
        if (bpp === 8) {
          colorIndex = dib[rowStart + x];
        } else if (bpp === 4) {
          const byte = dib[rowStart + (x >> 1)];
          colorIndex = x % 2 === 0 ? (byte >> 4) & 0x0f : byte & 0x0f;
        } else {
          const byte = dib[rowStart + (x >> 3)];
          colorIndex = (byte >> (7 - (x & 7))) & 1;
        }
        const palIdx = paletteOffset + colorIndex * 4;
        if (palIdx + 3 <= dib.length) {
          b = dib[palIdx];
          g = dib[palIdx + 1];
          r = dib[palIdx + 2];
        }
      }

      if (bpp !== 32 && hasAndMask) {
        const maskBit = (dib[maskStart + (x >> 3)] >> (7 - (x & 7))) & 1;
        if (maskBit) a = 0;
      }

      const dst = (y * width + x) * 4;
      rgba[dst] = r;
      rgba[dst + 1] = g;
      rgba[dst + 2] = b;
      rgba[dst + 3] = a;
    }
  }

  // Some legacy 32-bit ICOs store 0 in every alpha byte and rely on the AND mask.
  if (bpp === 32 && !anyAlpha && hasAndMask) {
    for (let y = 0; y < height; y++) {
      const srcRow = topDown ? y : height - 1 - y;
      const maskStart = andOffset + srcRow * andStride;
      for (let x = 0; x < width; x++) {
        const maskBit = (dib[maskStart + (x >> 3)] >> (7 - (x & 7))) & 1;
        rgba[(y * width + x) * 4 + 3] = maskBit ? 0 : 255;
      }
    }
  }

  return { rgba, width, height };
}

function extractBestIcoEntry(input: Buffer): { kind: "png"; data: Buffer } | { kind: "raw"; rgba: Buffer; width: number; height: number } | null {
  if (input.length < 22) return null;
  if (input.readUInt16LE(0) !== 0 || input.readUInt16LE(2) !== 1) return null;
  const count = input.readUInt16LE(4);
  if (count < 1 || count > 64 || 6 + count * 16 > input.length) return null;

  const entries: { width: number; height: number; bpp: number; offset: number; size: number }[] = [];
  for (let i = 0; i < count; i++) {
    const base = 6 + i * 16;
    const width = input[base] || 256;
    const height = input[base + 1] || 256;
    const bpp = input.readUInt16LE(base + 6);
    const size = input.readUInt32LE(base + 8);
    const offset = input.readUInt32LE(base + 12);
    if (size >= 16 && offset >= 6 + count * 16 && offset + size <= input.length) {
      entries.push({ width, height, bpp, offset, size });
    }
  }

  entries.sort((a, b) => (b.width * b.height - a.width * a.height) || (b.bpp - a.bpp));
  for (const entry of entries) {
    const slice = input.subarray(entry.offset, entry.offset + entry.size);
    if (slice.length >= 8 && slice.subarray(0, 8).toString("hex") === pngMagic) {
      return { kind: "png", data: slice };
    }
    const decoded = decodeIcoBmp(slice, entry.width, entry.height);
    if (decoded) return { kind: "raw", ...decoded };
  }
  return null;
}

function isSafeSvg(input: Buffer): boolean {
  if (input.length > 256 * 1024) return false;
  const text = input.toString("utf8").trim();
  if (!/<svg[\s>]/i.test(text) || !/<\/svg>/i.test(text)) return false;
  // Block scripting, external references, and XML entity expansion before rasterization.
  if (/<script\b|<!entity\b|<foreignobject\b|javascript:|vbscript:|\son[a-z]+\s*=|(?:xlink:)?href\s*=\s*["']\s*(?:https?:|file:|\/\/)/i.test(text)) {
    return false;
  }
  return true;
}

export async function normalizeFetchedIcon(input: Buffer, contentType = ""): Promise<Buffer> {
  if (!Buffer.isBuffer(input) || input.length === 0 || input.length > maxFetchedIconBytes) {
    throw new Error("图标文件为空或超出大小限制。");
  }

  const { default: sharp } = await import("sharp");
  const isIco = input.length >= 4 && input[0] === 0 && input[1] === 0 && input[2] === 1 && input[3] === 0;
  if (isIco) {
    const entry = extractBestIcoEntry(input);
    if (!entry) throw new Error("无法解析 ICO 图标。");
    if (entry.kind === "png") {
      return normalizeFetchedIcon(entry.data, "image/png");
    }
    return sharp(entry.rgba, { raw: { width: entry.width, height: entry.height, channels: 4 } })
      .resize(iconSize, iconSize, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
  }

  const isSvgHint = /image\/svg\+xml/i.test(contentType) || input.subarray(0, 256).toString("utf8").trimStart().startsWith("<");
  if (isSvgHint && isSafeSvg(input)) {
    const image = sharp(input, { density: 256, failOn: "error", limitInputPixels: 4 * 1024 * 1024 });
    return image
      .resize(iconSize, iconSize, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
  }

  const image = sharp(input, { failOn: "error", limitInputPixels: 4 * 1024 * 1024 });
  const { format, width, height } = await image.metadata();
  if (!format || !["png", "jpeg", "webp", "gif"].includes(format) || !width || !height || width > 2048 || height > 2048) {
    throw new Error("不支持的图标格式或尺寸。");
  }

  return image
    .resize(iconSize, iconSize, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
}

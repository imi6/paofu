"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { canClaim, price, serviceLabel, statusLabel, stockLabel } from "@/lib/catalog";
import { displayContent, displayTier, displayUnit, type Locale } from "@/lib/i18n";
import { useI18n } from "@/components/i18n";
import { useSiteIcons } from "@/components/icon-provider";
import type { IconMap } from "@/lib/icon-catalog";
import type { Market, MarketStation, PricePoint } from "@/lib/portal-types";
import type { PlatformGroup } from "@/lib/types";
import { Icon } from "./portal-icons";
import styles from "./market-poster.module.css";

type PosterMode = "full" | "compact";
export type PosterTheme = "light" | "dark";
type PosterIcons = Map<string, HTMLImageElement>;

interface PosterPalette {
  outerTop: string;
  outerBot: string;
  frameFill: string;
  frameStroke: string;
  frameShadow: string;
  topGlow: string;
  champagneGlow: string;
  dotPattern: string;
  bandFill: string;
  stationHeadFill: string;
  divider: string;
  dividerStrong: string;
  ink: string;
  inkSecondary: string;
  muted: string;
  subtle: string;
  accent: string;
  accentSoft: string;
  accentStroke: string;
  kickerInk: string;
  pinnedBg: string;
  pinnedStroke: string;
  pinnedInk: string;
  openBg: string;
  openStroke: string;
  openInk: string;
  pausedBg: string;
  pausedStroke: string;
  pausedInk: string;
  legacyBg: string;
  legacyStroke: string;
  legacyInk: string;
  upStroke: string;
  upAreaTop: string;
  upAreaBot: string;
  upBg: string;
  upStrokePill: string;
  upInk: string;
  downStroke: string;
  downAreaTop: string;
  downAreaBot: string;
  downBg: string;
  downStrokePill: string;
  downInk: string;
  flatStroke: string;
  flatAreaTop: string;
  flatAreaBot: string;
  flatBg: string;
  flatStrokePill: string;
  flatInk: string;
  footerFill: string;
  urlBg: string;
  urlStroke: string;
  urlInk: string;
}

const LIGHT_PALETTE: PosterPalette = {
  outerTop: "#edf0f5",
  outerBot: "#f6f8fb",
  frameFill: "#ffffff",
  frameStroke: "#dde3ee",
  frameShadow: "rgba(15, 20, 34, 0.10)",
  topGlow: "rgba(15, 23, 42, 0.03)",
  champagneGlow: "rgba(16, 185, 129, 0.07)",
  dotPattern: "rgba(15, 23, 42, 0.055)",
  bandFill: "#f8fafc",
  stationHeadFill: "#f9fafc",
  divider: "#edf0f6",
  dividerStrong: "#e2e7f0",
  ink: "#0f141e",
  inkSecondary: "#273043",
  muted: "#525e73",
  subtle: "#828ea3",
  accent: "#0f141e",
  accentSoft: "#f1f4f9",
  accentStroke: "#d8dfec",
  kickerInk: "#64748b",
  pinnedBg: "#fef7e6",
  pinnedStroke: "#f5dca2",
  pinnedInk: "#9a6309",
  openBg: "#ecfdf5",
  openStroke: "#a7f3d0",
  openInk: "#047857",
  pausedBg: "#fef2f2",
  pausedStroke: "#fecaca",
  pausedInk: "#b91c1c",
  legacyBg: "#f3f5f9",
  legacyStroke: "#dce2ec",
  legacyInk: "#4f5a6e",
  upStroke: "#059669",
  upAreaTop: "rgba(16, 185, 129, 0.20)",
  upAreaBot: "rgba(16, 185, 129, 0.0)",
  upBg: "#ecfdf5",
  upStrokePill: "#bbf7d0",
  upInk: "#047857",
  downStroke: "#dc2626",
  downAreaTop: "rgba(220, 38, 38, 0.16)",
  downAreaBot: "rgba(220, 38, 38, 0.0)",
  downBg: "#fef2f2",
  downStrokePill: "#fecaca",
  downInk: "#b91c1c",
  flatStroke: "#64748b",
  flatAreaTop: "rgba(100, 116, 139, 0.10)",
  flatAreaBot: "rgba(100, 116, 139, 0.0)",
  flatBg: "#f4f6f9",
  flatStrokePill: "#e2e7f0",
  flatInk: "#64748b",
  footerFill: "#f8fafc",
  urlBg: "#ffffff",
  urlStroke: "#dde3ee",
  urlInk: "#1e293b",
};

const DARK_PALETTE: PosterPalette = {
  outerTop: "#050608",
  outerBot: "#0a0c10",
  frameFill: "#0f1117",
  frameStroke: "rgba(255, 255, 255, 0.10)",
  frameShadow: "rgba(0, 0, 0, 0.65)",
  topGlow: "rgba(255, 255, 255, 0.065)",
  champagneGlow: "rgba(226, 199, 146, 0.11)",
  dotPattern: "rgba(255, 255, 255, 0.055)",
  bandFill: "#141720",
  stationHeadFill: "#151822",
  divider: "rgba(255, 255, 255, 0.065)",
  dividerStrong: "rgba(255, 255, 255, 0.10)",
  ink: "#f8fafc",
  inkSecondary: "#e2e8f0",
  muted: "#9aa3b4",
  subtle: "#6b7385",
  accent: "#e8cf9d",
  accentSoft: "rgba(226, 199, 146, 0.10)",
  accentStroke: "rgba(226, 199, 146, 0.28)",
  kickerInk: "#c9b07c",
  pinnedBg: "rgba(226, 199, 146, 0.12)",
  pinnedStroke: "rgba(226, 199, 146, 0.30)",
  pinnedInk: "#edd5a6",
  openBg: "rgba(16, 185, 129, 0.11)",
  openStroke: "rgba(52, 211, 153, 0.30)",
  openInk: "#6ee7b7",
  pausedBg: "rgba(244, 63, 94, 0.11)",
  pausedStroke: "rgba(251, 113, 133, 0.28)",
  pausedInk: "#fda4af",
  legacyBg: "rgba(255, 255, 255, 0.05)",
  legacyStroke: "rgba(255, 255, 255, 0.12)",
  legacyInk: "#a1aab8",
  upStroke: "#34d399",
  upAreaTop: "rgba(52, 211, 153, 0.22)",
  upAreaBot: "rgba(52, 211, 153, 0.0)",
  upBg: "rgba(16, 185, 129, 0.12)",
  upStrokePill: "rgba(52, 211, 153, 0.28)",
  upInk: "#6ee7b7",
  downStroke: "#fb7185",
  downAreaTop: "rgba(251, 113, 133, 0.18)",
  downAreaBot: "rgba(251, 113, 133, 0.0)",
  downBg: "rgba(244, 63, 94, 0.12)",
  downStrokePill: "rgba(251, 113, 133, 0.28)",
  downInk: "#fda4af",
  flatStroke: "#7c8598",
  flatAreaTop: "rgba(148, 163, 184, 0.10)",
  flatAreaBot: "rgba(148, 163, 184, 0.0)",
  flatBg: "rgba(255, 255, 255, 0.05)",
  flatStrokePill: "rgba(255, 255, 255, 0.11)",
  flatInk: "#949eae",
  footerFill: "#0b0d12",
  urlBg: "rgba(255, 255, 255, 0.045)",
  urlStroke: "rgba(255, 255, 255, 0.10)",
  urlInk: "#d5dce6",
};

const FONT_STACK = `"Segoe UI Variable Text", "SF Pro Text", "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", system-ui, sans-serif`;
const MONO_STACK = `"SF Mono", "JetBrains Mono", "Cascadia Mono", Consolas, ui-monospace, monospace`;

const CLAUDE_PATH = "M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z";
const GEMINI_PATH = "M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81";
const OPENAI_PATH = "M75.91 73.628V62.232c0-.96.36-1.68 1.199-2.16l22.912-13.194c3.119-1.8 6.838-2.639 10.676-2.639 14.394 0 23.511 11.157 23.511 23.032 0 .839 0 1.799-.12 2.758l-23.752-13.914c-1.439-.84-2.879-.84-4.318 0L75.91 73.627Zm53.499 44.383v-27.23c0-1.68-.72-2.88-2.159-3.719L97.142 69.55l9.836-5.638c.839-.48 1.559-.48 2.399 0l22.912 13.195c6.598 3.839 11.035 11.995 11.035 19.912 0 9.116-5.397 17.513-13.915 20.992v.001Zm-60.577-23.99-9.836-5.758c-.84-.48-1.2-1.2-1.2-2.16v-26.39c0-12.834 9.837-22.55 23.152-22.55 5.039 0 9.716 1.679 13.676 4.678L70.993 55.516c-1.44.84-2.16 2.039-2.16 3.719v34.787-.002Zm21.173 12.234L75.91 98.339V81.546l14.095-7.917 14.094 7.917v16.793l-14.094 7.916Zm9.056 36.467c-5.038 0-9.716-1.68-13.675-4.678l23.631-13.676c1.439-.839 2.159-2.038 2.159-3.718V85.863l9.956 5.757c.84.48 1.2 1.2 1.2 2.16v26.389c0 12.835-9.957 22.552-23.27 22.552v.001Zm-28.43-26.75L47.72 102.778c-6.599-3.84-11.036-11.996-11.036-19.913 0-9.236 5.518-17.513 14.034-20.992v27.35c0 1.68.72 2.879 2.16 3.718l29.989 17.393-9.837 5.638c-.84.48-1.56.48-2.399 0Zm-1.318 19.673c-13.555 0-23.512-10.196-23.512-22.792 0-.959.12-1.919.24-2.879l23.63 13.675c1.44.84 2.88.84 4.32 0l30.108-17.392v11.395c0 .96-.361 1.68-1.2 2.16l-22.912 13.194c-3.119 1.8-6.837 2.639-10.675 2.639Zm29.748 14.274c14.515 0 26.63-10.316 29.39-23.991 13.434-3.479 22.071-16.074 22.071-28.91 0-8.396-3.598-16.553-10.076-22.43.6-2.52.96-5.039.96-7.557 0-17.153-13.915-29.99-29.989-29.99-3.239 0-6.358.48-9.477 1.56-5.398-5.278-12.835-8.637-20.992-8.637-14.515 0-26.63 10.316-29.39 23.991-13.434 3.48-22.07 16.074-22.07 28.91 0 8.396 3.598 16.553 10.075 22.431-.6 2.519-.96 5.038-.96 7.556 0 17.154 13.915 29.989 29.99 29.989 3.238 0 6.357-.479 9.476-1.559 5.397 5.278 12.835 8.637 20.992 8.637Z";

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: {
    bg: string;
    color: string;
    stroke?: string;
    fontSize?: number;
    fontWeight?: number;
    padX?: number;
    height?: number;
    alignRight?: boolean;
  },
) {
  const fontSize = options.fontSize ?? 11.5;
  const fontWeight = options.fontWeight ?? 600;
  const padX = options.padX ?? 10;
  const height = options.height ?? 24;
  ctx.save();
  ctx.font = `${fontWeight} ${fontSize}px ${FONT_STACK}`;
  const textWidth = ctx.measureText(text).width;
  const w = textWidth + padX * 2;
  const left = options.alignRight ? x - w : x;

  roundRectPath(ctx, left, y, w, height, height / 2);
  ctx.fillStyle = options.bg;
  ctx.fill();
  if (options.stroke) {
    ctx.strokeStyle = options.stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.fillStyle = options.color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, left + w / 2, y + height / 2 + 0.5);
  ctx.restore();
  return w;
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let result = text;
  while (result.length > 1 && ctx.measureText(`${result}…`).width > maxWidth) {
    result = result.slice(0, -1);
  }
  return `${result}…`;
}

function posterIconUrls(siteIcons: IconMap, stations: MarketStation[]) {
  const urls = new Map<string, string>();
  const include = (key: keyof IconMap) => {
    const url = siteIcons[key]?.trim();
    if (url) urls.set(key, url);
  };
  include("brand");
  include("status-operational");
  for (const station of stations) {
    const customUrl = station.iconUrl?.trim();
    if (customUrl) {
      urls.set(`station:${station.id}`, customUrl);
    } else if (station.platformTags[0]) {
      include(`platform-${station.platformTags[0]}`);
    }
  }
  return urls;
}

function drawPosterIcon(
  ctx: CanvasRenderingContext2D,
  icons: PosterIcons,
  key: string,
  x: number,
  y: number,
  size: number,
) {
  const image = icons.get(key);
  if (!image) return false;
  const scale = size / Math.max(image.naturalWidth, image.naturalHeight);
  const w = image.naturalWidth * scale;
  const h = image.naturalHeight * scale;
  try {
    ctx.drawImage(image, x + (size - w) / 2, y + (size - h) / 2, w, h);
    return true;
  } catch {
    icons.delete(key); // Use the original artwork and don't cache this frame as complete.
    return false;
  }
}

function drawBrandMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, theme: PosterTheme) {
  ctx.save();
  roundRectPath(ctx, x, y, size, size, size * 0.28);
  const grad = ctx.createLinearGradient(x, y, x + size, y + size);
  if (theme === "dark") {
    grad.addColorStop(0, "#242938");
    grad.addColorStop(1, "#12151e");
  } else {
    grad.addColorStop(0, "#1f2636");
    grad.addColorStop(1, "#0d111a");
  }
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.strokeStyle = theme === "dark" ? "rgba(226, 199, 146, 0.34)" : "rgba(255, 255, 255, 0.16)";
  ctx.lineWidth = 1;
  ctx.stroke();

  const scale = size / 32;
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  ctx.beginPath();
  ctx.moveTo(7.5, 19.5);
  ctx.lineTo(14.5, 9);
  ctx.lineTo(19.5, 9);
  ctx.lineTo(12.5, 19.5);
  ctx.closePath();
  ctx.fillStyle = theme === "dark" ? "#e8cf9d" : "#34d399";
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(12.5, 23);
  ctx.lineTo(20.5, 11);
  ctx.lineTo(25.3, 11);
  ctx.lineTo(17.3, 23);
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();

  ctx.restore();
}

function drawPlatformBadge(
  ctx: CanvasRenderingContext2D,
  platform: PlatformGroup | undefined,
  fallbackChar: string,
  x: number,
  y: number,
  size: number,
  theme: PosterTheme,
  icons: PosterIcons,
  stationIconKey?: string,
) {
  ctx.save();
  const radius = Math.min(8, size * 0.28);
  roundRectPath(ctx, x, y, size, size, radius);
  if (stationIconKey && icons.has(stationIconKey)) {
    ctx.fillStyle = theme === "dark" ? "rgba(255, 255, 255, 0.08)" : "#ffffff";
    ctx.fill();
    ctx.save();
    roundRectPath(ctx, x + 1, y + 1, size - 2, size - 2, Math.max(2, radius - 1));
    ctx.clip();
    const pad = Math.round(size * 0.1);
    const drawn = drawPosterIcon(ctx, icons, stationIconKey, x + pad, y + pad, size - pad * 2);
    ctx.restore();
    if (drawn) {
      roundRectPath(ctx, x, y, size, size, radius);
      ctx.strokeStyle = theme === "dark" ? "rgba(255, 255, 255, 0.14)" : "#e2e7f0";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
      return;
    }
  }

  let bg = theme === "dark" ? "rgba(255, 255, 255, 0.06)" : "#f3f5f9";
  let stroke = theme === "dark" ? "rgba(255, 255, 255, 0.12)" : "#e2e7f0";
  let fg = theme === "dark" ? "#e2e8f0" : "#111622";

  if (platform === "Claude") {
    bg = theme === "dark" ? "rgba(217, 119, 87, 0.15)" : "#fff4ef";
    stroke = theme === "dark" ? "rgba(217, 119, 87, 0.32)" : "#f6d7ca";
    fg = theme === "dark" ? "#f29b7e" : "#b44c2a";
  } else if (platform === "Gemini") {
    bg = theme === "dark" ? "rgba(96, 165, 250, 0.14)" : "#eff5ff";
    stroke = theme === "dark" ? "rgba(96, 165, 250, 0.30)" : "#d5e4ff";
    fg = theme === "dark" ? "#93c5fd" : "#2563eb";
  } else if (platform === "ChatGPT") {
    bg = theme === "dark" ? "rgba(16, 163, 127, 0.16)" : "#ecfdf5";
    stroke = theme === "dark" ? "rgba(52, 211, 153, 0.32)" : "#bbf7d0";
    fg = theme === "dark" ? "#6ee7b7" : "#059669";
  } else if (platform === "GCP300") {
    bg = theme === "dark" ? "rgba(59, 130, 246, 0.16)" : "#eef6ff";
    stroke = theme === "dark" ? "rgba(96, 165, 250, 0.30)" : "#cfe2ff";
    fg = theme === "dark" ? "#93c5fd" : "#1d4ed8";
  }

  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1;
  ctx.stroke();

  const iconSize = size * 0.56;
  const pad = (size - iconSize) / 2;
  if (platform && drawPosterIcon(ctx, icons, `platform-${platform}`, x + pad, y + pad, iconSize)) {
    ctx.restore();
    return;
  }
  if (platform === "GCP300") {
    ctx.font = `700 ${Math.max(9, Math.round(size * 0.34))}px ${FONT_STACK}`;
    ctx.fillStyle = fg;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("300", x + size / 2, y + size / 2 + 0.5);
  } else if (platform && typeof Path2D !== "undefined") {
    ctx.fillStyle = fg;
    ctx.translate(x + pad, y + pad);
    if (platform === "Claude") {
      ctx.scale(iconSize / 24, iconSize / 24);
      ctx.fill(new Path2D(CLAUDE_PATH));
    } else if (platform === "Gemini") {
      ctx.scale(iconSize / 24, iconSize / 24);
      ctx.fill(new Path2D(GEMINI_PATH));
    } else {
      ctx.scale(iconSize / 132, iconSize / 132);
      ctx.translate(-24, -24);
      ctx.fill(new Path2D(OPENAI_PATH));
    }
  } else {
    ctx.font = `700 12px ${FONT_STACK}`;
    ctx.fillStyle = fg;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(fallbackChar, x + size / 2, y + size / 2 + 0.5);
  }
  ctx.restore();
}

function computeDelta(points: PricePoint[]): { kind: "up" | "down" | "flat" | "none"; diff: number } {
  const valid = points.filter((p): p is { date: string; amount: number } => typeof p.amount === "number");
  if (valid.length < 2) return { kind: "none", diff: 0 };
  const prev = valid[valid.length - 2].amount;
  const latest = valid[valid.length - 1].amount;
  const diff = Number((latest - prev).toFixed(4));
  if (Math.abs(diff) < 0.0001) return { kind: "flat", diff: 0 };
  return { kind: diff > 0 ? "up" : "down", diff };
}

function drawSmoothSparkline(
  ctx: CanvasRenderingContext2D,
  points: PricePoint[],
  x: number,
  y: number,
  w: number,
  h: number,
  palette: PosterPalette,
) {
  const valid = points
    .map((p, idx) => ({ idx, amount: p.amount }))
    .filter((p): p is { idx: number; amount: number } => typeof p.amount === "number");

  if (!valid.length) {
    ctx.strokeStyle = palette.dividerStrong;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(x, y + h / 2);
    ctx.lineTo(x + w, y + h / 2);
    ctx.stroke();
    ctx.setLineDash([]);
    return;
  }

  const amounts = valid.map(v => v.amount);
  const min = Math.min(...amounts);
  const max = Math.max(...amounts);
  const first = amounts[0];
  const last = amounts[amounts.length - 1];

  const trend =
    last > first + 0.0001 ? "up" : last < first - 0.0001 ? "down" : "flat";
  const strokeColor =
    trend === "up" ? palette.upStroke : trend === "down" ? palette.downStroke : palette.flatStroke;
  const areaTop =
    trend === "up" ? palette.upAreaTop : trend === "down" ? palette.downAreaTop : palette.flatAreaTop;
  const areaBot =
    trend === "up" ? palette.upAreaBot : trend === "down" ? palette.downAreaBot : palette.flatAreaBot;

  const span = Math.max(points.length - 1, 1);
  const coords = valid.map(v => {
    const px = valid.length === 1 ? x + w * 0.72 : x + (v.idx / span) * w;
    const norm = max === min ? 0.5 : (v.amount - min) / (max - min);
    const py = y + h - 4 - norm * (h - 8);
    return { x: px, y: py };
  });

  const traceSmooth = () => {
    ctx.beginPath();
    ctx.moveTo(coords[0].x, coords[0].y);
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1];
      const curr = coords[i];
      const cx = (prev.x + curr.x) / 2;
      ctx.bezierCurveTo(cx, prev.y, cx, curr.y, curr.x, curr.y);
    }
  };

  if (coords.length >= 2) {
    // Gradient area fill under curve
    ctx.save();
    traceSmooth();
    ctx.lineTo(coords[coords.length - 1].x, y + h);
    ctx.lineTo(coords[0].x, y + h);
    ctx.closePath();
    const areaGrad = ctx.createLinearGradient(0, y, 0, y + h);
    areaGrad.addColorStop(0, areaTop);
    areaGrad.addColorStop(1, areaBot);
    ctx.fillStyle = areaGrad;
    ctx.fill();
    ctx.restore();

    // Smooth curve stroke
    ctx.save();
    traceSmooth();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.restore();
  }

  // Luminous terminal point with soft halo
  const end = coords[coords.length - 1];
  ctx.beginPath();
  ctx.arc(end.x, end.y, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = areaTop;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(end.x, end.y, 2.75, 0, Math.PI * 2);
  ctx.fillStyle = strokeColor;
  ctx.fill();
}

export function beijingDateParts(now = new Date()) {
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const time = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
  return { date, dotDate: date.replace(/-/g, "."), time };
}

function renderPosterCanvas(params: {
  market: Market;
  stations: MarketStation[];
  group: string;
  mode: PosterMode;
  theme: PosterTheme;
  locale: Locale;
  siteUrl: string;
  generatedAt: number;
  icons: PosterIcons;
}): HTMLCanvasElement {
  const { market, stations, group, mode, theme, locale, siteUrl, icons } = params;
  const p = theme === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
  const en = locale === "en";
  const scale = 2;
  const W = 840;
  const padOuter = 24;
  const frameX = padOuter;
  const frameW = W - padOuter * 2;
  const contentPad = 28;
  const innerX = frameX + contentPad;
  const innerW = frameW - contentPad * 2;

  const mastheadH = 104;
  const kpiH = mode === "full" ? 86 : 48;
  const tableHeadH = mode === "full" ? 36 : 0;
  const footerH = 74;

  const stationBlocks = stations.map(s => {
    const qCount = Math.max(s.quotes.length, 1);
    return mode === "full" ? 48 + qCount * 48 : 66;
  });
  const totalBodyH = stations.length
    ? stationBlocks.reduce((sum, h) => sum + h, 0)
    : 112;

  const frameH = mastheadH + kpiH + tableHeadH + totalBodyH + footerH;
  const H = padOuter * 2 + frameH;

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.scale(scale, scale);

  // 1. Gallery / Obsidian Outer Canvas
  const outerGrad = ctx.createLinearGradient(0, 0, 0, H);
  outerGrad.addColorStop(0, p.outerTop);
  outerGrad.addColorStop(1, p.outerBot);
  ctx.fillStyle = outerGrad;
  ctx.fillRect(0, 0, W, H);

  // 2. Sculptural Architectural Poster Frame
  const frameY = padOuter;
  ctx.save();
  ctx.shadowColor = p.frameShadow;
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 14;
  roundRectPath(ctx, frameX, frameY, frameW, frameH, 22);
  ctx.fillStyle = p.frameFill;
  ctx.fill();
  ctx.restore();

  // Clip interior atmospheric lighting & bands inside rounded frame
  ctx.save();
  roundRectPath(ctx, frameX, frameY, frameW, frameH, 22);
  ctx.clip();

  // Subtle architectural top-center skylight & top-right subtle aura
  const skyGlow = ctx.createRadialGradient(W * 0.35, frameY, 12, W * 0.35, frameY, 440);
  skyGlow.addColorStop(0, p.topGlow);
  skyGlow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = skyGlow;
  ctx.fillRect(frameX, frameY, frameW, 240);

  const cornerGlow = ctx.createRadialGradient(frameX + frameW - 60, frameY + 20, 10, frameX + frameW - 60, frameY + 20, 320);
  cornerGlow.addColorStop(0, p.champagneGlow);
  cornerGlow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = cornerGlow;
  ctx.fillRect(frameX, frameY, frameW, 240);

  // Subtle executive dot-matrix texture in top-right masthead corner
  ctx.fillStyle = p.dotPattern;
  for (let gx = frameX + frameW - 220; gx < frameX + frameW - 14; gx += 16) {
    for (let gy = frameY + 14; gy < frameY + mastheadH - 8; gy += 16) {
      ctx.beginPath();
      ctx.arc(gx, gy, 1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 3. Executive Masthead
  let y = frameY;
  const siteName = displayContent(market.settings.siteName, locale);
  const { dotDate, time } = beijingDateParts(new Date(params.generatedAt));

  if (!drawPosterIcon(ctx, icons, "brand", innerX, y + 30, 46)) {
    drawBrandMark(ctx, innerX, y + 30, 46, theme);
  }

  const textX = innerX + 60;
  ctx.font = `600 10px ${MONO_STACK}`;
  ctx.fillStyle = p.kickerInk;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const kicker = group
    ? `${group.toUpperCase()} MARKET BULLETIN  ·  LIVE TELEMETRY`
    : "LIVE MARKET BULLETIN  ·  REAL-TIME RATES";
  ctx.fillText(kicker, textX, y + 29);

  ctx.font = `700 24px ${FONT_STACK}`;
  ctx.fillStyle = p.ink;
  ctx.fillText(siteName, textX, y + 46);
  const siteNameW = ctx.measureText(siteName).width;

  const badgeLabel = group
    ? en ? `${group} Rates` : `${group} 专场行情`
    : en ? "Public Market" : "今日公开行情";
  drawPill(ctx, badgeLabel, textX + siteNameW + 12, y + 47, {
    bg: p.accentSoft,
    color: p.accent,
    stroke: p.accentStroke,
    fontSize: 11.5,
    fontWeight: 600,
    padX: 10,
    height: 24,
  });

  // Right editorial timestamp block
  ctx.font = `700 18px ${MONO_STACK}`;
  ctx.fillStyle = p.ink;
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  ctx.fillText(dotDate, innerX + innerW, y + 30);

  const timeLine = en ? `${time} BJT · ${stations.length} Platforms` : `${time} 北京时间 · 收录 ${stations.length} 家`;
  ctx.font = `500 12px ${FONT_STACK}`;
  ctx.fillStyle = p.muted;
  ctx.fillText(timeLine, innerX + innerW, y + 55);
  const timeW = ctx.measureText(timeLine).width;

  // Live glowing emerald dot beside timeLine
  const dotX = innerX + innerW - timeW - 11;
  const dotY = y + 61;
  if (!drawPosterIcon(ctx, icons, "status-operational", dotX - 6, dotY - 6, 12)) {
    ctx.beginPath();
    ctx.arc(dotX, dotY, 6, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(16, 185, 129, 0.22)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(dotX, dotY, 3, 0, Math.PI * 2);
    ctx.fillStyle = "#10b981";
    ctx.fill();
  }

  y += mastheadH;

  // 4. Seamless 4-Column Executive KPI Ribbon (100% live real metrics)
  const collectingCount = stations.filter(s => s.collectionStatus === "collecting").length;
  const totalSeats = stations.filter(s => canClaim(s.stock)).reduce((sum, s) => sum + s.stock.available, 0);
  const totalQuotes = stations.reduce((sum, s) => sum + s.quotes.length, 0);

  ctx.fillStyle = p.bandFill;
  ctx.fillRect(frameX, y, frameW, kpiH);

  ctx.strokeStyle = p.dividerStrong;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(frameX, y + 0.5);
  ctx.lineTo(frameX + frameW, y + 0.5);
  ctx.moveTo(frameX, y + kpiH - 0.5);
  ctx.lineTo(frameX + frameW, y + kpiH - 0.5);
  ctx.stroke();

  if (mode === "full") {
    const kpis = [
      {
        label: en ? "ACCEPTING" : "收量中号台",
        value: en ? `${collectingCount} / ${stations.length}` : `${collectingCount} / ${stations.length}`,
        unit: en ? "active" : "家",
        color: p.ink,
      },
      {
        label: en ? "CLAIMABLE SEATS" : "当前可领席位",
        value: totalSeats.toLocaleString(locale),
        unit: en ? "seats" : "席",
        color: totalSeats > 0 ? p.openInk : p.ink,
      },
      {
        label: en ? "PUBLISHED TIERS" : "公开报价档位",
        value: `${totalQuotes}`,
        unit: en ? "tiers" : "档",
        color: p.ink,
      },
      {
        label: en ? "REF. RATE" : "参考结算汇率",
        value: `¥${market.rate}`,
        unit: "/ USDT",
        color: p.accent,
      },
    ];

    const colW = innerW / 4;
    kpis.forEach((item, idx) => {
      const colLeft = innerX + idx * colW;
      if (idx > 0) {
        ctx.strokeStyle = p.divider;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(colLeft, y + 18);
        ctx.lineTo(colLeft, y + kpiH - 18);
        ctx.stroke();
      }
      const xPos = idx === 0 ? colLeft : colLeft + 20;
      ctx.font = `600 11px ${FONT_STACK}`;
      ctx.fillStyle = p.subtle;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(item.label, xPos, y + 18);

      ctx.font = `700 23px ${FONT_STACK}`;
      ctx.fillStyle = item.color;
      ctx.fillText(item.value, xPos, y + 38);
      const valW = ctx.measureText(item.value).width;

      ctx.font = `500 12.5px ${FONT_STACK}`;
      ctx.fillStyle = p.subtle;
      ctx.fillText(` ${item.unit}`, xPos + valW, y + 46);
    });
  } else {
    const ribbonText = en
      ? `Accepting ${collectingCount}/${stations.length}   ·   ${totalSeats.toLocaleString("en")} Claimable Seats   ·   ${totalQuotes} Tiers   ·   Ref. ¥${market.rate} / USDT`
      : `收量中 ${collectingCount}/${stations.length} 家    ·    可领 ${totalSeats.toLocaleString("zh-CN")} 席    ·    公开 ${totalQuotes} 档报价    ·    参考汇率 ¥${market.rate} / USDT`;
    ctx.font = `600 13px ${FONT_STACK}`;
    ctx.fillStyle = p.inkSecondary;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(ribbonText, frameX + frameW / 2, y + kpiH / 2 + 0.5);
  }

  y += kpiH;

  // 5. Column Header Legend (Full mode)
  if (mode === "full") {
    ctx.font = `600 11px ${FONT_STACK}`;
    ctx.fillStyle = p.subtle;
    ctx.textBaseline = "middle";
    const midY = y + tableHeadH / 2;
    ctx.textAlign = "left";
    ctx.fillText(en ? "PLATFORM & TIER" : "号台与档位", innerX, midY);
    ctx.textAlign = "center";
    ctx.fillText(en ? "7-DAY TREND" : "近 7 日走势", innerX + innerW * 0.50, midY);
    ctx.fillText(en ? "VS. PREV" : "较前日", innerX + innerW * 0.69, midY);
    ctx.textAlign = "right";
    ctx.fillText(en ? "PUBLISHED RATE" : "今日公开报价", innerX + innerW, midY);

    ctx.strokeStyle = p.dividerStrong;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(frameX, y + tableHeadH - 0.5);
    ctx.lineTo(frameX + frameW, y + tableHeadH - 0.5);
    ctx.stroke();

    y += tableHeadH;
  }

  // 6. Unified Enterprise Rate Table
  if (!stations.length) {
    ctx.font = `500 14px ${FONT_STACK}`;
    ctx.fillStyle = p.muted;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      en ? "No published platforms in this group" : "当前分组暂无公开号台",
      frameX + frameW / 2,
      y + 56,
    );
    y += 112;
  } else {
    stations.forEach((s, sIdx) => {
      const blockH = stationBlocks[sIdx];
      const platform = s.platformTags[0];
      const stockText = stockLabel(s.stock, locale);
      const stockStyle = canClaim(s.stock)
        ? { bg: p.openBg, stroke: p.openStroke, color: p.openInk }
        : s.stock.mode === "paused"
          ? { bg: p.pausedBg, stroke: p.pausedStroke, color: p.pausedInk }
          : { bg: p.legacyBg, stroke: p.legacyStroke, color: p.legacyInk };

      if (sIdx > 0) {
        ctx.strokeStyle = p.dividerStrong;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(frameX, y + 0.5);
        ctx.lineTo(frameX + frameW, y + 0.5);
        ctx.stroke();
      }

      if (mode === "full") {
        // Subtle station header band
        ctx.fillStyle = p.stationHeadFill;
        ctx.fillRect(frameX, y + 1, frameW, 47);

        drawPlatformBadge(ctx, platform, Array.from(s.name)[0] ?? "P", innerX, y + 11, 26, theme, icons, s.iconUrl ? `station:${s.id}` : undefined);

        let nx = innerX + 36;
        ctx.font = `700 15.5px ${FONT_STACK}`;
        ctx.fillStyle = p.ink;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        const displayName = truncateText(ctx, s.name, 220);
        ctx.fillText(displayName, nx, y + 24);
        nx += ctx.measureText(displayName).width + 8;

        if (s.isPinned) {
          const pw = drawPill(ctx, en ? "Featured" : "推荐", nx, y + 14, {
            bg: p.pinnedBg,
            stroke: p.pinnedStroke,
            color: p.pinnedInk,
            fontSize: 10.5,
            fontWeight: 600,
            padX: 7,
            height: 20,
          });
          nx += pw + 10;
        }

        const metaParts = [
          statusLabel(s.collectionStatus, locale),
          s.instantSettlement ? (en ? "Instant" : "随时结算") : "",
          ...s.serviceTypes.map(type => serviceLabel(type, locale)),
        ].filter(Boolean);
        const metaStr = metaParts.join(" · ");
        const maxMetaW = innerX + innerW - 140 - nx;
        if (metaStr && maxMetaW > 40) {
          ctx.font = `450 12px ${FONT_STACK}`;
          ctx.fillStyle = p.muted;
          ctx.textAlign = "left";
          ctx.fillText(truncateText(ctx, metaStr, maxMetaW), nx, y + 24.5);
        }

        drawPill(ctx, stockText, innerX + innerW, y + 12, {
          bg: stockStyle.bg,
          stroke: stockStyle.stroke,
          color: stockStyle.color,
          fontSize: 11.5,
          fontWeight: 600,
          padX: 10,
          height: 24,
          alignRight: true,
        });

        // Quote rows inside station block
        s.quotes.forEach((q, qIdx) => {
          const rowY = y + 48 + qIdx * 48;
          const midY = rowY + 24;

          ctx.strokeStyle = p.divider;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(innerX, rowY + 0.5);
          ctx.lineTo(innerX + innerW, rowY + 0.5);
          ctx.stroke();

          const tier = displayTier(q.label || "统一价", locale);
          const unit = displayUnit(q.unitText, locale);

          // Tier label (+ subtle note if present)
          ctx.font = `500 14px ${FONT_STACK}`;
          ctx.fillStyle = p.inkSecondary;
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillText(truncateText(ctx, tier, 180), innerX + 36, midY);

          // Smooth bezier 7-day sparkline
          const pts = s.trends[q.id] ?? [];
          drawSmoothSparkline(ctx, pts, innerX + innerW * 0.43, rowY + 10, 102, 28, p);

          // Day-over-day delta badge
          const delta = computeDelta(pts);
          const deltaLabel =
            delta.kind === "up"
              ? `+¥${Math.abs(delta.diff).toFixed(2)}`
              : delta.kind === "down"
                ? `-¥${Math.abs(delta.diff).toFixed(2)}`
                : delta.kind === "flat"
                  ? en ? "Flat" : "持平"
                  : en ? "New" : "新报价";
          const deltaStyle =
            delta.kind === "up"
              ? { bg: p.upBg, stroke: p.upStrokePill, color: p.upInk }
              : delta.kind === "down"
                ? { bg: p.downBg, stroke: p.downStrokePill, color: p.downInk }
                : { bg: p.flatBg, stroke: p.flatStrokePill, color: p.flatInk };

          ctx.font = `600 11px ${FONT_STACK}`;
          const dw = ctx.measureText(deltaLabel).width + 18;
          drawPill(ctx, deltaLabel, innerX + innerW * 0.69 - dw / 2, midY - 11, {
            bg: deltaStyle.bg,
            stroke: deltaStyle.stroke,
            color: deltaStyle.color,
            fontSize: 11,
            fontWeight: 600,
            padX: 9,
            height: 22,
          });

          // Right-aligned tabular price + muted unit
          const unitText = ` / ${unit}`;
          ctx.font = `500 12.5px ${FONT_STACK}`;
          const unitW = ctx.measureText(unitText).width;
          ctx.fillStyle = p.subtle;
          ctx.textAlign = "right";
          ctx.fillText(unitText, innerX + innerW, midY + 1.5);

          const priceText = `¥${price(q.amount, locale)}`;
          ctx.font = `700 20px ${FONT_STACK}`;
          ctx.fillStyle = theme === "dark" && (s.isPinned || q.priceIncreased) ? p.accent : p.ink;
          ctx.fillText(priceText, innerX + innerW - unitW, midY);
        });
      } else {
        // Compact share row (clean executive directory format)
        const midY = y + blockH / 2;
        if (sIdx % 2 === 1) {
          ctx.fillStyle = p.stationHeadFill;
          ctx.fillRect(frameX, y + 1, frameW, blockH - 1);
        }

        drawPlatformBadge(ctx, platform, Array.from(s.name)[0] ?? "P", innerX, midY - 15, 30, theme, icons, s.iconUrl ? `station:${s.id}` : undefined);

        const inlineQuotesRaw = s.quotes
          .slice(0, 2)
          .map(q => `${displayTier(q.label || "统一价", locale)} ¥${price(q.amount, locale)}/${displayUnit(q.unitText, locale)}`)
          .join("   ·   ");
        ctx.font = `700 15.5px ${FONT_STACK}`;
        const inlineQuotes = truncateText(ctx, inlineQuotesRaw, 360);
        const inlineQuotesW = ctx.measureText(inlineQuotes).width;

        const textLeft = innerX + 40;
        const leftColW = Math.max(200, innerW - 40 - inlineQuotesW - 18);

        ctx.font = `600 11px ${FONT_STACK}`;
        const stockPillW = ctx.measureText(stockText).width + 18;
        const maxNameW = Math.max(96, Math.min(220, leftColW - stockPillW - 10));

        ctx.font = `700 15px ${FONT_STACK}`;
        ctx.fillStyle = p.ink;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        const nameStr = truncateText(ctx, s.name, maxNameW);
        ctx.fillText(nameStr, textLeft, midY - 9);
        const nameW = ctx.measureText(nameStr).width;

        drawPill(ctx, stockText, textLeft + nameW + 10, midY - 19.5, {
          bg: stockStyle.bg,
          stroke: stockStyle.stroke,
          color: stockStyle.color,
          fontSize: 11,
          fontWeight: 600,
          padX: 9,
          height: 21,
        });

        const subParts = [
          statusLabel(s.collectionStatus, locale),
          s.instantSettlement ? (en ? "Instant" : "随时结算") : "",
          ...s.serviceTypes.map(type => serviceLabel(type, locale)),
        ].filter(Boolean).join(" · ");
        ctx.font = `450 11.5px ${FONT_STACK}`;
        ctx.fillStyle = p.subtle;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(truncateText(ctx, subParts, leftColW), textLeft, midY + 13);

        ctx.font = `700 15.5px ${FONT_STACK}`;
        ctx.fillStyle = theme === "dark" && s.isPinned ? p.accent : p.ink;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.fillText(inlineQuotes, innerX + innerW, midY);
      }

      y += blockH;
    });
  }

  // 7. Enterprise Verification Footer Band
  ctx.fillStyle = p.footerFill;
  ctx.fillRect(frameX, y, frameW, footerH);

  ctx.strokeStyle = p.dividerStrong;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(frameX, y + 0.5);
  ctx.lineTo(frameX + frameW, y + 0.5);
  ctx.stroke();

  ctx.font = `600 13px ${FONT_STACK}`;
  ctx.fillStyle = p.ink;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(
    en
      ? `${siteName}  ·  Self-Serve Seats  ·  Transparent Billing`
      : `${siteName}  ·  自助领号  ·  透明对账  ·  收益试算`,
    innerX,
    y + 17,
  );

  ctx.font = `500 11.5px ${FONT_STACK}`;
  ctx.fillStyle = p.subtle;
  ctx.fillText(
    en
      ? "Snapshot of live published rates · Final settlement follows verified bills"
      : "以上数据来自公开实时报价快照 · 实际结算以个人账单为准",
    innerX,
    y + 40,
  );

  if (siteUrl) {
    drawPill(ctx, truncateText(ctx, siteUrl.replace(/^https?:\/\//, ""), 240), innerX + innerW, y + 23, {
      bg: p.urlBg,
      stroke: p.urlStroke,
      color: p.urlInk,
      fontSize: 12,
      fontWeight: 600,
      padX: 12,
      height: 28,
      alignRight: true,
    });
  }

  ctx.restore(); // End clip

  // Outer crisp border stroke over everything
  roundRectPath(ctx, frameX, frameY, frameW, frameH, 22);
  ctx.strokeStyle = p.frameStroke;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  return canvas;
}

// Shared local artwork and PNG handling for market snapshots and single-event bulletins.
export { LIGHT_PALETTE, DARK_PALETTE, FONT_STACK, MONO_STACK, drawBrandMark, drawPlatformBadge, drawPill, roundRectPath, truncateText };

export interface PosterImage {
  url: string;
  blob: Blob | null;
  canvas?: HTMLCanvasElement;
}

export async function encodePoster(canvas: HTMLCanvasElement): Promise<PosterImage> {
  const blob = typeof canvas.toBlob === "function"
    ? await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"))
    : null;
  return blob ? { url: URL.createObjectURL(blob), blob } : { url: canvas.toDataURL("image/png"), blob, canvas };
}

interface MarketPosterModalProps {
  open: boolean;
  onClose: () => void;
  market: Market;
  initialGroup?: string;
}

interface CachedPoster extends PosterImage {
  generatedAt: number;
  fingerprint: string;
  complete: boolean;
}

const POSTER_CACHE = new Map<string, CachedPoster>();
const MAX_POSTER_CACHE = 12;
const POSTER_TTL_MS = 30 * 60 * 1000;

function groupStations(market: Market, group: string) {
  return group ? market.stations.filter(s => s.platformTags.includes(group as PlatformGroup)) : market.stations;
}

function posterFingerprint(market: Market, stations: MarketStation[]) {
  // Ignore unrelated polling updates (visitor counts, notices) but include the plotted history.
  return JSON.stringify([
    market.settings.siteName, market.settings.siteUrl, market.settings.updatedAt, market.rate,
    stations.map(s => [
      s.id, s.name, s.iconUrl ?? "", s.platformTags, s.publicUpdatedAt, s.collectionStatus, s.isPinned, s.instantSettlement,
      s.serviceTypes, s.stock.mode, s.stock.available,
      s.quotes.map(q => [q.id, q.label, q.unitText, q.amount, q.priceIncreased, s.trends[q.id]]),
    ]),
  ]);
}

function cachePoster(key: string, entry: CachedPoster) {
  if (POSTER_CACHE.has(key)) {
    const old = POSTER_CACHE.get(key);
    if (old && old.url !== entry.url) URL.revokeObjectURL(old.url);
    POSTER_CACHE.delete(key);
  }
  POSTER_CACHE.set(key, entry);
  while (POSTER_CACHE.size > MAX_POSTER_CACHE) {
    const oldestKey = POSTER_CACHE.keys().next().value;
    if (!oldestKey) break;
    const oldest = POSTER_CACHE.get(oldestKey);
    if (oldest) URL.revokeObjectURL(oldest.url);
    POSTER_CACHE.delete(oldestKey);
  }
}

export function MarketPosterModal({ open, ...props }: MarketPosterModalProps) {
  return open ? <MarketPoster key={props.initialGroup} {...props} /> : null;
}

function MarketPoster({ onClose, market: liveMarket, initialGroup = "" }: Omit<MarketPosterModalProps, "open">) {
  const { locale, t } = useI18n();
  const siteIcons = useSiteIcons();
  // Polling must invalidate the visible snapshot, not silently replace it or restart its lifetime.
  const [market] = useState(liveMarket);
  const [group, setGroup] = useState(initialGroup);
  const [mode, setMode] = useState<PosterMode>("full");
  const [theme, setTheme] = useState<PosterTheme>("light");
  const [preview, setPreview] = useState<CachedPoster | null>(null);
  const [rendering, setRendering] = useState(true);

  const platformGroups = useMemo(() => {
    const order: PlatformGroup[] = ["Gemini", "Claude", "ChatGPT", "OpenAI", "GCP300"];
    return order.filter(pg => market.stations.some(s => s.platformTags.includes(pg)));
  }, [market.stations]);

  const targetStations = useMemo(() => groupStations(market, group), [market, group]);
  const fingerprint = useMemo(() => posterFingerprint(market, targetStations), [market, targetStations]);
  const changed = useMemo(() => {
    return liveMarket !== market && posterFingerprint(liveMarket, groupStations(liveMarket, group)) !== fingerprint;
  }, [liveMarket, market, group, fingerprint]);

  useEffect(() => {
    const origin = window.location.origin;
    const siteUrl = (market.settings.siteUrl || origin || "").replace(/\/$/, "");
    const iconUrls = posterIconUrls(siteIcons, targetStations);
    const cacheKey = JSON.stringify([group, mode, theme, locale, siteUrl, ...iconUrls]);
    const hit = POSTER_CACHE.get(cacheKey);
    const generatedAt = Date.now();
    if (hit?.complete && hit.fingerprint === fingerprint && generatedAt - hit.generatedAt < POSTER_TTL_MS) {
      setPreview(hit);
      setRendering(false);
      return;
    }

    let cancelled = false;
    setRendering(true);

    // Render immediately with fallbacks. Coalesce arriving PNGs into one redraw per frame.
    const images = new Map<string, HTMLImageElement>();
    let rafId: number | undefined;
    let latestCanvas: HTMLCanvasElement;
    function scheduleRender() {
      if (!cancelled && rafId === undefined) rafId = window.requestAnimationFrame(render);
    }
    async function render() {
      rafId = undefined;
      if (cancelled) return;
      const icons: PosterIcons = new Map();
      for (const [key, url] of iconUrls) {
        const image = images.get(url);
        if (image?.complete && image.naturalWidth && image.naturalHeight) icons.set(key, image);
      }
      const canvas = renderPosterCanvas({
        market,
        stations: targetStations,
        group,
        mode,
        theme,
        locale,
        siteUrl,
        icons,
        generatedAt,
      });
      latestCanvas = canvas;
      const image = await encodePoster(canvas).catch(() => null);
      if (cancelled || latestCanvas !== canvas) {
        if (image?.blob) URL.revokeObjectURL(image.url);
        return;
      }
      if (image) {
        const entry = { ...image, generatedAt, fingerprint, complete: icons.size === iconUrls.size };
        if (image.blob) cachePoster(cacheKey, entry);
        setPreview(entry);
      } else {
        setPreview(null);
      }
      setRendering(false);
    }

    for (const url of new Set(iconUrls.values())) {
      const image = new Image();
      images.set(url, image);
      image.crossOrigin = "anonymous";
      image.onload = scheduleRender;
      image.src = url;
    }
    scheduleRender();

    return () => {
      cancelled = true;
      if (rafId !== undefined) window.cancelAnimationFrame(rafId);
      for (const image of images.values()) image.onload = null;
    };
  }, [market, targetStations, group, mode, theme, locale, fingerprint, siteIcons]);

  const title = group
    ? t(`今日 ${group} 行情海报`, `Today's ${group} Rate Poster`)
    : t("今日行情海报", "Today's Market Poster");
  const date = preview ? beijingDateParts(new Date(preview.generatedAt)).date : "";

  return (
    <PosterDialog
      title={title}
      onClose={onClose}
      theme={theme}
      setTheme={setTheme}
      preview={preview}
      rendering={rendering}
      changed={changed}
      expiresAt={preview && preview.generatedAt + POSTER_TTL_MS}
      fileName={`paofu-market-${group.toLowerCase() || "all"}-${mode}-${theme}-${date}.png`}
      footnote={t(
        "2× 高清本地渲染 · 点击图片可全屏放大查看。快照有效期为 30 分钟，实际结算以个人账单为准。",
        "2× HD local render · Tap to zoom fullscreen. Snapshots are valid for 30 minutes. Final payouts follow your bills.",
      )}
      groups={platformGroups.length > 0 && (
        <div className={styles.groupRow} role="group" aria-label={t("海报分组", "Poster group")}>
          <button type="button" aria-pressed={!group} onClick={() => setGroup("")}>{t("全部", "All")}</button>
          {platformGroups.map(pg => (
            <button key={pg} type="button" aria-pressed={group === pg} onClick={() => setGroup(pg)}>{pg}</button>
          ))}
        </div>
      )}
      layout={(
        <div className={styles.segmented} role="group" aria-label={t("版式选择", "Poster layout")}>
          <button type="button" aria-pressed={mode === "full"} onClick={() => setMode("full")}>
            {t("完整行情版", "Full rates")}
          </button>
          <button type="button" aria-pressed={mode === "compact"} onClick={() => setMode("compact")}>
            {t("简洁传播版", "Compact")}
          </button>
        </div>
      )}
    />
  );
}

interface PosterDialogProps {
  title: string;
  onClose: () => void;
  theme: PosterTheme;
  setTheme: (theme: PosterTheme) => void;
  preview: PosterImage | null;
  rendering: boolean;
  fileName: string;
  footnote: string;
  groups?: ReactNode;
  layout?: ReactNode;
  changed?: boolean;
  expiresAt?: number | null;
}

export function PosterDialog({
  title, onClose, theme, setTheme, preview, rendering, fileName, footnote, groups, layout, changed, expiresAt,
}: PosterDialogProps) {
  const { t } = useI18n();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [lightbox, setLightbox] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "unsupported">("idle");
  const [expired, setExpired] = useState(false);
  const previewUrl = preview?.url;
  const stale = changed || expired;
  const disabled = !previewUrl || rendering || stale;

  useEffect(() => {
    if (!dialogRef.current?.open) dialogRef.current?.showModal();
  }, []);

  useEffect(() => {
    if (changed) setExpired(true);
    if (expiresAt == null || stale) return;
    const check = () => { if (Date.now() >= expiresAt) setExpired(true); };
    const timer = window.setTimeout(check, Math.max(0, expiresAt - Date.now()));
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [expiresAt, changed, stale]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setLightbox(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [lightbox]);

  useEffect(() => {
    if (copyState === "idle") return;
    const timer = window.setTimeout(() => setCopyState("idle"), 2400);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  function canExport() {
    // Background tabs can throttle the timer, so recheck at the point of export too.
    if (expiresAt != null && Date.now() >= expiresAt) {
      setExpired(true);
      return false;
    }
    return !disabled;
  }

  function handleDownload() {
    if (!previewUrl || !canExport()) return;
    const link = document.createElement("a");
    link.download = fileName;
    link.href = previewUrl;
    link.click();
  }

  async function handleCopyImage() {
    if (!preview || !canExport()) return;
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
      setCopyState("unsupported");
      return;
    }
    try {
      const { canvas } = preview;
      const blob = preview.blob ?? (canvas ? await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png")) : null);
      if (!blob) throw new Error();
      if (!canExport()) return;
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopyState("copied");
    } catch {
      setCopyState("unsupported");
    }
  }

  const warning = stale && (
    <p className={styles.expired} role="alert">
      {t("该快照已过期或行情已变动，请关闭后重新生成", "This snapshot has expired or rates have changed. Close it and generate a new one.")}
    </p>
  );
  const expanded = lightbox && !!previewUrl;
  const expand = () => { setZoomed(false); setLightbox(true); };
  const zoomButton = previewUrl && (
    <button type="button" className={styles.zoomBadge} onClick={expand}>
      <Icon name="zoomIn" size={13} />
      <span>{t("点击放大", "Zoom")}</span>
    </button>
  );

  return (
    <dialog
      ref={dialogRef}
      className={`pf-dialog ${styles.dialog}`}
      data-lightbox={expanded}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className={styles.panel} inert={expanded}>
        <div className={styles.head}>
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="pf-iconbtn"
            aria-label={t("关闭海报窗口", "Close poster modal")}
            onClick={onClose}
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        <fieldset className={styles.controls} disabled={stale}>
          {groups}
          <div className={layout ? styles.switchRow : styles.themeRow}>
            {layout}
            <div className={styles.segmented} role="group" aria-label={t("海报主题", "Poster theme")}>
              <button type="button" aria-pressed={theme === "light"} onClick={() => setTheme("light")}>
                {t("冰晶浅色", "Swiss Light")}
              </button>
              <button type="button" aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>
                {t("曜石黑金", "Obsidian Gold")}
              </button>
            </div>
            {!layout && zoomButton}
          </div>
        </fieldset>

        {!expanded && warning}

        <div className={styles.stage} data-theme={theme} data-updating={rendering ? "true" : "false"}>
          {previewUrl ? (
            <div className={styles.previewWrap}>
              <button
                type="button"
                className={styles.previewBtn}
                onClick={expand}
                aria-label={t("全屏放大预览海报", "Open fullscreen poster preview")}
              >
                <img
                  src={previewUrl}
                  alt={title}
                  className={styles.previewImg}
                />
              </button>
              {layout && zoomButton}
            </div>
          ) : (
            <div className={styles.loading} role="status">
              {rendering ? t("正在渲染高清海报…", "Rendering HD poster…") : t("海报生成失败，请关闭后重试。", "Poster rendering failed. Close and try again.")}
            </div>
          )}
        </div>

        <div className={styles.actions}>
          <button type="button" className={`pf-btn ${styles.downloadBtn}`} onClick={handleDownload} disabled={disabled}>
            <Icon name="download" size={15} />
            <span>{t("下载高清海报", "Download HD PNG")}</span>
          </button>
          <button
            type="button"
            className={`pf-btn pf-secondary ${styles.copyBtn}`}
            data-copied={copyState === "copied" ? "true" : "false"}
            onClick={() => void handleCopyImage()}
            disabled={disabled}
          >
            <Icon name={copyState === "copied" ? "check" : "copy"} size={15} />
            <span aria-live="polite">
              {copyState === "copied"
                ? t("已复制图片", "Image copied")
                : copyState === "unsupported"
                  ? t("请直接下载保存", "Use Download PNG")
                  : t("复制图片", "Copy image")}
            </span>
          </button>
        </div>

        <p className={styles.footnote}>{footnote}</p>
      </div>

      {lightbox && previewUrl && (
        <div
          className={styles.lightbox}
          role="presentation"
          onClick={e => { if (e.target === e.currentTarget) setLightbox(false); }}
        >
          {warning}
          <div className={styles.lightboxBar}>
            <button type="button" className={styles.lightboxBtn} onClick={() => setZoomed(z => !z)}>
              <Icon name="zoomIn" size={14} />
              <span>{zoomed ? t("适应屏幕", "Fit screen") : t("100% 高清", "100% HD")}</span>
            </button>
            <button type="button" className={styles.lightboxBtn} onClick={handleDownload} disabled={disabled}>
              <Icon name="download" size={14} />
              <span>{t("下载 PNG", "Download")}</span>
            </button>
            <button
              type="button"
              className={styles.lightboxClose}
              aria-label={t("关闭放大预览", "Close zoom view")}
              onClick={() => setLightbox(false)}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
          <div className={styles.lightboxScroll} onClick={e => { if (e.target === e.currentTarget) setLightbox(false); }}>
            <img
              src={previewUrl}
              alt={title}
              className={zoomed ? styles.lightboxImgZoomed : styles.lightboxImg}
              onClick={() => setZoomed(z => !z)}
            />
          </div>
        </div>
      )}
    </dialog>
  );
}

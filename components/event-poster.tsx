"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n";
import { useSiteIcons } from "@/components/icon-provider";
import { useOptionalMarket } from "@/components/portal-frame";
import { displayContent, displayTier, displayUnit, type Locale } from "@/lib/i18n";
import type { MarketEvent, MarketStation } from "@/lib/portal-types";
import type { PlatformGroup } from "@/lib/types";
import {
  beijingDateParts, DARK_PALETTE, drawBrandMark, drawPlatformBadge, drawPill, encodePoster, FONT_STACK, LIGHT_PALETTE,
  MONO_STACK, PosterDialog, roundRectPath, truncateText, type PosterImage, type PosterTheme,
} from "./market-poster";

export interface EventPosterData {
  event: MarketEvent;
  station: Pick<MarketStation, "id" | "name"> & Partial<Pick<MarketStation, "iconUrl" | "platformTags">>;
}

// Match the public price history's precision, including changes smaller than one cent.
function units(value?: string) {
  if (!value || !/^\d+(?:\.\d{1,4})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(4, "0"));
}

function amount(value: bigint, locale: Locale) {
  const fraction = (value % 10000n).toString().padStart(4, "0").replace(/0{1,2}$/, "");
  return `${(value / 10000n).toLocaleString(locale)}.${fraction}`;
}

function rateChange(before: bigint | null, after: bigint, { t, locale }: ReturnType<typeof useI18n>) {
  if (before === null) return { label: t("首日报价", "First quote"), delta: "—", tone: "flat" };
  const diff = after - before;
  const magnitude = diff < 0n ? -diff : diff;
  const sign = diff > 0n ? "+" : diff < 0n ? "-" : "";
  const label = diff === 0n ? t("维持原价", "Unchanged")
    : after === 0n ? t("报价归零", "Rate set to zero")
      : diff > 0n ? t("价格上调", "Rate increase") : t("价格下调", "Rate decrease");
  let delta = `${sign}${amount(magnitude, locale)}`;
  if (before > 0n) {
    const tenths = (magnitude * 1000n + before / 2n) / before;
    delta += ` (${diff < 0n ? "-" : ""}${tenths / 10n}.${tenths % 10n}%)`;
  }
  return { label, delta, tone: diff > 0n ? "up" : diff < 0n ? "down" : "flat" };
}

function renderEventPoster(
  { event, station }: EventPosterData,
  theme: PosterTheme,
  i18n: ReturnType<typeof useI18n>,
  icons: Map<string, HTMLImageElement>,
  platform?: PlatformGroup,
  stationIconKey?: string,
) {
  const { t, locale } = i18n;
  const before = units(event.before);
  const after = units(event.after);
  if (after === null) throw new Error("Invalid published rate");
  const { label, delta, tone } = rateChange(before, after, i18n);
  const { date, time } = beijingDateParts(new Date(event.publishedAt));
  const p = theme === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
  const badge = tone === "up" ? { color: p.upInk, bg: p.upBg, stroke: p.upStrokePill }
    : tone === "down" ? { color: p.downInk, bg: p.downBg, stroke: p.downStrokePill }
      : { color: p.flatInk, bg: p.flatBg, stroke: p.flatStrokePill };
  const width = 920, height = 570, scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.scale(scale, scale);
  ctx.textBaseline = "middle";

  const background = ctx.createLinearGradient(0, 0, width, height);
  background.addColorStop(0, p.outerTop);
  background.addColorStop(1, p.outerBot);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(width, 0, 0, width, 0, 440);
  glow.addColorStop(0, p.champagneGlow);
  glow.addColorStop(1, "transparent");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  drawBrandMark(ctx, 42, 33, 56, theme);
  ctx.font = `700 32px ${FONT_STACK}`;
  ctx.fillStyle = p.accent;
  ctx.fillText(t("跑付平台 · 调价快讯", "PaoFu · Rate bulletin"), 116, 62, 490);
  ctx.textAlign = "right";
  ctx.fillStyle = p.ink;
  ctx.font = `700 21px ${MONO_STACK}`;
  ctx.fillText(`${date} ${time}`, 876, 48);
  ctx.font = `500 16px ${FONT_STACK}`;
  ctx.fillStyle = p.muted;
  ctx.fillText(t("北京时间", "Beijing time"), 876, 78);

  ctx.save();
  ctx.shadowColor = p.frameShadow;
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  roundRectPath(ctx, 40, 122, 840, 324, 20);
  ctx.fillStyle = p.frameFill;
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = p.frameStroke;
  ctx.stroke();
  const badgeWidth = drawPill(ctx, label, 844, 148, { ...badge, fontSize: 18, height: 40, padX: 18, alignRight: true });
  const badgeSize = 36;
  drawPlatformBadge(ctx, platform, Array.from(station.name)[0] ?? "P", 76, 150, badgeSize, theme, icons, stationIconKey);
  ctx.textAlign = "left";
  ctx.font = `700 26px ${FONT_STACK}`;
  ctx.fillStyle = p.ink;
  const textX = 76 + badgeSize + 12;
  const room = 740 - badgeSize - 12 - badgeWidth;
  const tier = truncateText(ctx, displayTier(event.label, locale), room * 0.48);
  const name = truncateText(ctx, displayContent(station.name, locale), room - ctx.measureText(` · ${tier}`).width);
  ctx.fillText(`${name} · ${tier}`, textX, 168);
  ctx.fillStyle = p.dividerStrong;
  ctx.fillRect(76, 210, 768, 1);
  ctx.fillRect(76, 362, 768, 1);

  ctx.textAlign = "center";
  ctx.fillStyle = p.muted;
  ctx.font = `500 18px ${FONT_STACK}`;
  ctx.fillText(t("原价", "Previous rate"), 238, 245);
  ctx.fillText(t("新价", "New rate"), 682, 245);
  ctx.font = `600 48px ${FONT_STACK}`;
  const oldPrice = before === null ? "—" : `¥${amount(before, locale)}`;
  ctx.fillText(oldPrice, 238, 303, 312);
  if (before !== null) {
    const w = Math.min(312, ctx.measureText(oldPrice).width);
    ctx.fillRect(238 - w / 2 - 4, 301, w + 8, 3);
  }
  ctx.font = `500 44px ${FONT_STACK}`;
  ctx.fillStyle = p.subtle;
  ctx.fillText("→", 460, 301);
  ctx.font = `750 64px ${FONT_STACK}`;
  ctx.fillStyle = p.accent;
  ctx.fillText(`¥${amount(after, locale)}`, 682, 303, 312);

  ctx.textAlign = "left";
  ctx.font = `500 18px ${FONT_STACK}`;
  ctx.fillStyle = p.muted;
  const unit = displayUnit(event.unit, locale);
  ctx.fillText(t("计价单位：元", "Unit: CNY") + (unit ? ` / ${unit}` : ""), 76, 403, 295);
  ctx.textAlign = "right";
  ctx.font = `700 24px ${FONT_STACK}`;
  ctx.fillStyle = badge.color;
  ctx.fillText(`${t("涨跌额", "Change")}   ${delta}`, 844, 403, 450);

  ctx.textAlign = "left";
  ctx.fillStyle = p.muted;
  ctx.font = `500 17px ${FONT_STACK}`;
  ctx.fillText(t("调价不影响历史账单，已生成的账单保留当时的单价和汇率。", "Rate changes do not affect existing bills. Each bill keeps its original rate and exchange rate."), 44, 485, 832);
  const tagWidth = drawPill(ctx, t("公开价格变动记录", "Public rate history"), 876, 507, {
    bg: p.accentSoft, stroke: p.accentStroke, color: p.accent, fontSize: 16, height: 34, padX: 15, alignRight: true,
  });
  ctx.textAlign = "left";
  ctx.font = `600 17px ${MONO_STACK}`;
  ctx.fillStyle = p.urlInk;
  ctx.fillText(`https://${window.location.host}/updates/${encodeURIComponent(event.id)}`, 44, 524, 810 - tagWidth);
  return canvas;
}

export function EventPoster({ event, station, onClose }: EventPosterData & { onClose: () => void }) {
  const { t, locale } = useI18n();
  const siteIcons = useSiteIcons();
  const marketCtx = useOptionalMarket();
  const matched = marketCtx?.market.stations.find(s => s.id === station.id);
  const resolvedIconUrl = station.iconUrl ?? matched?.iconUrl ?? null;
  const resolvedPlatform = station.platformTags?.[0] ?? matched?.platformTags?.[0];
  const [theme, setTheme] = useState<PosterTheme>("light");
  const [preview, setPreview] = useState<PosterImage | null>(null);
  const [rendering, setRendering] = useState(true);
  const { date } = beijingDateParts(new Date(event.publishedAt));

  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    const iconKey = resolvedIconUrl ? `station:${station.id}` : resolvedPlatform ? `platform-${resolvedPlatform}` : undefined;
    const iconSrc = resolvedIconUrl || (resolvedPlatform ? (siteIcons as Record<string, string | undefined>)[`platform-${resolvedPlatform}`]?.trim() : undefined);

    async function loadIcon(): Promise<Map<string, HTMLImageElement>> {
      const icons = new Map<string, HTMLImageElement>();
      if (!iconKey || !iconSrc) return icons;
      await new Promise<void>(resolve => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          if (img.naturalWidth && img.naturalHeight) icons.set(iconKey, img);
          resolve();
        };
        img.onerror = () => resolve();
        img.src = iconSrc;
      });
      return icons;
    }

    async function render() {
      setRendering(true);
      try {
        const icons = await loadIcon();
        if (cancelled) return;
        const image = await encodePoster(renderEventPoster(
          { event, station },
          theme,
          { locale, t },
          icons,
          resolvedPlatform,
          resolvedIconUrl ? `station:${station.id}` : undefined,
        ));
        if (image.blob) url = image.url;
        if (cancelled) {
          if (url) URL.revokeObjectURL(url);
        } else setPreview(image);
      } catch {
        if (!cancelled) setPreview(null);
      } finally {
        if (!cancelled) setRendering(false);
      }
    }
    void render();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [event, station, theme, locale, t, resolvedIconUrl, resolvedPlatform, siteIcons]);

  return (
    <PosterDialog
      title={t("调价快讯图", "Rate bulletin")}
      theme={theme}
      setTheme={setTheme}
      preview={preview}
      rendering={rendering}
      onClose={onClose}
      fileName={`pf-news-${station.id}-${date}.png`}
      footnote={t("2× 高清本地渲染 · 点击图片可全屏放大，快讯按调价时的公开报价生成。", "2× HD local render · Tap to zoom fullscreen. Rates reflect the published change, not today’s quote.")}
    />
  );
}

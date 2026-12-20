"use client";

import { useState, type CSSProperties } from "react";
import type { PlatformGroup } from "@/lib/types";
import { PlatformIcon } from "./platform-icon";
import { useOptionalMarket } from "./portal-frame";
import styles from "./station-mark.module.css";

export interface StationMarkProps {
  stationId?: string;
  name: string;
  platform?: PlatformGroup;
  iconUrl?: string | null;
  size?: number;
  className?: string;
}

export function StationMark({
  stationId,
  name,
  platform,
  iconUrl,
  size = 26,
  className,
}: StationMarkProps) {
  const marketCtx = useOptionalMarket();
  const matched = stationId ? marketCtx?.market.stations.find(s => s.id === stationId) : undefined;
  const resolvedUrl = (iconUrl !== undefined ? iconUrl : matched?.iconUrl)?.trim() || null;
  const resolvedPlatform = platform ?? matched?.platformTags?.[0];
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(resolvedUrl && failedUrl !== resolvedUrl);

  const radius = Math.max(5, Math.min(13, Math.round(size * 0.29)));
  const glyphSize = Math.max(12, Math.round(size * 0.56));
  const fontSize = Math.max(10, Math.round(size * 0.44));
  const boxStyle: CSSProperties = {
    width: size,
    height: size,
    borderRadius: radius,
    fontSize,
  };
  const cls = className ? `${styles.mark} ${className}` : styles.mark;

  if (showImage && resolvedUrl) {
    return (
      <span className={cls} data-has-image="true" style={boxStyle} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={resolvedUrl}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(resolvedUrl)}
        />
      </span>
    );
  }

  return (
    <span className={cls} data-platform={resolvedPlatform} style={boxStyle} aria-hidden="true">
      {resolvedPlatform ? (
        <PlatformIcon platform={resolvedPlatform} size={glyphSize} />
      ) : (
        Array.from(name.trim())[0] ?? "P"
      )}
    </span>
  );
}

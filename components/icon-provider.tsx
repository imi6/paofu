"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import type { IconKey, IconMap } from "@/lib/icon-catalog";

const IconContext = createContext<IconMap>({});

export function IconProvider({ icons, children }: { icons: IconMap; children: ReactNode }) {
  return <IconContext.Provider value={icons}>{children}</IconContext.Provider>;
}

export function useSiteIcons(): IconMap {
  return useContext(IconContext);
}

type IconProps = {
  size: number;
  className?: string;
  children?: ReactNode;
};

export function SiteIcon({ iconKey, ...props }: IconProps & { iconKey: IconKey }) {
  const src = useSiteIcons()[iconKey]?.trim();
  if (!src) return props.children ?? null;

  return <IconImage key={src} {...props} src={src} />;
}

function IconImage({ src, size, className, children }: IconProps & { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return children ?? null;

  return (
    <svg width={size} height={size} className={className} aria-hidden="true">
      <image
        href={src}
        width="100%"
        height="100%"
        preserveAspectRatio="xMidYMid meet"
        onError={() => setFailed(true)}
      />
    </svg>
  );
}

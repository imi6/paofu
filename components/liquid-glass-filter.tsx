"use client";

import { useEffect } from "react";

type RefractionMode = "svg" | "blur" | "solid";

const DESKTOP_REFRACTION_MEDIA = "(min-width: 960px)";
const REDUCED_TRANSPARENCY_MEDIA = "(prefers-reduced-transparency: reduce)";
const FORCED_COLORS_MEDIA = "(forced-colors: active)";

function supportsBackdropFilter(): boolean {
  if (typeof CSS === "undefined" || typeof CSS.supports !== "function") return false;
  return (
    CSS.supports("backdrop-filter", "blur(10px)") ||
    CSS.supports("-webkit-backdrop-filter", "blur(10px)")
  );
}

function supportsSvgBackdropRefraction(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if (!supportsBackdropFilter()) return false;
  if (!window.matchMedia(DESKTOP_REFRACTION_MEDIA).matches) return false;
  if (
    window.matchMedia(REDUCED_TRANSPARENCY_MEDIA).matches ||
    window.matchMedia(FORCED_COLORS_MEDIA).matches
  ) {
    return false;
  }

  const ua = navigator.userAgent;
  const isChromium = /Chrome|Chromium|Edg\//.test(ua) && !/Firefox|FxiOS/.test(ua);
  return isChromium && CSS.supports("backdrop-filter", "url('#pf-liquid-glass-refraction')");
}

function resolveRefractionMode(): RefractionMode {
  if (typeof window === "undefined") return "blur";
  if (
    window.matchMedia(REDUCED_TRANSPARENCY_MEDIA).matches ||
    window.matchMedia(FORCED_COLORS_MEDIA).matches ||
    !supportsBackdropFilter()
  ) {
    return "solid";
  }
  return supportsSvgBackdropRefraction() ? "svg" : "blur";
}

export function LiquidGlassFilter() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    const queries = [
      window.matchMedia(DESKTOP_REFRACTION_MEDIA),
      window.matchMedia(REDUCED_TRANSPARENCY_MEDIA),
      window.matchMedia(FORCED_COLORS_MEDIA),
    ];

    const sync = () => {
      document.body.dataset.liquidRefraction = resolveRefractionMode();
    };

    sync();
    queries.forEach(query => query.addEventListener("change", sync));
    return () => {
      queries.forEach(query => query.removeEventListener("change", sync));
    };
  }, []);

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="0"
      height="0"
      style={{
        position: "fixed",
        width: 0,
        height: 0,
        overflow: "hidden",
        pointerEvents: "none",
      }}
    >
      <defs>
        <filter
          id="pf-liquid-glass-refraction"
          x="-6%"
          y="-6%"
          width="112%"
          height="112%"
          colorInterpolationFilters="sRGB"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.008 0.011"
            numOctaves={2}
            seed={14}
            result="noise"
          />
          <feGaussianBlur in="noise" stdDeviation="2.4" result="softNoise" />
          <feDisplacementMap
            in="SourceGraphic"
            in2="softNoise"
            scale={9}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
}

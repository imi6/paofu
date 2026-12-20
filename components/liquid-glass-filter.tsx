"use client";

import { useEffect } from "react";

type RefractionMode = "blur" | "solid";

const REDUCED_TRANSPARENCY_MEDIA = "(prefers-reduced-transparency: reduce)";
const FORCED_COLORS_MEDIA = "(forced-colors: active)";

function supportsBackdropFilter(): boolean {
  if (typeof CSS === "undefined" || typeof CSS.supports !== "function") return false;
  return (
    CSS.supports("backdrop-filter", "blur(10px)") ||
    CSS.supports("-webkit-backdrop-filter", "blur(10px)")
  );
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
  return "blur";
}

export function LiquidGlassFilter() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    const queries = [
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

  return null;
}

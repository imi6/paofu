"use client";

import { useLayoutEffect, useState } from "react";
import { useI18n } from "@/components/i18n";

type Theme = "light" | "dark";
const storageKey = "pf.theme";

function savedTheme(): Theme | null {
  try {
    const value = localStorage.getItem(storageKey);
    return value === "dark" || value === "light" ? value : null;
  } catch {
    return null;
  }
}

export function ThemeToggle() {
  const { t } = useI18n();
  const [theme, setTheme] = useState<Theme>("light");
  const dark = theme === "dark";
  const label = dark ? t("切换到日间模式", "Switch to light mode") : t("切换到夜间模式", "Switch to dark mode");

  function applyTheme(next: Theme) {
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;
    setTheme(next);
  }

  useLayoutEffect(() => {
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => applyTheme(savedTheme() ?? (system.matches ? "dark" : "light"));
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) sync();
    };
    const initial = document.documentElement.dataset.theme;
    if (initial === "dark" || initial === "light") setTheme(initial);
    else sync();

    window.addEventListener("storage", onStorage);
    system.addEventListener("change", sync);
    return () => {
      window.removeEventListener("storage", onStorage);
      system.removeEventListener("change", sync);
    };
  }, []);

  function toggle() {
    const next = dark ? "light" : "dark";
    applyTheme(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // Storage may be blocked; the current page can still switch themes.
    }
  }

  return (
    <button type="button" className="pf-theme" aria-pressed={dark} aria-label={label} title={label} onClick={toggle}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path className="pf-moon" d="M21 13a9 9 0 0 1-10-10 9 9 0 1 0 10 10Z" />
        <g className="pf-sun">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
        </g>
      </svg>
    </button>
  );
}

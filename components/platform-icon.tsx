import type { PlatformGroup } from "../lib/types";

export function PlatformIcon({ platform }: { platform: PlatformGroup }) {
  if (platform === "Claude") {
    return (
      <svg className="platform-glyph" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 2.8v5.1m0 8.2v5.1m9.2-9.2h-5.1m-8.2 0H2.8m15.7-6.5-3.6 3.6m-5.8 5.8-3.6 3.6m13 0-3.6-3.6m-5.8-5.8L5.5 5.5" />
        <circle cx="12" cy="12" r="2.2" />
      </svg>
    );
  }

  if (platform === "Gemini") {
    return (
      <svg className="platform-glyph" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 1.8c1.1 5.4 4.8 9.1 10.2 10.2-5.4 1.1-9.1 4.8-10.2 10.2C10.9 16.8 7.2 13.1 1.8 12 7.2 10.9 10.9 7.2 12 1.8Z" />
      </svg>
    );
  }

  return (
    <svg className="platform-glyph" viewBox="0 0 24 24" aria-hidden="true">
      <ellipse cx="12" cy="12" rx="4" ry="9" />
      <ellipse cx="12" cy="12" rx="4" ry="9" transform="rotate(60 12 12)" />
      <ellipse cx="12" cy="12" rx="4" ry="9" transform="rotate(120 12 12)" />
    </svg>
  );
}

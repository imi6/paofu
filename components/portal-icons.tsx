import { SiteIcon } from "./icon-provider";

const paths = {
  home: "M3 19h18M5 15v-4m7 4V5m7 10V8",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  pulse: "M2 12h5l3-8 4 16 3-8h5",
  ticket: "M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4zM14 5v2m0 4v2m0 4v2",
  user: "M8 7a4 4 0 1 0 8 0 4 4 0 0 0-8 0M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  bill: "M5 3h14v18l-3-2-4 2-4-2-3 2zM9 8h6M9 12h4",
  refresh: "M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5m-4 5a8 8 0 0 0 14 4l3-3m0 5v-5h-5",
  search: "M3 10.5a7.5 7.5 0 1 0 15 0 7.5 7.5 0 0 0-15 0M16 16l5 5",
  copy: "M9 9h12v12H9zM15 5V3H3v12h2",
  check: "M5 12.5 9.5 17 19 7.5",
  compare: "M3 7h17l-4-4m5 14H4l4 4",
  sort: "M4 7h11M4 12h8M4 17h5M17 6v12m0 0-3-3m3 3 3-3",
  filter: "M3 7h8m4 0h6M3 17h3m4 0h11M11 5h4v4h-4zM6 15h4v4H6z",
  upRight: "M6 18 18 6M6 6h12v12",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  right: "m9 5 7 7-7 7",
  chevronDown: "m6 9 6 6 6-6",
  calendar: "M4 6h16v14H4zM8 3v4M16 3v4M4 10h16",
  info: "M12 16v-4m0-4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  shield: "M12 3 4.5 6.2v5.4c0 4.6 3.2 8.7 7.5 9.9 4.3-1.2 7.5-5.3 7.5-9.9V6.2z",
  close: "M6 6l12 12M6 18 18 6",
  plus: "M5 12h14M12 5v14",
  clock: "M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0M12 7v5l3 2",
  calculator: "M5 2h14v20H5zM8 6h8M9 11h.2m2.8 0h.2m2.8 0h.2M9 14h.2m2.8 0h.2m2.8 0h.2M9 17h.2m2.8 0h.2m2.8 0h.2",
  announce: "M4 9h4l11-5v16L8 15H4zM8 9v6l2 5H7l-2-5m17-5v4",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0",
  history: "M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2",
  poster: "M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z",
  upload: "M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
  download: "M12 4v11m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2",
  zoomIn: "M10.5 3.5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM15.8 15.8 20.5 20.5M10.5 7.5v6M7.5 10.5h6",
  question: "M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0M9 9a3 3 0 1 1 5 2l-2 2v1m0 3h.1",
  star: "m12 3 3 6 6.5 1-4.8 4.7 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5L2.5 10 9 9z",
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  eyeOff: "M3 3l18 18M10.6 5.2A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a18 18 0 0 1-3.1 4.1M6.2 6.6C3.5 8.3 2 12 2 12s3.6 7 10 7a10 10 0 0 0 4.4-1M9.9 9.9a3 3 0 0 0 4.2 4.2",
  telegram: "M22 2 11 13M22 2l-7 20-4-9-9-4z",
  headset: "M4 14v-2a8 8 0 0 1 16 0v2M4 14a2 2 0 0 1 2-2h1v6H6a2 2 0 0 1-2-2zM20 14a2 2 0 0 0-2-2h-1v6h1a2 2 0 0 0 2-2zM17 18v1a3 3 0 0 1-3 3h-2",
  chat: "M21 12a8 8 0 0 1-8 8H4l2-3.2A8 8 0 1 1 21 12z",
};

export function isPortalIcon(key: string): key is keyof typeof paths {
  return Object.hasOwn(paths, key);
}

const inlineSymbols = { arrow: "→", upRight: "↗", check: "✓" };

export function InlineIcon({ name }: { name: keyof typeof inlineSymbols }) {
  return <SiteIcon iconKey={name} size={14} className="pf-icon">{inlineSymbols[name]}</SiteIcon>;
}

const notificationIcons = { "tab-notice": "bell", "tab-timeline": "announce", "tab-following": "star" } as const;

export function NotificationTabIcon({ iconKey, size = 13 }: { iconKey: keyof typeof notificationIcons; size?: number }) {
  return (
    <SiteIcon iconKey={iconKey} size={size} className="pf-icon">
      <Icon name={notificationIcons[iconKey]} size={size} />
    </SiteIcon>
  );
}

export function Icon({ name, size = 16 }: { name: keyof typeof paths; size?: number }) {
  return (
    <SiteIcon iconKey={name} size={size} className="pf-icon">
      <svg
        width={size}
        height={size}
        className="pf-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={paths[name]} />
      </svg>
    </SiteIcon>
  );
}

const statusGlyphs = {
  operational: {
    fill: "var(--sp-operational)",
    mark: <path d="M5 8.2 7.1 10.3 11.2 6" stroke="#fff" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />,
  },
  degraded: {
    fill: "var(--sp-degraded)",
    mark: <path d="M8 4.6v4.1M8 11.2h.01" stroke="#fff" strokeWidth="1.75" strokeLinecap="round" />,
  },
  danger: {
    fill: "var(--sp-outage)",
    mark: <path d="M5.6 5.6 10.4 10.4M10.4 5.6 5.6 10.4" stroke="#fff" strokeWidth="1.65" strokeLinecap="round" />,
  },
  paused: {
    fill: "var(--sp-slate-400)",
    mark: <path d="M6.4 5.4v5.2M9.6 5.4v5.2" stroke="#fff" strokeWidth="1.65" strokeLinecap="round" />,
  },
  unknown: {
    fill: "var(--sp-slate-300)",
    mark: <circle cx="8" cy="8" r="2" fill="#fff" />,
  },
};

export type StatusTone = keyof typeof statusGlyphs;

/** Filled circular status icon. */
export function StatusGlyph({ tone, size = 16 }: { tone: StatusTone; size?: number }) {
  const { fill, mark } = statusGlyphs[tone] ?? statusGlyphs.unknown;
  return (
    <SiteIcon iconKey={`status-${tone}`} size={size} className="pf-icon">
      <svg width={size} height={size} className="pf-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="7.5" fill={fill} />
        {mark}
      </svg>
    </SiteIcon>
  );
}

export function BrandMark({ size = 34 }: { size?: number }) {
  return (
    <SiteIcon iconKey="brand" size={size}>
      <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <rect width="36" height="36" rx="11" fill="#eaf3fc" />
        <path
          d="M24.2 10.4c1.9 0 3.4 1.5 3.4 3.4 0 1.2-.6 2.3-1.6 2.9.8 1.3 1.2 2.8 1.2 4.4 0 4.3-3.5 7.4-8.1 7.4H13c-3.1 0-5.4-2.1-5.4-4.9 0-2.4 1.7-4.3 4.1-4.8-.4-.8-.6-1.7-.6-2.6 0-3.3 2.7-5.8 6.2-5.8 1.4 0 2.7.4 3.7 1.2.9-.8 2-1.2 3.2-1.2Z"
          fill="#2d7dc8"
        />
        <circle cx="15.8" cy="15.4" r="1.35" fill="#ffffff" />
        <path d="M10.4 23.6c1.5 1.1 3.5 1.5 5.6 1.1" stroke="#b0d8f8" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M25.6 21.8c1.9-.3 3.3-1.7 3.3-3.5 0-1.4-.8-2.5-2-2.9" stroke="#2d7dc8" strokeWidth="2.1" strokeLinecap="round" />
      </svg>
    </SiteIcon>
  );
}

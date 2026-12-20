import type { MarketEvent } from "./portal-types";

export const SEEN_STORAGE_KEY = "pf:notif-seen-ids:v1";
export const TIMELINE_LIMIT = 24;
export const FOLLOWING_LIMIT = 20;
const HISTORY_LIMIT = 120;

export function eventKey(id: string) {
  return `ev:${id}`;
}

// Keep the v1 identity, including the *untranslated* announcement prefix.
export function announcementKey(announcement: string, updatedAt: string) {
  return announcement?.trim() ? `notice:${updatedAt || ""}:${announcement.slice(0, 64)}` : "";
}

// Each tab takes its own newest distinct IDs in feed order. Following is not
// limited to the timeline window. Only the union and the pinned notice count.
export function notificationScope(events: MarketEvent[], followedIds: string[], noticeKey: string) {
  const followed = new Set(followedIds);
  const timeline = new Map<string, MarketEvent>();
  const following = new Map<string, MarketEvent>();
  for (const event of events) {
    const key = eventKey(event.id);
    if (timeline.size < TIMELINE_LIMIT && !timeline.has(key)) timeline.set(key, event);
    if (following.size < FOLLOWING_LIMIT && followed.has(event.stationId) && !following.has(key)) {
      following.set(key, event);
    }
    if (timeline.size === TIMELINE_LIMIT && (!followed.size || following.size === FOLLOWING_LIMIT)) break;
  }
  const keys = new Set([...timeline.keys(), ...following.keys()]);
  if (noticeKey) keys.add(noticeKey);
  return { timeline, following, noticeKey, keys };
}

export function notificationUnread(scope: ReturnType<typeof notificationScope>, seen: ReadonlySet<string>) {
  const keys = new Set([...scope.keys].filter(key => !seen.has(key)));
  return {
    keys,
    notice: keys.has(scope.noticeKey),
    timeline: [...scope.timeline.keys()].filter(key => keys.has(key)).length,
    following: [...scope.following.keys()].filter(key => keys.has(key)).length,
  };
}

export function parseSeenIds(raw: string | null): Set<string> {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(value)) {
      const ids = value.filter((id): id is string => typeof id === "string" && !!id.trim());
      return new Set(ids.slice(-HISTORY_LIMIT));
    }
  } catch { /* Ignore a corrupt v1 record. */ }
  return new Set();
}

// Merge a fresh storage read before writing, so a stale tab doesn't undo
// another tab's reads. Evict history before any read still in this panel.
export function mergeSeenIds(
  current: ReadonlySet<string>, stored: ReadonlySet<string>, scope: ReadonlySet<string>, read: Iterable<string>,
) {
  const next = new Set([...current, ...stored]);
  for (const key of read) {
    if (scope.has(key)) next.add(key);
  }
  for (const key of next) {
    if (next.size <= HISTORY_LIMIT) break;
    if (!scope.has(key)) next.delete(key);
  }
  return next;
}
